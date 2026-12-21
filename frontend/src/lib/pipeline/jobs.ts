import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { mkdir, rename, rm, stat } from "node:fs/promises"
import path from "node:path"

import type { Job, PrismaClient } from "@prisma/client"

import { clipMarker } from "../constants"
import { buildAudioExtractArgs, resolveEncoder, type CropMode } from "../ffmpeg/commands"
import { runChecked, runCommand } from "../ffmpeg/exec"
import { probeFile } from "../ffmpeg/probe"
import { renderShort } from "../ffmpeg/render"
import { parseProfile, type Layout } from "../styles/profile"
import { loadRenderStyle } from "../styles/store"

const LAYOUT_TO_CROP: Record<Layout, CropMode> = { fill: "center", blur: "blur", smart: "smart" }
import { detectScenes, measureRmsDb } from "../ffmpeg/signals"
import { detectHighlights } from "../highlights/detect"
import type { Segment } from "../highlights/types"
import { PermanentError } from "../http"
import {
  assertSafeYtDlpArgs,
  buildLiveRecordArgs,
  buildLiveStatusArgs,
  buildYtDlpArgs,
  buildYtDlpProbeArgs,
  bytesNeededForDownload,
  diskTooSmallMessage,
  downloadFailureMessage,
  formatBytesGb,
  HEIGHT_LADDER,
  heightFitsDisk,
  isBotCheckError,
  isImpersonateUnavailable,
  liveRecordMinutes,
  parseProbeOutput,
  stripImpersonate,
} from "../import/ytdlp"
import { log } from "../log"
import { resolveRankingModel } from "../ai/provider"
import { enqueueJob, updateJobProgress } from "../queue/store"
import { assertSourceFits, autoRenderCount, chargeSourceMinutes, reserveReel } from "../billing/plan"
import { cachePath, clipKey, retentionHours, sourceKey, type BlobStore } from "../storage/blob"
import { storageContext } from "../storage/context"
import { uploadFileToUserDrive } from "../storage/drive"
import { cleanTemp, diskStatus } from "../storage/disk"
import { getSettings } from "../settings/store"
import { resolveWhisperBinary, resolveWhisperModel, transcribeWav } from "../whisper/whisper"
import { hasUserDrive } from "../youtube/google"
import {
  assertPublicAllowed,
  clipIdempotencyKey,
  nextOccurrence,
  normalizePrivacy,
  quotaDay,
  youtubePublishPlan,
} from "../youtube/policy"
import { performUpload, type YoutubeClient } from "../youtube/service"

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256")
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath)
    stream.on("data", (chunk) => hash.update(chunk))
    stream.on("error", reject)
    stream.on("end", () => resolve())
  })
  return hash.digest("hex")
}

/** Where a worker writes a new file for key: straight into place locally, or scratch space before uploading. */
async function scratchFor(store: BlobStore, key: string, tmpDir: string) {
  const target = store.localPath(key) ?? path.join(tmpDir, path.basename(key))
  await mkdir(path.dirname(target), { recursive: true })
  return target
}

/** Stores a finished file and, with remote storage, keeps it in the worker cache for the next step. */
async function commitFile(store: BlobStore, key: string, filePath: string, cacheDir: string) {
  await store.putFile(key, filePath)
  if (store.kind !== "local") {
    await mkdir(cacheDir, { recursive: true })
    await rename(filePath, cachePath(key, cacheDir)).catch(() => rm(filePath, { force: true }))
  }
}

async function runYtDlp(
  args: string[],
  options?: { timeoutMs?: number; stopAfterMs?: number },
) {
  assertSafeYtDlpArgs(args)
  let result = await runCommand("yt-dlp", args, options)
  const combined = `${result.stdout}\n${result.stderr}`
  if (result.code !== 0 && isImpersonateUnavailable(combined)) {
    const fallback = stripImpersonate(args)
    assertSafeYtDlpArgs(fallback)
    result = await runCommand("yt-dlp", fallback, options)
  }
  return result
}

