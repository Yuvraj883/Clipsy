import { Prisma } from "@prisma/client"
import type { PrismaClient } from "@prisma/client"

import { QUOTA_COSTS } from "../constants"
import { applyQuota, decideUpload, quotaDay, withMarker, youtubeTags, type Privacy } from "./policy"

export type InsertVideoInput = {
  filePath: string
  title: string
  description: string
  tags: string[]
  privacy: Privacy
  publishAt: string | null
  categoryId: string
}

export type YoutubeClient = {
  insertVideo(input: InsertVideoInput): Promise<{ videoId: string }>
  findExistingByMarker(marker: string): Promise<string | null>
}

export type UploadRequest = {
  userId: string
  clipId: string
  idempotencyKey: string
  filePath: string
  title: string
  description: string
  hashtags: string[]
  privacy: Privacy
  publishAt: string | null
  scheduledAt: Date | null
  marker: string
  categoryId: string
  quotaLimit: number
  quotaUsed: number
  quotaDay: string
  now?: Date
}

export async function performUpload(db: PrismaClient, client: YoutubeClient, request: UploadRequest) {
  const now = request.now ?? new Date()
  const existing = await db.upload.findUnique({ where: { idempotencyKey: request.idempotencyKey } })
  const decision = decideUpload(
    existing ? { status: existing.status, youtubeVideoId: existing.youtubeVideoId } : null,
  )
  if (decision.action === "already_done") {
    return { youtubeVideoId: decision.youtubeVideoId, skipped: true, quotaUnits: 0 }
  }

  if (decision.action === "verify_remote") {
    const quota = applyQuota(
      { day: request.quotaDay, used: request.quotaUsed, limit: request.quotaLimit },
      quotaDay(now),
      QUOTA_COSTS.searchList,
    )
    if (!quota.ok) throw new Error(quota.reason)
    await rememberQuota(db, quota.day, quota.used)
    request.quotaDay = quota.day
    request.quotaUsed = quota.used
    const found = await client.findExistingByMarker(request.marker)
    if (found && existing) {
      await db.upload.update({
        where: { id: existing.id },
        data: { youtubeVideoId: found, status: request.publishAt ? "scheduled" : "uploaded", error: "" },
      })
      return { youtubeVideoId: found, skipped: true, quotaUnits: QUOTA_COSTS.searchList }
    }
  }

  const uploadCost = applyQuota(
    { day: request.quotaDay, used: request.quotaUsed, limit: request.quotaLimit },
    quotaDay(now),
    QUOTA_COSTS.videosInsert,
  )
  if (!uploadCost.ok) throw new Error(uploadCost.reason)

  let row = existing
  if (!row) {
    try {
      row = await db.upload.create({
        data: {
          userId: request.userId,
          clipId: request.clipId,
          idempotencyKey: request.idempotencyKey,
          privacy: request.publishAt ? "private" : request.privacy,
          title: request.title.slice(0, 100),
          description: withMarker(request.description, request.marker),
          tagsJson: JSON.stringify(youtubeTags(request.hashtags)),
          scheduledAt: request.scheduledAt,
          publishAt: request.publishAt ? new Date(request.publishAt) : null,
          status: "uploading",
          quotaUnits: QUOTA_COSTS.videosInsert,
        },
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await db.upload.findUnique({ where: { idempotencyKey: request.idempotencyKey } })
        if (raced?.youtubeVideoId) {
          return { youtubeVideoId: raced.youtubeVideoId, skipped: true, quotaUnits: 0 }
        }
        throw new Error("Another upload for this exact clip file is already in progress.")
      }
      throw error
    }
  } else {
    row = await db.upload.update({
      where: { id: row.id },
      data: { status: "uploading", error: "" },
    })
  }

  await rememberQuota(db, uploadCost.day, uploadCost.used)
  const description = withMarker(request.description, request.marker)
  const created = await client.insertVideo({
    filePath: request.filePath,
    title: request.title.slice(0, 100),
    description,
    tags: youtubeTags(request.hashtags),
    privacy: request.publishAt ? "private" : request.privacy,
    publishAt: request.publishAt,
    categoryId: request.categoryId || "20",
  })
  await db.upload.update({
    where: { id: row.id },
    data: {
      youtubeVideoId: created.videoId,
      status: request.publishAt ? "scheduled" : "uploaded",
      description,
      error: "",
    },
  })
  await db.clip.update({
    where: { id: request.clipId },
    data: { status: "published" },
  })
  return { youtubeVideoId: created.videoId, skipped: false, quotaUnits: QUOTA_COSTS.videosInsert }
}

async function rememberQuota(db: PrismaClient, day: string, used: number) {
  await db.appSetting.update({
    where: { id: "default" },
    data: { quotaDay: day, quotaUnitsUsed: used },
  })
}
