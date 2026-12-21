import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, rename, rm, stat } from "node:fs/promises"
import path from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"

import type { PrismaClient } from "@prisma/client"
import { google } from "googleapis"

import { authorizedDriveClient } from "../youtube/google"
import { assertKey, cachePath, isDriveKey, type BlobStore } from "./blob"

const DRIVE_PREFIX = "gdrive:"
const folderCache = new Map<string, string>()

export function driveKey(fileId: string): string {
  return assertKey(`${DRIVE_PREFIX}${fileId}`)
}

export function driveFileId(key: string): string {
  if (!isDriveKey(key)) throw new Error(`Not a Google Drive storage key: ${key}`)
  return key.slice(DRIVE_PREFIX.length)
}

async function ensureCleepsyFolder(drive: ReturnType<typeof google.drive>, userId: string): Promise<string> {
  const cached = folderCache.get(userId)
  if (cached) return cached

  const listed = await drive.files.list({
    q: "name = 'Cleepsy' and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
    fields: "files(id)",
    pageSize: 1,
    spaces: "drive",
  })
  const existingId = listed.data.files?.[0]?.id
  if (existingId) {
    folderCache.set(userId, existingId)
    return existingId
  }

  const created = await drive.files.create({
    requestBody: {
      name: "Cleepsy",
      mimeType: "application/vnd.google-apps.folder",
    },
    fields: "id",
  })
  const folderId = created.data.id
  if (!folderId) throw new Error("Google Drive did not return a folder id.")
  folderCache.set(userId, folderId)
  return folderId
}

/** Uploads a heavy local file into the user's own Google Drive ("Cleepsy" folder) and returns `gdrive:<fileId>`. */
export async function uploadFileToUserDrive(
  db: PrismaClient,
  userId: string,
  filePath: string,
  filename: string,
  contentType = "video/mp4",
): Promise<string> {
  const auth = await authorizedDriveClient(db, userId)
  const drive = google.drive({ version: "v3", auth })
  const folderId = await ensureCleepsyFolder(drive, userId)
  const created = await drive.files.create({
    requestBody: {
      name: filename,
      parents: [folderId],
    },
    media: {
      mimeType: contentType,
      body: createReadStream(filePath),
    },
    fields: "id",
  })
  const fileId = created.data.id
  if (!fileId) throw new Error("Google Drive did not return a file id.")
  return driveKey(fileId)
}

export async function downloadFromUserDrive(
  db: PrismaClient,
  userId: string,
  key: string,
  cacheDir: string,
): Promise<string> {
  const target = cachePath(key, cacheDir)
  try {
    await stat(target)
    return target
  } catch {
    /* cache miss */
  }
  const auth = await authorizedDriveClient(db, userId)
  const drive = google.drive({ version: "v3", auth })
  const fileId = driveFileId(key)
  await mkdir(path.dirname(target), { recursive: true })
  const partial = `${target}.part`
  const response = await drive.files.get({ fileId, alt: "media" }, { responseType: "stream" })
  await pipeline(response.data as unknown as Readable, createWriteStream(partial))
  await rename(partial, target)
  return target
}

/** Initiates a browser -> Google Drive resumable upload session inside the user's "Cleepsy" folder. */
export async function createUserDriveResumableUpload(
  db: PrismaClient,
  userId: string,
  input: { videoId: string; filename: string; contentType?: string; sizeBytes?: number; origin?: string | null },
): Promise<{ uploadUrl: string }> {
  const auth = await authorizedDriveClient(db, userId)
  const drive = google.drive({ version: "v3", auth })
  const folderId = await ensureCleepsyFolder(drive, userId)
  const { token } = await auth.getAccessToken()
  if (!token) throw new Error("Could not obtain a Google Drive access token.")

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json; charset=UTF-8",
    "X-Upload-Content-Type": input.contentType || "video/mp4",
  }
  if (input.sizeBytes && Number.isFinite(input.sizeBytes) && input.sizeBytes > 0) {
    headers["X-Upload-Content-Length"] = String(Math.round(input.sizeBytes))
  }
  if (input.origin) {
    headers.Origin = input.origin
  }

  const initRes = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: input.filename,
      parents: [folderId],
      appProperties: { videoId: input.videoId, userId },
    }),
  })
  if (!initRes.ok) {
    const detail = await initRes.text().catch(() => "")
    throw new Error(`Google Drive upload init failed (${initRes.status}): ${detail.slice(0, 300)}`)
  }
  const uploadUrl = initRes.headers.get("location")
  if (!uploadUrl) throw new Error("Google Drive did not return a resumable upload location.")
  return { uploadUrl }
}