export async function runImport(db: PrismaClient, job: Job) {
  const video = await db.sourceVideo.findUnique({ where: { id: job.sourceVideoId || "" } })
  if (!video) throw new PermanentError("Source video is gone.")
  if (!video.permissionConfirmed) throw new PermanentError("Permission was not confirmed.")
  const settings = await getSettings(db, video.userId)
  const { local: storage, store } = await storageContext(db, video.userId)
  const disk = diskStatus(storage.root, settings.diskWarnThresholdGb)
  if (disk.blocked) throw new PermanentError("Not enough free disk space to download a video.")
  const key = sourceKey(video.userId, video.id)
  const output = await scratchFor(store, key, storage.tmp)
  let liveStatus = ""
  try {
    const status = await runYtDlp(buildLiveStatusArgs(video.sourceUrl), { timeoutMs: 90_000 })
    if (status.code === 0) liveStatus = status.stdout.trim().split("\n").pop() || ""
  } catch {
    liveStatus = ""
  }
  if (liveStatus === "is_upcoming") throw new PermanentError("This stream has not started yet. Try again once it is live or finished.")
  if (liveStatus === "is_live") {
    const minutes = liveRecordMinutes()
    await assertSourceFits(db, video.userId, minutes * 60)
    await updateJobProgress(db, job.id, 10, `Stream is live: recording the next ${minutes} minutes`)
    await rm(output, { force: true })
    const result = await runYtDlp(buildLiveRecordArgs(video.sourceUrl, output), {
      stopAfterMs: minutes * 60_000,
      timeoutMs: minutes * 60_000 + 5 * 60_000,
    })
    const size = await stat(output).then((info) => info.size).catch(() => 0)
    if (size < 100_000) {
      log("warn", "live recording failed", { code: result.code, tail: result.stderr.slice(-500) })
      const detail = `${result.stdout}\n${result.stderr}`
      throw new PermanentError(
        isBotCheckError(detail)
          ? downloadFailureMessage(detail)
          : "Could not record this live stream. Try again after the stream ends.",
      )
    }
  } else {
    await updateJobProgress(db, job.id, 8, "Checking video size")
    let selectedHeight = 0
    let lastDetail = ""
    let tooSmallMessage = ""
    for (const height of HEIGHT_LADDER) {
      const result = await runYtDlp(buildYtDlpProbeArgs(video.sourceUrl, height), { timeoutMs: 90_000 })
      const detail = `${result.stdout}\n${result.stderr}`
      if (result.code !== 0) {
        lastDetail = detail
        if (isBotCheckError(detail)) break
        continue
      }
      const probe = parseProbeOutput(result.stdout)
      if (!probe) {
        lastDetail = detail
        continue
      }
      if (probe.liveStatus === "is_upcoming") {
        throw new PermanentError("This stream has not started yet. Try again once it is live or finished.")
      }
      if (probe.title && probe.title !== "NA") {
        await db.sourceVideo.update({ where: { id: video.id }, data: { title: probe.title.slice(0, 200) } })
      }
      // Refuse before downloading if the plan can't cover this video's length.
      if (probe.durationSec > 0) await assertSourceFits(db, video.userId, probe.durationSec)
      if (!heightFitsDisk(probe.filesizeBytes, disk.freeBytes)) {
        tooSmallMessage = diskTooSmallMessage({
          durationSec: probe.durationSec,
          neededBytes: bytesNeededForDownload(probe.filesizeBytes),
          freeBytes: disk.freeBytes,
          height: probe.height || height,
        })
        lastDetail = tooSmallMessage
        continue
      }
      selectedHeight = height
      const actualHeight = probe.height || height
      const sizeHint = probe.filesizeBytes > 0 ? ` (~${formatBytesGb(probe.filesizeBytes)} GB)` : ""
      await updateJobProgress(db, job.id, 10, `Downloading ${actualHeight}p${sizeHint} with yt-dlp`)
      break
    }
    if (!selectedHeight) {
      throw new PermanentError(tooSmallMessage || downloadFailureMessage(lastDetail))
    }
    try {
      const result = await runYtDlp(buildYtDlpArgs(video.sourceUrl, output, selectedHeight), {
        timeoutMs: 6 * 60 * 60 * 1000,
      })
      if (result.code !== 0) {
        const detail = `${result.stdout}\n${result.stderr}`
        log("warn", "yt-dlp failed", { message: detail.slice(-500) })
        throw new PermanentError(downloadFailureMessage(detail))
      }
    } catch (error) {
      if (error instanceof PermanentError) throw error
      const message = error instanceof Error ? error.message : String(error)
      log("warn", "yt-dlp failed", { message })
      throw new PermanentError(downloadFailureMessage(message))
    }
  }
  let savedKey = key
  if (await hasUserDrive(db, video.userId)) {
    try {
      await updateJobProgress(db, job.id, 95, "Saving heavy video to your Google Drive")
      const filename = `${(video.title || "source").replace(/[^\w.-]+/g, "_").slice(0, 60)}-${video.id}.mp4`
      savedKey = await uploadFileToUserDrive(db, video.userId, output, filename)
      await mkdir(storage.cache, { recursive: true })
      await rename(output, cachePath(savedKey, storage.cache)).catch(() => rm(output, { force: true }))
    } catch (error) {
      log("warn", "user google drive upload failed, falling back to default storage", {
        videoId: video.id,
        message: error instanceof Error ? error.message : String(error),
      })
      savedKey = key
    }
  }
  if (savedKey === key) {
    await pruneCompletedBlobSources(db).catch(() => 0)
    await updateJobProgress(db, job.id, 95, "Saving the source video")
    try {
      await commitFile(store, key, output, storage.cache)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/quota exceeded|store has been suspended/i.test(message)) {
        throw new PermanentError(
          "Default server storage is full/suspended. Enable Google Drive API on your Google Cloud project or configure R2 in Settings.",
        )
      }
      throw error
    }
  }
  await db.sourceVideo.update({ where: { id: video.id }, data: { sourceKey: savedKey, status: "imported", error: "" } })
  await enqueueJob(db, { type: "process_video", sourceVideoId: video.id, unique: true })
  return { sourceKey: savedKey }
}

