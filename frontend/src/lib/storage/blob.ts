import { createReadStream, createWriteStream } from "node:fs"
import { copyFile, mkdir, rename, rm, stat } from "node:fs/promises"
import path from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"

import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { Upload } from "@aws-sdk/lib-storage"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { BlobNotFoundError, del, get, head, issueSignedToken, presignUrl, put } from "@vercel/blob"

import { assertInside } from "./disk"

/**
 * Where sources and renders live. The database stores keys such as
 * "sources/<userId>/<videoId>.mp4", never absolute paths, so the web app and a
 * worker on another machine agree on them.
 *
 * - local: keys are files under the storage directory (one-Mac setup).
 * - r2: keys are objects in a Cloudflare R2 (or any S3-compatible) bucket.
 *   Workers copy what they need into a local cache, and browsers get
 *   short-lived signed URLs.
 */
export interface BlobStore {
  readonly kind: "local" | "r2" | "blob"
  /** Stores a local file under key. With the local store a file already at the key's path is left alone. */
  putFile(key: string, filePath: string, contentType?: string): Promise<void>
  /** Stores a stream under key (browser uploads). */
  putStream(key: string, body: Readable, contentType?: string): Promise<void>
  /** A local path holding the object, downloading it into cacheDir when needed. */
  fetchToFile(key: string, cacheDir: string): Promise<string>
  exists(key: string): Promise<boolean>
  delete(key: string): Promise<void>
  /** A temporary URL for the browser, or null when the app should stream the file itself. */
  signedUrl(key: string, options?: { expiresInSec?: number; downloadName?: string }): Promise<string | null>
  /** Streams a remote private object (such as Google Drive `gdrive:` keys) directly with Range support. */
  streamResponse?(
    request: Request,
    key: string,
    options?: { downloadName?: string; contentType?: string },
  ): Promise<Response>
  /** Absolute path for a key with the local store; null otherwise. */
  localPath(key: string): string | null
}

const KEY_PATTERN = /^(sources|clips|styles)\/[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/
const DRIVE_KEY_PATTERN = /^gdrive:[A-Za-z0-9_-]+$/

export function isDriveKey(key: string): boolean {
  return DRIVE_KEY_PATTERN.test(key)
}

export function assertKey(key: string): string {
  if ((!KEY_PATTERN.test(key) && !DRIVE_KEY_PATTERN.test(key)) || key.includes("..")) {
    throw new Error(`Invalid storage key: ${key}`)
  }
  return key
}

export function sourceKey(userId: string, videoId: string, ext = "mp4") {
  return assertKey(`sources/${userId}/${videoId}.${ext.replace(/[^a-z0-9]/gi, "") || "mp4"}`)
}

export function clipKey(userId: string, clipId: string) {
  return assertKey(`clips/${userId}/${clipId}.mp4`)
}

/** Files attached to a style: sample Shorts, screenshots, logo, overlay, font. */
export function styleAssetKey(userId: string, assetId: string, ext: string) {
  return assertKey(`styles/${userId}/${assetId}.${ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin"}`)
}

export class LocalBlobStore implements BlobStore {
  readonly kind = "local" as const
  constructor(private readonly root: string) {}

  localPath(key: string): string {
    return assertInside(this.root, path.join(this.root, assertKey(key)))
  }

  async putFile(key: string, filePath: string) {
    const target = this.localPath(key)
    if (path.resolve(filePath) === target) return
    await mkdir(path.dirname(target), { recursive: true })
    await rename(filePath, target).catch(async () => {
      await copyFile(filePath, target)
      await rm(filePath, { force: true })
    })
  }

  async putStream(key: string, body: Readable) {
    const target = this.localPath(key)
    await mkdir(path.dirname(target), { recursive: true })
    const partial = `${target}.part`
    await pipeline(body, createWriteStream(partial))
    await rename(partial, target)
  }

  async fetchToFile(key: string) {
    const target = this.localPath(key)
    await stat(target)
    return target
  }

  async exists(key: string) {
    return stat(this.localPath(key)).then(
      () => true,
      () => false,
    )
  }

  async delete(key: string) {
    await rm(this.localPath(key), { force: true })
  }

  async signedUrl() {
    return null
  }
}

export type R2Config = {
  accountId?: string
  endpoint?: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  region?: string
}

export class R2BlobStore implements BlobStore {
  readonly kind = "r2" as const
  readonly client: S3Client
  readonly bucket: string

  constructor(config: R2Config, client?: S3Client) {
    const endpoint = config.endpoint || (config.accountId ? `https://${config.accountId}.r2.cloudflarestorage.com` : undefined)
    if (!endpoint) throw new Error("Set R2_ACCOUNT_ID or R2_ENDPOINT.")
    this.bucket = config.bucket
    this.client =
      client ??
      new S3Client({
        region: config.region || "auto",
        endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      })
  }

  localPath() {
    return null
  }

  async putFile(key: string, filePath: string, contentType = "video/mp4") {
    await this.putStream(key, createReadStream(filePath), contentType)
  }

  async putStream(key: string, body: Readable, contentType = "video/mp4") {
    // Multipart upload: handles multi-GB sources without buffering them in memory.
    await new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: assertKey(key), Body: body, ContentType: contentType },
      queueSize: 4,
      partSize: 16 * 1024 * 1024,
    }).done()
  }

  async fetchToFile(key: string, cacheDir: string) {
    const target = cachePath(key, cacheDir)
    const cached = await stat(target).catch(() => null)
    if (cached && cached.size > 0) return target
    await mkdir(cacheDir, { recursive: true })
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }))
    if (!response.Body) throw new Error(`Storage returned no body for ${key}.`)
    const partial = `${target}.part`
    await pipeline(response.Body as Readable, createWriteStream(partial))
    await rename(partial, target)
    return target
  }

  async exists(key: string) {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: assertKey(key) }))
      return true
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
      if (status === 404) return false
      throw error
    }
  }

  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: assertKey(key) }))
  }

  async signedUrl(key: string, options?: { expiresInSec?: number; downloadName?: string }) {
    const safeName = options?.downloadName?.replace(/[^\w .-]/g, "_").slice(0, 80)
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: assertKey(key),
        ResponseContentDisposition: safeName ? `attachment; filename="${safeName}"` : undefined,
      }),
      { expiresIn: Math.min(Math.max(options?.expiresInSec ?? 3600, 60), 7 * 24 * 3600) },
    )
  }
}