/** Confirms a directly uploaded Google Drive file exists, is not trashed, and belongs to the expected videoId. */
export async function verifyUserDriveUpload(
  db: PrismaClient,
  userId: string,
  key: string,
  expectedVideoId: string,
): Promise<boolean> {
  try {
    const auth = await authorizedDriveClient(db, userId)
    const drive = google.drive({ version: "v3", auth })
    const res = await drive.files.get({ fileId: driveFileId(key), fields: "id,trashed,appProperties" })
    return Boolean(
      res.data.id &&
        !res.data.trashed &&
        res.data.appProperties?.videoId === expectedVideoId &&
        res.data.appProperties?.userId === userId,
    )
  } catch {
    return false
  }
}

/** Streams a private `gdrive:` file directly to the browser with HTTP Range support for seeking/downloads. */
export async function streamFromUserDrive(
  request: Request,
  db: PrismaClient,
  userId: string,
  key: string,
  options?: { downloadName?: string; contentType?: string },
): Promise<Response> {
  const auth = await authorizedDriveClient(db, userId)
  const { token } = await auth.getAccessToken()
  if (!token) throw new Error("Google Drive access token unavailable.")

  const upstreamHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  }
  const range = request.headers.get("range")
  if (range) upstreamHeaders.Range = range

  const upstream = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId(key))}?alt=media`,
    { headers: upstreamHeaders },
  )
  if (!upstream.ok && upstream.status !== 206) {
    return new Response("Could not load file from Google Drive.", { status: upstream.status })
  }

  const out = new Headers({
    "content-type": options?.contentType || upstream.headers.get("content-type") || "video/mp4",
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=0",
  })
  const len = upstream.headers.get("content-length")
  if (len) out.set("content-length", len)
  const contentRange = upstream.headers.get("content-range")
  if (contentRange) out.set("content-range", contentRange)
  if (options?.downloadName) {
    const safeName = options.downloadName.replace(/["\r\n]/g, "")
    out.set("content-disposition", `attachment; filename="${safeName}"`)
  }
  return new Response(upstream.body, { status: upstream.status, headers: out })
}

export async function existsInUserDrive(db: PrismaClient, userId: string, key: string): Promise<boolean> {
  try {
    const auth = await authorizedDriveClient(db, userId)
    const drive = google.drive({ version: "v3", auth })
    const fileId = driveFileId(key)
    const res = await drive.files.get({ fileId, fields: "id,trashed" })
    return Boolean(res.data.id && !res.data.trashed)
  } catch {
    return false
  }
}

export async function deleteFromUserDrive(db: PrismaClient, userId: string, key: string): Promise<void> {
  try {
    const auth = await authorizedDriveClient(db, userId)
    const drive = google.drive({ version: "v3", auth })
    await drive.files.delete({ fileId: driveFileId(key) })
  } catch (error) {
    const status = (error as { code?: number; status?: number })?.code ?? (error as { status?: number })?.status
    if (status === 404) return
    throw error
  } finally {
    await rm(`${key}.part`, { force: true }).catch(() => undefined)
  }
}

/**
 * Wraps a BlobStore so any `gdrive:<fileId>` key routes transparently to the user's Google Drive,
 * while all other keys delegate to the server's configured BlobStore (`blob`, `r2`, or `local`).
 */
export function withUserDrive(db: PrismaClient, userId: string, base: BlobStore): BlobStore {
  return {
    get kind() {
      return base.kind
    },
    putFile(key, filePath, contentType) {
      return base.putFile(key, filePath, contentType)
    },
    putStream(key, body, contentType) {
      return base.putStream(key, body, contentType)
    },
    fetchToFile(key, cacheDir) {
      if (isDriveKey(key)) return downloadFromUserDrive(db, userId, key, cacheDir)
      return base.fetchToFile(key, cacheDir)
    },
    exists(key) {
      if (isDriveKey(key)) return existsInUserDrive(db, userId, key)
      return base.exists(key)
    },
    delete(key) {
      if (isDriveKey(key)) return deleteFromUserDrive(db, userId, key)
      return base.delete(key)
    },
    async signedUrl(key, options) {
      if (isDriveKey(key)) return null
      return base.signedUrl(key, options)
    },
    async streamResponse(request, key, options) {
      if (isDriveKey(key)) return streamFromUserDrive(request, db, userId, key, options)
      throw new Error(`Unsupported stream key: ${key}`)
    },
    localPath(key) {
      if (isDriveKey(key)) return null
      return base.localPath(key)
    },
  }
}