export async function runProcess(db: PrismaClient, job: Job) {
  const video = await db.sourceVideo.findUnique({ where: { id: job.sourceVideoId || "" } })
  if (!video) throw new PermanentError("Source video is gone.")
  const settings = await getSettings(db, video.userId)
  const { local: storage, store } = await storageContext(db, video.userId)
  const disk = diskStatus(storage.root, settings.diskWarnThresholdGb)
  if (disk.blocked) throw new PermanentError("Not enough free disk space to process this video.")
  await db.sourceVideo.update({ where: { id: video.id }, data: { status: "processing", error: "" } })
  const payload = JSON.parse(job.payloadJson || "{}") as { rerankOnly?: boolean }
  if (payload.rerankOnly) {
    const transcript = await db.transcript.findUnique({ where: { sourceVideoId: video.id } })
    if (!transcript) throw new PermanentError("There is no transcript to rank again.")
    const segments = JSON.parse(transcript.segmentsJson) as Segment[]
    const result = await rankAndStore(db, video.id, segments, video.durationSec, job.id)
    await db.sourceVideo.update({ where: { id: video.id }, data: { status: "ready", error: "" } })
    return result
  }
  // A retry after a restart or crash reuses the transcript an earlier attempt of
  // this same job already saved, instead of transcribing for minutes again.
  if (job.attempts > 1) {
    const saved = await db.transcript.findUnique({ where: { sourceVideoId: video.id } })
    if (saved && saved.createdAt >= job.createdAt) {
      await updateJobProgress(db, job.id, 60, "Resuming from the saved transcript")
      const segments = JSON.parse(saved.segmentsJson) as Segment[]
      const result = await rankAndStore(db, video.id, segments, video.durationSec, job.id)
      await db.sourceVideo.update({ where: { id: video.id }, data: { status: "ready", error: "" } })
      return result
    }
  }
  if (!video.sourceKey) throw new PermanentError("The source file is missing.")
  await updateJobProgress(db, job.id, 6, "Fetching the source video")
  const sourcePath = await store.fetchToFile(video.sourceKey, storage.cache)
  await updateJobProgress(db, job.id, 8, "Reading video details")
  const info = await probeFile(sourcePath)
  await db.sourceVideo.update({
    where: { id: video.id },
    data: { durationSec: info.durationSec, width: info.width, height: info.height },
  })
  // Charged once per video (retries reuse the row); refunded if processing fails for good.
  await chargeSourceMinutes(db, video.userId, video.id, info.durationSec)
  await updateJobProgress(db, job.id, 18, "Extracting 16 kHz mono audio")
  const wav = path.join(storage.tmp, `${video.id}.wav`)
  const jsonBase = path.join(storage.tmp, `${video.id}-whisper`)
  const extractTimeoutMs = Math.min(
    12 * 60 * 60 * 1000,
    Math.max(6 * 60 * 60 * 1000, Math.ceil(info.durationSec * 1000) + 30 * 60 * 1000),
  )
  await runChecked("ffmpeg", buildAudioExtractArgs(sourcePath, wav), extractTimeoutMs)
  await updateJobProgress(db, job.id, 35, "Transcribing with whisper.cpp")
  const binary = resolveWhisperBinary(settings.whisperBinaryPath)
  const model = resolveWhisperModel(settings.whisperModelPath)
  let segments: Segment[]
  try {
    const whisperTimeoutMs = Math.min(
      16 * 60 * 60 * 1000,
      Math.max(3 * 60 * 60 * 1000, Math.ceil(info.durationSec * 1500) + 30 * 60 * 1000),
    )
    segments = await transcribeWav({
      binary,
      model,
      wav,
      outputBase: jsonBase,
      threads: settings.whisperThreads,
      timeoutMs: whisperTimeoutMs,
    })
  } finally {
    await rm(wav, { force: true })
    await rm(`${jsonBase}.json`, { force: true })
  }
  if (segments.length === 0) throw new PermanentError("whisper.cpp found no speech in this video.")
  await db.transcript.upsert({
    where: { sourceVideoId: video.id },
    create: {
      sourceVideoId: video.id,
      segmentsJson: JSON.stringify(segments),
      text: segments.map((segment) => segment.text).join(" "),
      engine: "whisper.cpp",
    },
    update: {
      segmentsJson: JSON.stringify(segments),
      text: segments.map((segment) => segment.text).join(" "),
      engine: "whisper.cpp",
      // Marks it as this run's transcript, so a retry of this job can reuse it.
      createdAt: new Date(),
    },
  })
  const result = await rankAndStore(db, video.id, segments, info.durationSec, job.id)
  await db.sourceVideo.update({ where: { id: video.id }, data: { status: "ready", error: "" } })
  return result
}

