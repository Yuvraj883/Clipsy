import cron from "node-cron"

import { prepareDatabase, prisma, resetDatabase } from "../db"
import { refundUsage } from "../billing/plan"
import { log } from "../log"
import { runAnalyzeStyle } from "../styles/analyze"
import { runCleanup, runImport, runProcess, runRender, runUpload, scanSchedules } from "../pipeline/jobs"
import { youtubeApi } from "../youtube/google"
import { recordHeartbeat } from "./heartbeat"
import { claimNext, completeJob, failJob, recoverStaleJobs } from "./store"

const globalState = globalThis as unknown as { cleepsyWorker?: boolean }
let ticking = false
let beating = false
let stopping = false
const HEARTBEAT_TIMEOUT_MS = 15_000
const timers: Array<ReturnType<typeof setInterval>> = []
const tasks: Array<{ stop: () => void }> = []

async function dispatch(job: NonNullable<Awaited<ReturnType<typeof claimNext>>>) {
  if (job.type === "import_youtube") return runImport(prisma, job)
  if (job.type === "process_video") return runProcess(prisma, job)
  if (job.type === "render_clip") return runRender(prisma, job)
  if (job.type === "upload_youtube") {
    if (!job.userId) throw new Error("Upload job has no owner.")
    return runUpload(prisma, job, await youtubeApi(prisma, job.userId))
  }
  if (job.type === "cleanup") return runCleanup(prisma)
  if (job.type === "analyze_style") return runAnalyzeStyle(prisma, job)
  throw new Error(`Unknown job type ${job.type}`)
}

/** A job that failed for good gives back what it charged. Retries keep the charge. */
async function refundIfFinal(job: NonNullable<Awaited<ReturnType<typeof claimNext>>>) {
  const latest = await prisma.job.findUnique({ where: { id: job.id }, select: { status: true } })
  if (latest?.status !== "failed") return
  if (job.type === "process_video" && job.sourceVideoId) {
    const payload = JSON.parse(job.payloadJson || "{}") as { rerankOnly?: boolean }
    // A re-rank charges nothing, so it must not refund the original processing.
    if (!payload.rerankOnly) await refundUsage(prisma, { sourceVideoId: job.sourceVideoId })
  }
  if (job.type === "render_clip" && job.clipId) {
    const clip = await prisma.clip.findUnique({ where: { id: job.clipId }, select: { outputKey: true, renderedAt: true } })
    if (clip && !clip.outputKey && !clip.renderedAt) await refundUsage(prisma, { clipId: job.clipId })
  }
}

export async function tick(): Promise<boolean> {
  if (ticking || stopping) return false
  ticking = true
  try {
    const job = await claimNext(prisma)
    if (!job) return false
    try {
      const result = await dispatch(job)
      if (result && typeof result === "object" && "deferred" in result && result.deferred && "runAt" in result) {
          await prisma.job.update({
          where: { id: job.id },
          data: {
            status: "pending",
            lockedAt: null,
            lockToken: "",
            attempts: Math.max(0, job.attempts - 1),
            nextRunAt: result.runAt as Date,
            message: "Waiting for the scheduled time",
          },
        })
        return true
      }
      await completeJob(prisma, job.id, result)
      return true
    } catch (error) {
      await failJob(prisma, job.id, error)
      await refundIfFinal(job).catch((refundError) =>
        log("error", "usage refund failed", { jobId: job.id, message: String(refundError) }),
      )
      if (job.sourceVideoId && (job.type === "import_youtube" || job.type === "process_video")) {
        const message = error instanceof Error ? error.message : "Failed"
        await prisma.sourceVideo.update({
          where: { id: job.sourceVideoId },
          data: { status: "failed", error: message.slice(0, 500) },
        }).catch(() => undefined)
      }
      if (job.type === "analyze_style") {
        const { styleId } = JSON.parse(job.payloadJson || "{}") as { styleId?: string }
        const latest = await prisma.job.findUnique({ where: { id: job.id }, select: { status: true } })
        // While a retry is pending the style stays "analyzing".
        if (styleId && latest?.status === "failed") {
          await prisma.style.update({
            where: { id: styleId },
            data: { status: "failed", error: (error instanceof Error ? error.message : "Analysis failed").slice(0, 500) },
          }).catch(() => undefined)
        }
      }
      if (job.clipId && job.type === "render_clip") {
        await prisma.clip.update({
          where: { id: job.clipId },
          data: { status: "failed", error: error instanceof Error ? error.message.slice(0, 500) : "Render failed" },
        }).catch(() => undefined)
      }
    }
  } finally {
    ticking = false
  }
  return true
}

