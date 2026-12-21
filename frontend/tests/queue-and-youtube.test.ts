import { describe, expect, it } from "vitest"

import { backoffMs, failureDisposition, recoveryAction, staleMsFor } from "../src/lib/queue/policy"
import { claimNext, completeJob, enqueueJob, failJob, recoverStaleJobs } from "../src/lib/queue/store"
import { tempDb } from "./helpers/db"
import { performUpload } from "../src/lib/youtube/service"
import {
  applyQuota,
  assertPublicAllowed,
  clipIdempotencyKey,
  decideUpload,
  extractYoutubeVideoId,
  formatStudioDescription,
  nextOccurrence,
  youtubePublishPlan,
  youtubeStudioUploadUrl,
} from "../src/lib/youtube/policy"

describe("queue policy", () => {
  it("backs off and then caps", () => {
    expect(backoffMs(1)).toBe(5000)
    expect(backoffMs(2)).toBe(10000)
    expect(backoffMs(3)).toBe(20000)
    expect(backoffMs(12)).toBe(5 * 60 * 1000)
  })

  it("requeues a stale lock and fails once retries are spent", () => {
    const now = new Date("2026-01-01T00:00:00Z")
    const fresh = recoveryAction({ status: "running", lockedAt: now, attempts: 1, maxAttempts: 3, type: "render_clip" }, now)
    expect(fresh).toBe("leave")
    const staleAt = new Date(now.getTime() + staleMsFor("render_clip") + 1000)
    expect(recoveryAction({ status: "running", lockedAt: now, attempts: 1, maxAttempts: 3, type: "render_clip" }, staleAt)).toBe("requeue")
    expect(recoveryAction({ status: "running", lockedAt: now, attempts: 3, maxAttempts: 3, type: "render_clip" }, staleAt)).toBe("fail")
    expect(failureDisposition(1, 3, false)).toBe("retry")
    expect(failureDisposition(1, 3, true)).toBe("fail")
  })
})

describe("queue recovery", () => {
  it("requeues a dead worker's job and stops after the retry limit", async () => {
    const { db, close } = await tempDb()
    try {
      const queued = await enqueueJob(db, { type: "render_clip", maxAttempts: 2 })
      const claimed = await claimNext(db)
      expect(claimed?.id).toBe(queued.job.id)
      expect(claimed?.attempts).toBe(1)
      const stale = new Date(Date.now() - staleMsFor("render_clip") - 60_000)
      await db.job.update({
        where: { id: queued.job.id },
        data: { lockedAt: stale },
      })
      const recovered = await recoverStaleJobs(db, new Date())
      expect(recovered.requeued).toBe(1)
      const pending = await db.job.findUnique({ where: { id: queued.job.id } })
      expect(pending?.status).toBe("pending")

      const second = await claimNext(db, new Date(Date.now() + backoffMs(1) + 1000))
      expect(second?.attempts).toBe(2)
      await db.job.update({ where: { id: queued.job.id }, data: { lockedAt: stale } })
      const failed = await recoverStaleJobs(db, new Date())
      expect(failed.failed).toBe(1)
      const done = await db.job.findUnique({ where: { id: queued.job.id } })
      expect(done?.status).toBe("failed")
      const again = await recoverStaleJobs(db, new Date("2026-01-01T08:00:00Z"))
      expect(again).toEqual({ requeued: 0, failed: 0 })
    } finally {
      await close()
    }
  })

  it("retries with backoff and then gives up", async () => {
    const { db, close } = await tempDb()
    try {
      const queued = await enqueueJob(db, { type: "cleanup", maxAttempts: 2 })
      const claimed = await claimNext(db)
      const now = new Date("2026-04-01T00:00:00Z")
      const retried = await failJob(db, claimed!.id, new Error("ffmpeg failed"), now)
      expect(retried?.status).toBe("pending")
      expect(retried?.nextRunAt.getTime()).toBe(now.getTime() + backoffMs(1))
      await claimNext(db, new Date(now.getTime() + backoffMs(1)))
      const finished = await failJob(db, queued.job.id, new Error("ffmpeg failed"), now)
      expect(finished?.status).toBe("failed")
      await completeJob(db, queued.job.id)
      const completed = await db.job.findUnique({ where: { id: queued.job.id } })
      expect(completed?.status).toBe("succeeded")
    } finally {
      await close()
    }
  })
})