export async function rankAndStore(
  db: PrismaClient,
  videoId: string,
  segments: Segment[],
  durationSec: number,
  jobId?: string,
) {
  const video = await db.sourceVideo.findUnique({ where: { id: videoId } })
  if (!video) throw new PermanentError("Source video is gone.")
  const settings = await getSettings(db, video.userId)
  if (jobId) await updateJobProgress(db, jobId, 62, "Ranking moments")
  // Loudness and scene cuts sharpen the ranking, but need the source file. After
  // retention removed it, a re-rank works from the transcript alone.
  let sourcePath = ""
  if (video.sourceKey) {
    const { local, store } = await storageContext(db, video.userId)
    sourcePath = await store.fetchToFile(video.sourceKey, local.cache).catch(() => "")
  }
  const model = await resolveRankingModel(settings)
  // A style sets clip length, what to look for, and how titles read.
  const style = video.styleId ? await db.style.findUnique({ where: { id: video.styleId } }) : null
  const profile = style ? parseProfile(style.profileJson) : null
  const detected = await detectHighlights({
    segments,
    durationSec,
    minDur: profile ? profile.clip.minSec : settings.minDurationSec,
    maxDur: profile ? profile.clip.maxSec : settings.maxDurationSec,
    count: settings.clipsPerVideo,
    focus: profile?.brief ? `${profile.brief} (style: ${style?.name})` : undefined,
    titleStyle: profile?.titleStyle || undefined,
    model,
    energy: sourcePath ? (start, end) => measureRmsDb(sourcePath, start, end) : undefined,
    scenes: sourcePath ? (start, end) => detectScenes(sourcePath, start, end) : undefined,
  })
  await db.clip.deleteMany({
    where: { sourceVideoId: videoId, status: { in: ["candidate", "ready", "failed"] } },
  })
  const created: Array<{ id: string; confidence: number }> = []
  for (const clip of detected.clips) {
    const row = await db.clip.create({
      data: {
        userId: video.userId,
        sourceVideoId: videoId,
        startSec: clip.start,
        endSec: clip.end,
        title: clip.title,
        description: settings.autoMetadata ? clip.description : "",
        hashtagsJson: JSON.stringify(settings.autoMetadata ? clip.hashtags : ["#Shorts"]),
        confidence: clip.confidence,
        scoreJson: JSON.stringify(clip.scores),
        reason: clip.reason,
        engine: clip.engine,
        status: "candidate",
      },
    })
    created.push({ id: row.id, confidence: row.confidence })
  }
  if (jobId) await updateJobProgress(db, jobId, 80, `Queued ${created.length} clips to render`)
  // Free plans render only as many reels as they have left (best first); the
  // rest stay as candidates to pick from after upgrading.
  const renderCount = await autoRenderCount(db, video.userId, created.length)
  const ranked = [...created].sort((a, b) => b.confidence - a.confidence)
  for (const clip of ranked.slice(0, renderCount)) {
    await enqueueJob(db, { type: "render_clip", clipId: clip.id, sourceVideoId: videoId, unique: true })
  }
  return { clips: created.map((clip) => clip.id), rendering: renderCount, notes: detected.notes }
}