async function resetOnConnectionError(error: unknown) {
  const msg = error instanceof Error ? error.message : String(error)
  if (/connection pool|can't reach database|server has closed the connection|ECONNRESET|ETIMEDOUT|timed out/i.test(msg)) {
    await resetDatabase()
  }
}

export function startWorker() {
  if (process.env.CLEEPSY_DISABLE_WORKER === "1") return
  if (globalState.cleepsyWorker) return
  globalState.cleepsyWorker = true
  void (async () => {
    await prepareDatabase()
    const recovered = await recoverStaleJobs(prisma, new Date(), true)
    if (recovered.requeued || recovered.failed) log("info", "recovered jobs after startup", recovered)
    const beat = () => {
      if (beating || stopping) return
      beating = true
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Heartbeat timed out")), HEARTBEAT_TIMEOUT_MS)
      })
      void Promise.race([recordHeartbeat(prisma), timeout])
        .catch(async (error) => {
          log("warn", "heartbeat failed", { message: String(error) })
          await resetOnConnectionError(error)
        })
        .finally(() => {
          if (timer) clearTimeout(timer)
          beating = false
        })
    }
    beat()
    timers.push(setInterval(beat, 60_000))
    timers.push(
      setInterval(() => {
        void tick().catch(async (error) => {
          log("error", "worker tick failed", { message: String(error) })
          await resetOnConnectionError(error)
        })
      }, 1000),
    )
    const scheduled = cron.schedule(
      "* * * * *",
      () => {
        void scanSchedules(prisma).catch((error) => log("error", "schedule scan failed", { message: String(error) }))
        void runCleanup(prisma).catch(() => undefined)
      },
      { noOverlap: true },
    )
    tasks.push(scheduled)
    log("info", "cleepsy worker started")
  })().catch((error) => {
    globalState.cleepsyWorker = false
    log("error", "worker failed to start", { message: error instanceof Error ? error.message : String(error) })
  })
}

/**
 * Stops claiming new jobs and waits for the current one, up to graceMs. A job
 * cut off by the deadline is requeued by recoverStaleJobs on the next start.
 */
export async function stopWorker(graceMs = 25_000) {
  stopping = true
  for (const timer of timers.splice(0)) clearInterval(timer)
  for (const task of tasks.splice(0)) task.stop()
  const deadline = Date.now() + graceMs
  while (ticking && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 250))
  globalState.cleepsyWorker = false
  return { finished: !ticking }
}

/**
 * Runs until all due jobs are finished and no new job arrives within `idleGraceMs`,
 * used by ephemeral/on-demand workers (e.g. Vercel Sandbox) before scaling down.
 */
export async function drainWorker(opts?: { idleGraceMs?: number }) {
  if (process.env.CLEEPSY_DISABLE_WORKER === "1") return { processed: 0 }
  const idleGraceMs = opts?.idleGraceMs ?? 10_000
  await prepareDatabase()
  const recovered = await recoverStaleJobs(prisma, new Date(), true)
  if (recovered.requeued || recovered.failed) log("info", "recovered jobs after startup", recovered)

  const sendHeartbeat = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Heartbeat timed out")), HEARTBEAT_TIMEOUT_MS)
    })
    try {
      await Promise.race([recordHeartbeat(prisma), timeout])
    } catch (error) {
      log("warn", "heartbeat failed", { message: String(error) })
      await resetOnConnectionError(error)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  await sendHeartbeat()
  const beatTimer = setInterval(() => {
    if (!stopping) void sendHeartbeat()
  }, 45_000)

  let processed = 0
  try {
    await scanSchedules(prisma).catch((error) => log("error", "schedule scan failed", { message: String(error) }))
    while (!stopping) {
      const didWork = await tick().catch(async (error) => {
        log("error", "worker tick failed", { message: String(error) })
        await resetOnConnectionError(error)
        return false
      })
      if (didWork) {
        processed += 1
        continue
      }
      await scanSchedules(prisma).catch((error) => log("error", "schedule scan failed", { message: String(error) }))
      const active = await prisma.job
        .count({ where: { status: { in: ["pending", "running"] }, nextRunAt: { lte: new Date() } } })
        .catch(() => 0)
      if (active > 0) continue

      const deadline = Date.now() + idleGraceMs
      let foundMore = false
      while (!stopping && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 2_000))
        const pendingNow = await prisma.job
          .count({ where: { status: { in: ["pending", "running"] }, nextRunAt: { lte: new Date() } } })
          .catch(() => 0)
        if (pendingNow > 0) {
          foundMore = true
          break
        }
      }
      if (!foundMore) break
    }
    await runCleanup(prisma).catch(() => undefined)
    await sendHeartbeat()
  } finally {
    clearInterval(beatTimer)
  }
  return { processed }
}
