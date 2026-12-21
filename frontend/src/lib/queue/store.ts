import { randomUUID } from "node:crypto"

import type { PrismaClient } from "@prisma/client"

import { HttpError, isPermanentError } from "../http"
import { log } from "../log"
import { backoffMs, failureDisposition, recoveryAction } from "./policy"
import { triggerWorkerWakeup } from "./wake"

export type EnqueueInput = {
  type: string
  /** Owner. Filled in from the video or clip when left out. */
  userId?: string | null
  payload?: unknown
  sourceVideoId?: string | null
  clipId?: string | null
  maxAttempts?: number
  runAt?: Date
  unique?: boolean
}

export async function enqueueJob(db: PrismaClient, input: EnqueueInput) {
  if (input.unique) {
    const existing = await db.job.findFirst({
      where: {
        type: input.type,
        sourceVideoId: input.sourceVideoId ?? null,
        clipId: input.clipId ?? null,
        status: { in: ["pending", "running"] },
      },
    })
    if (existing) return { job: existing, created: false }
  }
  let userId = input.userId ?? null
  if (!userId && input.sourceVideoId) {
    userId = (await db.sourceVideo.findUnique({ where: { id: input.sourceVideoId }, select: { userId: true } }))?.userId ?? null
  }
  if (!userId && input.clipId) {
    userId = (await db.clip.findUnique({ where: { id: input.clipId }, select: { userId: true } }))?.userId ?? null
  }
  const job = await db.job.create({
    data: {
      type: input.type,
      userId,
      payloadJson: JSON.stringify(input.payload ?? {}),
      sourceVideoId: input.sourceVideoId ?? null,
      clipId: input.clipId ?? null,
      maxAttempts: input.maxAttempts ?? 3,
      nextRunAt: input.runAt ?? new Date(),
      status: "pending",
      message: "Queued",
    },
  })
  if (!input.runAt || input.runAt.getTime() <= Date.now() + 60_000) {
    triggerWorkerWakeup()
  }
  return { job, created: true }
}

export async function claimNext(db: PrismaClient, now = new Date()) {
  const candidate = await db.job.findFirst({
    where: { status: "pending", nextRunAt: { lte: now } },
    orderBy: { nextRunAt: "asc" },
  })
  if (!candidate) return null
  const lockToken = randomUUID()
  const updated = await db.job.updateMany({
    where: { id: candidate.id, status: "pending" },
    data: {
      status: "running",
      lockedAt: now,
      lockToken,
      attempts: { increment: 1 },
      message: "Running",
    },
  })
  if (updated.count === 0) return null
  return db.job.findUnique({ where: { id: candidate.id } })
}

export async function completeJob(db: PrismaClient, id: string, result?: unknown) {
  await db.job.update({
    where: { id },
    data: {
      status: "succeeded",
      progress: 100,
      message: "Done",
      error: "",
      lockedAt: null,
      resultJson: result === undefined ? "" : JSON.stringify(result),
    },
  })
}

export async function updateJobProgress(db: PrismaClient, id: string, progress: number, message: string) {
  await db.job.update({
    where: { id },
    data: { progress: Math.max(0, Math.min(100, Math.round(progress))), message: message.slice(0, 240) },
  })
}

export async function failJob(db: PrismaClient, id: string, error: unknown, now = new Date()) {
  const job = await db.job.findUnique({ where: { id } })
  if (!job) return null
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 800)
  const disposition = failureDisposition(job.attempts, job.maxAttempts, isPermanentError(error))
  if (disposition === "retry") {
    const nextRunAt = new Date(now.getTime() + backoffMs(job.attempts))
    log("warn", "job will retry", { id, type: job.type, attempts: job.attempts, message })
    return db.job.update({
      where: { id },
      data: {
        status: "pending",
        lockedAt: null,
        lockToken: "",
        error: message,
        message: `Retrying after a failure`,
        nextRunAt,
      },
    })
  }
  log("error", "job failed", { id, type: job.type, message })
  return db.job.update({
    where: { id },
    data: {
      status: "failed",
      lockedAt: null,
      lockToken: "",
      error: message,
      message: "Failed",
    },
  })
}

/** startup=true: this process just started, so every running job was orphaned by the previous process. */
export async function recoverStaleJobs(db: PrismaClient, now = new Date(), startup = false) {
  const running = await db.job.findMany({ where: { status: "running" } })
  let requeued = 0
  let failed = 0
  for (const job of running) {
    const action = startup
      ? job.attempts >= job.maxAttempts
        ? "fail"
        : "requeue"
      : recoveryAction(
      {
        status: job.status,
        lockedAt: job.lockedAt,
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
        type: job.type,
      },
      now,
    )
    if (action === "requeue") {
      await db.job.update({
        where: { id: job.id },
        data: {
          status: "pending",
          lockedAt: null,
          lockToken: "",
          nextRunAt: new Date(now.getTime() + backoffMs(job.attempts)),
          message: "Recovered after the worker stopped",
        },
      })
      requeued += 1
    } else if (action === "fail") {
      await db.job.update({
        where: { id: job.id },
        data: {
          status: "failed",
          lockedAt: null,
          lockToken: "",
          error: "Stopped after the retry limit while the worker was down.",
          message: "Failed",
        },
      })
      failed += 1
    }
  }
  return { requeued, failed }
}

export const VIDEO_BUSY_MESSAGE = "Cleepsy is already working on a video. It processes one at a time."

/** A file upload still streaming in counts as busy; one that crashed stops blocking after this long. */
const UPLOAD_HOLD_MS = 2 * 60 * 60 * 1000

/** One video at a time per user: a queued or running import/process job, or a file still uploading. */
export async function hasActiveVideoJob(db: PrismaClient, userId: string, now = new Date()) {
  const jobs = await db.job.count({
    where: { userId, type: { in: ["import_youtube", "process_video"] }, status: { in: ["pending", "running"] } },
  })
  if (jobs > 0) return true
  const uploading = await db.sourceVideo.count({
    where: { userId, status: "uploading", createdAt: { gte: new Date(now.getTime() - UPLOAD_HOLD_MS) } },
  })
  return uploading > 0
}

/**
 * Starts a video for a user under a per-user lock. The busy check and the
 * create run in one transaction, so two quick requests (a double click, two
 * tabs) can't both pass the check and start two videos.
 */
export async function startVideoExclusive<T>(db: PrismaClient, userId: string, create: (tx: PrismaClient) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`video:${userId}`}))`
    const client = tx as unknown as PrismaClient
    if (await hasActiveVideoJob(client, userId)) throw new HttpError(409, VIDEO_BUSY_MESSAGE)
    return create(client)
  }, { maxWait: 10_000, timeout: 30_000 })
}