export async function runRender(db: PrismaClient, job: Job) {
  const clip = await db.clip.findUnique({
    where: { id: job.clipId || "" },
    include: { sourceVideo: { include: { transcript: true } } },
  })
  if (!clip) throw new PermanentError("Clip is gone.")
  const settings = await getSettings(db, clip.userId)
  const { local: storage, store } = await storageContext(db, clip.userId)
  const disk = diskStatus(storage.root, settings.diskWarnThresholdGb)
  if (disk.blocked) throw new PermanentError("Not enough free disk space to render this clip.")
  if (!clip.sourceVideo.sourceKey) {
    throw new PermanentError("The source video was removed after processing. Import it again to cut this clip.")
  }
  await db.clip.update({ where: { id: clip.id }, data: { status: "rendering", error: "" } })
  await updateJobProgress(db, job.id, 20, "Rendering 1080x1920")
  const segments = clip.sourceVideo.transcript
    ? (JSON.parse(clip.sourceVideo.transcript.segmentsJson) as Segment[])
    : []
  await reserveReel(db, clip.userId, clip.id)
  const sourcePath = await store.fetchToFile(clip.sourceVideo.sourceKey, storage.cache)
  const key = clipKey(clip.userId, clip.id)
  const outputPath = await scratchFor(store, key, storage.tmp)
  const subtitlePath = path.join(storage.tmp, `${clip.id}.ass`)
  const style = await loadRenderStyle(db, clip.sourceVideo.styleId, store, storage, clip.id)
  const profile = style?.profile
  let rendered: Awaited<ReturnType<typeof renderShort>>
  try {
    rendered = await renderShort({
      sourcePath,
      outputPath,
      start: clip.startSec,
      end: clip.endSec,
      mode: profile ? LAYOUT_TO_CROP[profile.layout] : (settings.cropMode as CropMode),
      encoder: resolveEncoder(settings.videoEncoder as "auto" | "libx264" | "h264_videotoolbox"),
      crf: settings.ffmpegCrf,
      preset: settings.ffmpegPreset,
      segments,
      subtitles: profile ? profile.captions.enabled : settings.subtitlesEnabled,
      subtitlePath,
      captionOptions: profile
        ? { captions: profile.captions, fontFamily: style?.fontFamily, hook: { text: clip.title, style: profile.hook } }
        : undefined,
      overlayPath: style?.overlayPath,
      logo: style?.logoPath && profile ? { path: style.logoPath, ...profile.logo } : undefined,
      fontsDir: style?.fontsDir,
      edit: profile?.edit,
    })
  } finally {
    await rm(subtitlePath, { force: true })
    await style?.cleanup()
  }
  await pruneCompletedBlobSources(db).catch(() => 0)
  await updateJobProgress(db, job.id, 90, "Saving the Short")
  let outputKey = key
  if (await hasUserDrive(db, clip.userId)) {
    try {
      const filename = `${(clip.title || "short").replace(/[^\w.-]+/g, "_").slice(0, 60)}-${clip.id}.mp4`
      outputKey = await uploadFileToUserDrive(db, clip.userId, rendered.outputPath, filename)
      await mkdir(storage.cache, { recursive: true })
      await rename(rendered.outputPath, cachePath(outputKey, storage.cache)).catch(() => rm(rendered.outputPath, { force: true }))
    } catch (error) {
      log("warn", "user google drive clip upload failed, falling back to default storage", {
        clipId: clip.id,
        message: error instanceof Error ? error.message : String(error),
      })
      outputKey = key
    }
  }
  if (outputKey === key) {
    try {
      await commitFile(store, key, rendered.outputPath, storage.cache)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/quota exceeded|store has been suspended/i.test(message)) {
        throw new PermanentError(
          "Vercel Blob storage limit reached or suspended. Connect Google Drive (and ensure Drive API is enabled in Google Cloud Console) or configure R2 in Settings.",
        )
      }
      throw error
    }
  }
  const status = settings.manualReview ? "ready" : "approved"
  await db.clip.update({
    where: { id: clip.id },
    data: { outputKey, renderedAt: new Date(), status, error: "" },
  })
  if (!settings.manualReview && settings.publishFrequency === "after_approval") {
    await scheduleApprovedClip(db, clip.id)
  }
  if (outputKey.startsWith("gdrive:") || settings.deleteSourcesAfterSuccess || store.kind === "blob") {
    await maybeDeleteSource(db, clip.sourceVideoId)
  }
  return { outputKey: key, durationSec: rendered.durationSec }
}