describe("upload policy", () => {
  it("does not upload a clip that already has a video id", () => {
    expect(decideUpload(null)).toEqual({ action: "create" })
    expect(decideUpload({ status: "uploaded", youtubeVideoId: "abc" })).toEqual({ action: "already_done", youtubeVideoId: "abc" })
    expect(decideUpload({ status: "uploading", youtubeVideoId: "" }).action).toBe("verify_remote")
    expect(decideUpload({ status: "failed", youtubeVideoId: "" }).action).toBe("verify_remote")
  })

  it("blocks public publishing until it is explicitly confirmed", () => {
    expect(assertPublicAllowed({ privacy: "private", confirmPublic: false, allowUnattendedPublic: false, hasConfirmedFirstPublic: false }).ok).toBe(true)
    const blocked = assertPublicAllowed({ privacy: "public", confirmPublic: false, allowUnattendedPublic: false, hasConfirmedFirstPublic: false })
    expect(blocked.ok).toBe(false)
    const first = assertPublicAllowed({ privacy: "public", confirmPublic: true, allowUnattendedPublic: false, hasConfirmedFirstPublic: false })
    expect(first.ok && first.markFirstPublic).toBe(true)
    const later = assertPublicAllowed({ privacy: "public", confirmPublic: false, allowUnattendedPublic: true, hasConfirmedFirstPublic: true })
    expect(later.ok).toBe(true)
    const needsFirst = assertPublicAllowed({ privacy: "public", confirmPublic: false, allowUnattendedPublic: true, hasConfirmedFirstPublic: false })
    expect(needsFirst.ok).toBe(false)
  })

  it("schedules a public video with YouTube publishAt and waits locally for unlisted", () => {
    const now = new Date("2026-05-01T12:00:00Z")
    const later = new Date("2026-05-01T18:00:00Z")
    const pub = youtubePublishPlan({ privacy: "public", scheduleAt: later, now })
    expect(pub.uploadPrivacy).toBe("private")
    expect(pub.publishAt).toBe(later.toISOString())
    expect(pub.waitUntil).toBeNull()
    const unlisted = youtubePublishPlan({ privacy: "unlisted", scheduleAt: later, now })
    expect(unlisted.waitUntil?.toISOString()).toBe(later.toISOString())
    expect(unlisted.publishAt).toBeNull()
    const immediate = youtubePublishPlan({ privacy: "public", scheduleAt: null, now })
    expect(immediate).toEqual({ uploadPrivacy: "public", publishAt: null, waitUntil: null })
  })

  it("moves a daily slot to tomorrow when today's time has passed", () => {
    const now = new Date(2026, 4, 2, 19, 0, 0)
    const next = nextOccurrence(now, "18:00")
    expect(next.getDate()).toBe(3)
    expect(next.getHours()).toBe(18)
  })

  it("resets quota on a new day and blocks an upload that does not fit", () => {
    expect(applyQuota({ day: "2026-01-01", used: 9000, limit: 10000 }, "2026-01-02", 1600)).toEqual({ ok: true, day: "2026-01-02", used: 1600 })
    const blocked = applyQuota({ day: "2026-01-02", used: 9000, limit: 10000 }, "2026-01-02", 1600)
    expect(blocked.ok).toBe(false)
  })

  it("extracts YouTube video ids and formats YouTube Studio descriptions and upload links", () => {
    expect(extractYoutubeVideoId("dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ")
    expect(extractYoutubeVideoId("https://youtube.com/shorts/dQw4w9WgXcQ?feature=share")).toBe("dQw4w9WgXcQ")
    expect(extractYoutubeVideoId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ")
    expect(extractYoutubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ")
    expect(extractYoutubeVideoId("https://example.com/not-youtube")).toBe("")
    expect(extractYoutubeVideoId("bad")).toBe("")

    expect(formatStudioDescription("Clutch round #shorts", ["#Shorts", "#Gaming", "gaming"])).toBe(
      "Clutch round #shorts\n\n#Gaming",
    )
    expect(youtubeStudioUploadUrl("")).toBe("https://studio.youtube.com")
    expect(youtubeStudioUploadUrl("UC123")).toBe("https://studio.youtube.com/channel/UC123/videos/upload?d=ud")
  })
})

describe("duplicate uploads", () => {
  it("skips a second insert for the same file and reuses a video found after a crash", async () => {
    const { db, close, user } = await tempDb()
    const calls: string[] = []
    const client = {
      async insertVideo() {
        calls.push("insert")
        return { videoId: "vid-1" }
      },
      async findExistingByMarker() {
        calls.push("search")
        return null
      },
    }
    const request = {
      userId: "",
      clipId: "",
      idempotencyKey: clipIdempotencyKey("clip", "abc"),
      filePath: "/tmp/clip.mp4",
      title: "Finish",
      description: "The race ends.",
      hashtags: ["#Shorts", "#Gameplay", "#Highlights"],
      privacy: "private" as const,
      publishAt: null,
      scheduledAt: null,
      marker: "cleepsy:clip",
      categoryId: "20",
      quotaLimit: 10000,
      quotaUsed: 0,
      quotaDay: "2026-01-02",
      now: new Date("2026-01-02T12:00:00Z"),
    }
    try {
      const owner = await user()
      request.userId = owner.id
      const video = await db.sourceVideo.create({
        data: {
          userId: owner.id,
          title: "Source",
          sourceType: "upload",
          sourceKey: "sources/test/source.mp4",
          permissionConfirmed: true,
          permissionText: "yes",
          permissionConfirmedAt: new Date(),
        },
      })
      const clip = await db.clip.create({
        data: { userId: owner.id, sourceVideoId: video.id, startSec: 0, endSec: 10, title: "Finish", outputKey: "clips/test/clip.mp4", status: "approved" },
      })
      request.clipId = clip.id
      const first = await performUpload(db, client, request)
      const second = await performUpload(db, client, { ...request, quotaUsed: 1600 })
      expect(first.youtubeVideoId).toBe("vid-1")
      expect(second.skipped).toBe(true)
      expect(calls.filter((call) => call === "insert")).toHaveLength(1)

      await db.upload.update({ where: { idempotencyKey: request.idempotencyKey }, data: { youtubeVideoId: "", status: "uploading" } })
      const crashed = {
        async insertVideo() {
          calls.push("insert-again")
          return { videoId: "should-not" }
        },
        async findExistingByMarker() {
          return "vid-1"
        },
      }
      const recovered = await performUpload(db, crashed, { ...request, quotaUsed: 1600 })
      expect(recovered.youtubeVideoId).toBe("vid-1")
      expect(calls).not.toContain("insert-again")
      const rows = await db.upload.count({ where: { idempotencyKey: request.idempotencyKey } })
      expect(rows).toBe(1)
    } finally {
      await close()
    }
  })
})
