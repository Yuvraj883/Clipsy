import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Readable } from "node:stream"

import { S3Client } from "@aws-sdk/client-s3"
import { afterEach, describe, expect, it } from "vitest"

import { cachePath, clipKey, isDriveKey, LocalBlobStore, R2BlobStore, retentionHours, sourceKey, storageDriver, VercelBlobStore } from "../src/lib/storage/blob"
import { driveFileId, driveKey } from "../src/lib/storage/drive"

const scratch = () => mkdtempSync(path.join(tmpdir(), "cleepsy-blob-"))
const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv

describe("storage keys", () => {
  it("builds per-user keys and refuses traversal", () => {
    expect(sourceKey("user1", "vid1")).toBe("sources/user1/vid1.mp4")
    expect(sourceKey("user1", "vid1", "MOV")).toBe("sources/user1/vid1.MOV")
    expect(clipKey("user1", "clip1")).toBe("clips/user1/clip1.mp4")
    expect(() => sourceKey("../etc", "x")).toThrow()
    expect(isDriveKey("gdrive:1AbC_23-xyz")).toBe(true)
    expect(isDriveKey("sources/u/v.mp4")).toBe(false)
    expect(driveKey("1AbC_23-xyz")).toBe("gdrive:1AbC_23-xyz")
    expect(driveFileId("gdrive:1AbC_23-xyz")).toBe("1AbC_23-xyz")
    expect(cachePath("gdrive:1AbC_23-xyz", "/tmp/cache")).toBe("/tmp/cache/gdrive__1AbC_23-xyz")
    expect(() => new LocalBlobStore(scratch()).localPath("sources/u/../../x.mp4")).toThrow()
    expect(() => new LocalBlobStore(scratch()).localPath("/etc/passwd")).toThrow()
  })
})

describe("local blob store", () => {
  it("moves files into place, streams uploads, and deletes", async () => {
    const root = scratch()
    const store = new LocalBlobStore(root)
    const key = clipKey("u1", "c1")
    const temp = path.join(root, "made.mp4")
    writeFileSync(temp, "render")
    await store.putFile(key, temp)
    expect(existsSync(temp)).toBe(false)
    expect(await store.fetchToFile(key)).toBe(path.join(root, "clips/u1/c1.mp4"))
    expect(await store.signedUrl()).toBeNull()

    // A file written straight to its key's path is left alone.
    await store.putFile(key, store.localPath(key))
    expect(readFileSync(store.localPath(key), "utf8")).toBe("render")

    const upload = sourceKey("u1", "v1")
    await store.putStream(upload, Readable.from(["a", "b"]))
    expect(readFileSync(store.localPath(upload), "utf8")).toBe("ab")
    expect(await store.exists(upload)).toBe(true)
    await store.delete(upload)
    expect(await store.exists(upload)).toBe(false)
  })
})