export async function maybeDeleteSource(db: PrismaClient, videoId: string) {
  const pending = await db.clip.count({
    where: { sourceVideoId: videoId, status: { in: ["candidate", "rendering", "failed"] } },
  })
  if (pending > 0) return
  await deleteSource(db, videoId)
}

export async function pruneCompletedBlobSources(db: PrismaClient) {
  const { store } = await storageContext(db)
  if (store.kind !== "blob") return 0
  const videos = await db.sourceVideo.findMany({
    where: {
      sourceKey: { not: "" },
      NOT: { sourceKey: { startsWith: "gdrive:" } },
      status: { in: ["ready", "failed"] },
      clips: { none: { status: { in: ["candidate", "rendering", "failed"] } } },
      jobs: { none: { status: { in: ["pending", "running"] } } },
    },
    select: { id: true },
    take: 100,
  })
  let removed = 0
  for (const video of videos) {
    if (await deleteSource(db, video.id).catch(() => false)) removed += 1
  }
  return removed
}

/** Removes a source file (and its worker copy) but keeps the transcript and clips. */
export async function deleteSource(db: PrismaClient, videoId: string) {
  const video = await db.sourceVideo.findUnique({ where: { id: videoId } })
  if (!video?.sourceKey) return false
  const { local, store } = await storageContext(db, video.userId)
  await store.delete(video.sourceKey)
  if (store.kind !== "local") await rm(cachePath(video.sourceKey, local.cache), { force: true })
  await db.sourceVideo.update({ where: { id: videoId }, data: { sourceKey: "", sourceDeletedAt: new Date() } })
  return true
}