export class VercelBlobStore implements BlobStore {
  readonly kind = "blob" as const
  private readonly token: string

  constructor(token: string) {
    if (!token) throw new Error("STORAGE_DRIVER=blob needs BLOB_READ_WRITE_TOKEN.")
    this.token = token
  }

  localPath() {
    return null
  }

  async putFile(key: string, filePath: string, contentType = "video/mp4") {
    await this.putStream(key, createReadStream(filePath), contentType)
  }

  async putStream(key: string, body: Readable, contentType = "video/mp4") {
    await put(assertKey(key), body, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      multipart: true,
      contentType,
      token: this.token,
    })
  }

  async fetchToFile(key: string, cacheDir: string) {
    const target = cachePath(key, cacheDir)
    const cached = await stat(target).catch(() => null)
    if (cached && cached.size > 0) return target
    await mkdir(cacheDir, { recursive: true })
    const response = await get(assertKey(key), { access: "private", token: this.token })
    if (!response?.stream) throw new Error(`Vercel Blob returned no body for ${key}.`)
    const partial = `${target}.part`
    await pipeline(Readable.fromWeb(response.stream as unknown as import("node:stream/web").ReadableStream), createWriteStream(partial))
    await rename(partial, target)
    return target
  }

  async exists(key: string) {
    try {
      await head(assertKey(key), { token: this.token })
      return true
    } catch (error) {
      if (error instanceof BlobNotFoundError) return false
      throw error
    }
  }

  async delete(key: string) {
    await del(assertKey(key), { token: this.token })
  }

  async signedUrl(key: string, options?: { expiresInSec?: number; downloadName?: string }) {
    const cleanKey = assertKey(key)
    const ttlSec = Math.min(Math.max(options?.expiresInSec ?? 3600, 60), 7 * 24 * 3600)
    const validUntil = Date.now() + ttlSec * 1000
    const issued = await issueSignedToken({
      pathname: cleanKey,
      operations: ["get"],
      validUntil,
      token: this.token,
    })
    const { presignedUrl } = await presignUrl(issued, {
      operation: "get",
      pathname: cleanKey,
      access: "private",
      validUntil,
    })
    if (options?.downloadName) {
      const url = new URL(presignedUrl)
      url.searchParams.set("download", "1")
      return url.toString()
    }
    return presignedUrl
  }
}

/** Where a remote object is cached on a worker. A worker that just produced a file can move it here to skip a download. */
export function cachePath(key: string, cacheDir: string) {
  return path.join(cacheDir, assertKey(key).replace(/[:/]/g, "__"))
}

export function storageDriver(env: NodeJS.ProcessEnv = process.env): "local" | "r2" | "blob" {
  const raw = (env.STORAGE_DRIVER || "").trim().toLowerCase()
  if (raw === "r2") return "r2"
  if (raw === "blob" || raw === "vercel-blob") return "blob"
  return "local"
}

const globalStore = globalThis as unknown as { cleepsyBlobStore?: { key: string; store: BlobStore } }

/** The configured store. localRoot is the storage directory (local store and worker cache). */
export function blobStore(localRoot: string, env: NodeJS.ProcessEnv = process.env): BlobStore {
  const driver = storageDriver(env)
  const cacheKey = `${driver}:${localRoot}:${env.R2_BUCKET || ""}:${Boolean(env.BLOB_READ_WRITE_TOKEN)}`
  if (globalStore.cleepsyBlobStore?.key === cacheKey) return globalStore.cleepsyBlobStore.store
  let store: BlobStore
  if (driver === "r2") {
    const missing = ["R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"].filter((name) => !env[name])
    if (!env.R2_ACCOUNT_ID && !env.R2_ENDPOINT) missing.push("R2_ACCOUNT_ID or R2_ENDPOINT")
    if (missing.length) throw new Error(`STORAGE_DRIVER=r2 needs ${missing.join(", ")}.`)
    store = new R2BlobStore({
      accountId: env.R2_ACCOUNT_ID,
      endpoint: env.R2_ENDPOINT,
      bucket: env.R2_BUCKET!,
      accessKeyId: env.R2_ACCESS_KEY_ID!,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    })
  } else if (driver === "blob") {
    store = new VercelBlobStore(env.BLOB_READ_WRITE_TOKEN || "")
  } else {
    store = new LocalBlobStore(localRoot)
  }
  globalStore.cleepsyBlobStore = { key: cacheKey, store }
  return store
}

/** Retention in hours; 0 means keep. Hosted (r2/blob) defaults: sources 24 h, renders 30 days. */
export function retentionHours(env: NodeJS.ProcessEnv = process.env) {
  const hosted = storageDriver(env) !== "local"
  const num = (value: string | undefined, fallback: number) => {
    if (value === undefined || value.trim() === "") return fallback
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
  }
  return {
    sources: num(env.SOURCE_RETENTION_HOURS, hosted ? 24 : 0),
    renders: num(env.RENDER_RETENTION_DAYS, hosted ? 30 : 0) * 24,
  }
}