describe("R2 blob store", () => {
  const config = { accountId: "acct123", bucket: "cleepsy-media", accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secretexample" }

  it("signs short-lived download URLs against the account endpoint (offline)", async () => {
    const store = new R2BlobStore(config)
    const url = new URL(await store.signedUrl(clipKey("u1", "c1"), { downloadName: 'Big "win".mp4' }))
    expect(url.host).toBe("acct123.r2.cloudflarestorage.com")
    expect(url.pathname).toBe("/cleepsy-media/clips/u1/c1.mp4")
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600")
    expect(url.searchParams.get("response-content-disposition")).toBe('attachment; filename="Big _win_.mp4"')
    expect(store.localPath()).toBeNull()
  })

  it("downloads into the cache once, deletes, and reports missing objects", async () => {
    const sent: string[] = []
    const fake = {
      async send(command: { constructor: { name: string }; input: { Key: string } }) {
        sent.push(`${command.constructor.name}:${command.input.Key}`)
        if (command.constructor.name === "GetObjectCommand") return { Body: Readable.from(["video-bytes"]) }
        if (command.constructor.name === "HeadObjectCommand") throw Object.assign(new Error("NotFound"), { $metadata: { httpStatusCode: 404 } })
        return {}
      },
    } as unknown as S3Client
    const store = new R2BlobStore(config, fake)
    const cache = scratch()
    const key = sourceKey("u1", "v1")
    const first = await store.fetchToFile(key, cache)
    const second = await store.fetchToFile(key, cache)
    expect(first).toBe(cachePath(key, cache))
    expect(second).toBe(first)
    expect(readFileSync(first, "utf8")).toBe("video-bytes")
    expect(sent.filter((entry) => entry.startsWith("GetObjectCommand"))).toHaveLength(1)
    expect(await store.exists(key)).toBe(false)
    await store.delete(key)
    expect(sent).toContain(`DeleteObjectCommand:${key}`)
  })

  it("needs an endpoint", () => {
    expect(() => new R2BlobStore({ ...config, accountId: undefined })).toThrow(/R2_ACCOUNT_ID/)
  })
})

describe("retention settings", () => {
  it("is off locally and 24 h / 30 days on R2 or Vercel Blob, overridable", () => {
    expect(retentionHours(env({}))).toEqual({ sources: 0, renders: 0 })
    expect(retentionHours(env({ STORAGE_DRIVER: "r2" }))).toEqual({ sources: 24, renders: 720 })
    expect(retentionHours(env({ STORAGE_DRIVER: "blob" }))).toEqual({ sources: 24, renders: 720 })
    expect(retentionHours(env({ STORAGE_DRIVER: "r2", SOURCE_RETENTION_HOURS: "0", RENDER_RETENTION_DAYS: "7" }))).toEqual({ sources: 0, renders: 168 })
    expect(retentionHours(env({ SOURCE_RETENTION_HOURS: "nope" }))).toEqual({ sources: 0, renders: 0 })
    expect(storageDriver(env({ STORAGE_DRIVER: "blob" }))).toBe("blob")
    expect(() => new VercelBlobStore("")).toThrow(/BLOB_READ_WRITE_TOKEN/)
  })
})

describe("retention sweep and worker heartbeat", () => {
  const saved = { ...process.env }
  afterEach(() => {
    for (const key of ["STORAGE_DIR", "STORAGE_DRIVER", "SOURCE_RETENTION_HOURS", "RENDER_RETENTION_DAYS", "CLEEPSY_WORKER"]) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  it("removes old sources and renders but keeps busy or fresh ones", async () => {
    const { tempDb } = await import("./helpers/db")
    const { applyRetention } = await import("../src/lib/pipeline/jobs")
    const { db, close, user } = await tempDb()
    const root = scratch()
    process.env.STORAGE_DIR = root
    process.env.SOURCE_RETENTION_HOURS = "24"
    process.env.RENDER_RETENTION_DAYS = "30"
    const store = new LocalBlobStore(root)
    try {
      const owner = await user()
      const now = new Date("2026-12-13T12:00:00Z")
      const old = new Date("2026-12-10T12:00:00Z")
      const video = async (id: string, status: string) => {
        const key = sourceKey(owner.id, id)
        await store.putStream(key, Readable.from(["src"]))
        await db.sourceVideo.create({
          data: { id, userId: owner.id, title: id, sourceType: "upload", sourceKey: key, status, permissionConfirmed: true, permissionText: "yes", permissionConfirmedAt: old },
        })
        return key
      }
      const doneKey = await video("vdone", "ready")
      const busyKey = await video("vbusy", "ready")
      const freshKey = await video("vfresh", "ready")
      await db.clip.create({ data: { userId: owner.id, sourceVideoId: "vbusy", startSec: 0, endSec: 5, title: "pending", status: "candidate" } })
      await db.$executeRawUnsafe(`UPDATE "SourceVideo" SET "updatedAt" = $1 WHERE id IN ('vdone', 'vbusy')`, old)

      const renderKey = clipKey(owner.id, "cold")
      await store.putStream(renderKey, Readable.from(["mp4"]))
      await db.clip.create({
        data: { id: "cold", userId: owner.id, sourceVideoId: "vdone", startSec: 0, endSec: 5, title: "old", status: "published", outputKey: renderKey, renderedAt: new Date("2026-11-01T00:00:00Z") },
      })
      const warmKey = clipKey(owner.id, "warm")
      await store.putStream(warmKey, Readable.from(["mp4"]))
      await db.clip.create({
        data: { id: "warm", userId: owner.id, sourceVideoId: "vdone", startSec: 5, endSec: 9, title: "new", status: "ready", outputKey: warmKey, renderedAt: old },
      })

      const result = await applyRetention(db, now)
      expect(result).toEqual({ sourcesRemoved: 1, rendersRemoved: 1 })
      expect(await store.exists(doneKey)).toBe(false)
      expect(await store.exists(busyKey)).toBe(true)
      expect(await store.exists(freshKey)).toBe(true)
      expect(await store.exists(renderKey)).toBe(false)
      expect(await store.exists(warmKey)).toBe(true)
      const done = await db.sourceVideo.findUniqueOrThrow({ where: { id: "vdone" } })
      expect(done.sourceKey).toBe("")
      expect(done.sourceDeletedAt).not.toBeNull()
      expect((await db.clip.findUniqueOrThrow({ where: { id: "cold" } })).outputKey).toBe("")
      expect((await db.clip.findUniqueOrThrow({ where: { id: "cold" } })).title).toBe("old")
    } finally {
      await close()
    }
  })

  it("reports an external worker offline until it checks in", async () => {
    const { tempDb } = await import("./helpers/db")
    const { recordHeartbeat, workerHealth } = await import("../src/lib/queue/heartbeat")
    const { db, close } = await tempDb()
    process.env.STORAGE_DIR = scratch()
    process.env.CLEEPSY_WORKER = "external"
    try {
      const before = await workerHealth(db)
      expect(before.worker).toMatchObject({ mode: "external", online: false })
      expect(before.tools).toBeNull()
      const now = new Date()
      await recordHeartbeat(db, now)
      const after = await workerHealth(db, new Date(now.getTime() + 60_000))
      expect(after.worker.online).toBe(true)
      expect(after.tools?.node).toBe(process.version)
      expect((await workerHealth(db, new Date(now.getTime() + 10 * 60_000))).worker.online).toBe(false)
    } finally {
      await close()
    }
  })
})