export async function scheduleApprovedClip(db: PrismaClient, clipId: string) {
  const clip = await db.clip.findUnique({ where: { id: clipId }, select: { userId: true } })
  if (!clip) return null
  const settings = await getSettings(db, clip.userId)
  if (settings.publishFrequency === "manual") return null
  const runAt =
    settings.publishFrequency === "after_approval" ? nextOccurrence(new Date(), settings.scheduleTime) : new Date()
  return enqueueJob(db, {
    type: "upload_youtube",
    userId: clip.userId,
    clipId,
    runAt,
    unique: true,
    payload: { privacy: settings.defaultPrivacy, scheduleAt: runAt.toISOString(), confirmPublic: false },
  })
}

export async function runUpload(db: PrismaClient, job: Job, client: YoutubeClient) {
  const payload = JSON.parse(job.payloadJson || "{}") as {
    privacy?: string
    scheduleAt?: string | null
    confirmPublic?: boolean
  }
  const clip = await db.clip.findUnique({ where: { id: job.clipId || "" } })
  if (!clip?.outputKey) throw new PermanentError("Render the clip before uploading it.")
  const settings = await getSettings(db, clip.userId)
  const privacy = normalizePrivacy(payload.privacy || settings.defaultPrivacy)
  const gate = assertPublicAllowed({
    privacy,
    confirmPublic: Boolean(payload.confirmPublic),
    allowUnattendedPublic: settings.allowUnattendedPublic,
    hasConfirmedFirstPublic: settings.hasConfirmedFirstPublic,
  })
  if (!gate.ok) throw new PermanentError(gate.error)
  if (gate.markFirstPublic) {
    await db.userSetting.update({ where: { userId: clip.userId }, data: { hasConfirmedFirstPublic: true } })
  }
  const now = new Date()
  const scheduleAt = payload.scheduleAt ? new Date(payload.scheduleAt) : null
  const plan = youtubePublishPlan({ privacy, scheduleAt, now })
  if (plan.waitUntil && plan.waitUntil.getTime() > now.getTime() + 15_000) {
    return { deferred: true as const, runAt: plan.waitUntil }
  }
  await updateJobProgress(db, job.id, 30, "Fetching Short from storage")
  const { local, store } = await storageContext(db)
  const filePath = await store.fetchToFile(clip.outputKey, local.cache)
  await stat(filePath)
  const fileHash = await sha256File(filePath)
  const key = clipIdempotencyKey(clip.id, fileHash)
  const fresh = await getSettings(db, clip.userId)
  await updateJobProgress(db, job.id, 65, "Uploading to YouTube")
  const result = await performUpload(db, client, {
    userId: clip.userId,
    clipId: clip.id,
    idempotencyKey: key,
    filePath,
    title: clip.title,
    description: clip.description,
    hashtags: JSON.parse(clip.hashtagsJson || "[]") as string[],
    privacy: plan.uploadPrivacy,
    publishAt: plan.publishAt,
    scheduledAt: scheduleAt,
    marker: clipMarker(clip.id),
    categoryId: fresh.youtubeCategoryId || "20",
    quotaLimit: fresh.quotaLimit,
    quotaUsed: fresh.quotaUnitsUsed,
    quotaDay: fresh.quotaDay || quotaDay(now),
    now,
  })
  return result
}

export async function runCleanup(db: PrismaClient, now = new Date()) {
  const { local } = await storageContext(db)
  const removed = await cleanTemp(local.root, 30 * 60 * 1000)
  const cached = await cleanTemp(local.root, 6 * 60 * 60 * 1000, "cache")
  const blobSourcesRemoved = await pruneCompletedBlobSources(db).catch(() => 0)
  const retention = await applyRetention(db, now)
  return { removed, cached, blobSourcesRemoved, ...retention }
}

/**
 * Sources go once processing is done and SOURCE_RETENTION_HOURS have passed;
 * renders go RENDER_RETENTION_DAYS after rendering. Clip details stay.
 * Both default to off with local storage and to 24 h / 30 days with R2.
 */
export async function applyRetention(db: PrismaClient, now = new Date()) {
  const hours = retentionHours()
  let sourcesRemoved = 0
  let rendersRemoved = 0
  if (hours.sources > 0) {
    const cutoff = new Date(now.getTime() - hours.sources * 3600_000)
    const videos = await db.sourceVideo.findMany({
      where: {
        sourceKey: { not: "" },
        status: { in: ["ready", "failed"] },
        updatedAt: { lte: cutoff },
        clips: { none: { status: { in: ["candidate", "rendering"] } } },
        jobs: { none: { status: { in: ["pending", "running"] } } },
      },
      select: { id: true },
      take: 100,
    })
    for (const video of videos) if (await deleteSource(db, video.id)) sourcesRemoved += 1
  }
  if (hours.renders > 0) {
    const cutoff = new Date(now.getTime() - hours.renders * 3600_000)
    const clips = await db.clip.findMany({
      where: {
        outputKey: { not: "" },
        renderedAt: { lte: cutoff },
        jobs: { none: { status: { in: ["pending", "running"] } } },
      },
      select: { id: true, outputKey: true },
      take: 200,
    })
    if (clips.length) {
      const { local, store } = await storageContext(db)
      for (const clip of clips) {
        await store.delete(clip.outputKey)
        if (store.kind !== "local") await rm(cachePath(clip.outputKey, local.cache), { force: true })
        await db.clip.update({ where: { id: clip.id }, data: { outputKey: "" } })
        rendersRemoved += 1
      }
    }
  }
  return { sourcesRemoved, rendersRemoved }
}

/** Daily auto-publish, once per user per day at that user's schedule time. */
export async function scanSchedules(db: PrismaClient) {
  const due = await db.userSetting.findMany({ where: { publishFrequency: "daily" } })
  for (const prefs of due) {
    await scanUserSchedule(db, prefs.userId).catch((error) =>
      log("error", "schedule scan failed", { userId: prefs.userId, message: String(error) }),
    )
  }
}

async function scanUserSchedule(db: PrismaClient, userId: string) {
  const settings = await getSettings(db, userId)
  if (settings.publishFrequency !== "daily") return
  const now = new Date()
  const [hours, minutes] = settings.scheduleTime.split(":").map(Number)
  const slot = new Date(now)
  slot.setHours(hours || 0, minutes || 0, 0, 0)
  const today = quotaDay(now)
  if (now.getTime() < slot.getTime() || settings.lastAutoPublishDay === today) return
  const clips = await db.clip.findMany({ where: { userId, status: "approved" } })
  for (const clip of clips) {
    const existing = await db.upload.findFirst({
      where: { clipId: clip.id, OR: [{ youtubeVideoId: { not: "" } }, { status: { in: ["uploading", "uploaded", "scheduled"] } }] },
    })
    if (existing) continue
    await enqueueJob(db, {
      type: "upload_youtube",
      userId,
      clipId: clip.id,
      sourceVideoId: clip.sourceVideoId,
      unique: true,
      payload: { privacy: settings.defaultPrivacy, scheduleAt: null, confirmPublic: false },
    })
  }
  await db.userSetting.update({ where: { userId }, data: { lastAutoPublishDay: today } })
}
