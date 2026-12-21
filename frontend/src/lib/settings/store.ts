import type { AppSetting, PrismaClient, UserSetting } from "@prisma/client"

import { encryptString } from "../crypto/secret"
import { HttpError, PermanentError } from "../http"

const PRESETS = ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow"]

/** Keys only an admin may change: they affect the whole server. */
export const SERVER_KEYS = new Set([
  "ollamaModel",
  "ollamaBaseUrl",
  "whisperModelPath",
  "whisperBinaryPath",
  "whisperThreads",
  "ffmpegCrf",
  "ffmpegPreset",
  "videoEncoder",
  "maxFfmpegConcurrency",
  "storageDir",
  "deleteSourcesAfterSuccess",
  "diskWarnThresholdGb",
  "googleClientId",
  "googleClientSecret",
  "clearGoogleClientSecret",
  "quotaLimit",
])

type UserPrefs = Omit<UserSetting, "userId" | "updatedAt">
export type Settings = AppSetting &
  UserPrefs & { userId: string | null; youtubeChannelId: string; youtubeChannelTitle: string }

export async function getServerSettings(db: PrismaClient): Promise<AppSetting> {
  const existing = await db.appSetting.findUnique({ where: { id: "default" } })
  if (existing) return existing
  // Several requests can hit a fresh database at once; upsert avoids the
  // "Unique constraint failed on the fields: (id)" race on first load.
  try {
    return await db.appSetting.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} })
  } catch (error) {
    if ((error as { code?: string })?.code !== "P2002") throw error
    return db.appSetting.findUniqueOrThrow({ where: { id: "default" } })
  }
}

export async function getUserSettings(db: PrismaClient, userId: string): Promise<UserSetting> {
  const existing = await db.userSetting.findUnique({ where: { userId } })
  if (existing) return existing
  try {
    return await db.userSetting.upsert({ where: { userId }, create: { userId }, update: {} })
  } catch (error) {
    if ((error as { code?: string })?.code !== "P2002") throw error
    return db.userSetting.findUniqueOrThrow({ where: { userId } })
  }
}

/**
 * Server config merged with one user's preferences and YouTube channel.
 * Without a user (server jobs) the preferences are the schema defaults.
 */
export async function getSettings(db: PrismaClient, userId: string | null = null): Promise<Settings> {
  const server = await getServerSettings(db)
  if (!userId) {
    const defaults = { userId: "" } as UserSetting
    return { ...server, ...prefsOf({ ...DEFAULT_PREFS, ...defaults }), userId: null, youtubeChannelId: "", youtubeChannelTitle: "" }
  }
  const [prefs, youtube] = await Promise.all([
    getUserSettings(db, userId),
    db.platformConnection.findUnique({ where: { userId_platform: { userId, platform: "youtube" } } }),
  ])
  return {
    ...server,
    ...prefsOf(prefs),
    userId,
    youtubeChannelId: youtube?.accountId || "",
    youtubeChannelTitle: youtube?.accountName || "",
  }
}

function prefsOf(row: UserSetting): UserPrefs {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { userId, updatedAt, ...prefs } = row
  return prefs
}

const DEFAULT_PREFS: Omit<UserSetting, "userId"> = {
  clipsPerVideo: 5,
  minDurationSec: 20,
  maxDurationSec: 45,
  cropMode: "blur",
  subtitlesEnabled: true,
  autoMetadata: true,
  publishFrequency: "manual",
  scheduleTime: "18:00",
  defaultPrivacy: "private",
  manualReview: true,
  allowUnattendedPublic: false,
  unattendedPublicConfirmedAt: null,
  hasConfirmedFirstPublic: false,
  youtubeCategoryId: "20",
  lastAutoPublishDay: "",
  updatedAt: new Date(0),
}

function loopbackUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new PermanentError("Ollama URL must be a localhost address.")
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new PermanentError("Ollama URL must be http or https.")
  }
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
    throw new PermanentError("Ollama must stay on localhost.")
  }
  return url.toString().replace(/\/$/, "")
}

function hhmm(value: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) throw new PermanentError("Schedule time must look like 18:00.")
  const h = Math.min(23, Number(match[1]))
  const m = Math.min(59, Number(match[2]))
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
}

export function publicSettings(row: Settings) {
  return {
    ollamaModel: row.ollamaModel,
    ollamaBaseUrl: row.ollamaBaseUrl,
    whisperModelPath: row.whisperModelPath,
    whisperBinaryPath: row.whisperBinaryPath,
    whisperThreads: row.whisperThreads,
    ffmpegCrf: row.ffmpegCrf,
    ffmpegPreset: row.ffmpegPreset,
    videoEncoder: row.videoEncoder,
    cropMode: row.cropMode,
    maxFfmpegConcurrency: row.maxFfmpegConcurrency,
    storageDir: row.storageDir,
    deleteSourcesAfterSuccess: row.deleteSourcesAfterSuccess,
    diskWarnThresholdGb: row.diskWarnThresholdGb,
    clipsPerVideo: row.clipsPerVideo,
    minDurationSec: row.minDurationSec,
    maxDurationSec: row.maxDurationSec,
    subtitlesEnabled: row.subtitlesEnabled,
    autoMetadata: row.autoMetadata,
    publishFrequency: row.publishFrequency,
    scheduleTime: row.scheduleTime,
    defaultPrivacy: row.defaultPrivacy,
    manualReview: row.manualReview,
    allowUnattendedPublic: row.allowUnattendedPublic,
    unattendedPublicConfirmedAt: row.unattendedPublicConfirmedAt,
    hasConfirmedFirstPublic: row.hasConfirmedFirstPublic,
    googleClientId: row.googleClientId,
    googleClientSecretSet: Boolean(row.googleClientSecretEnc || process.env.GOOGLE_CLIENT_SECRET),
    youtubeChannelId: row.youtubeChannelId,
    youtubeChannelTitle: row.youtubeChannelTitle,
    youtubeCategoryId: row.youtubeCategoryId,
    quotaUnitsUsed: row.quotaUnitsUsed,
    quotaDay: row.quotaDay,
    quotaLimit: row.quotaLimit,
    envClientIdSet: Boolean(process.env.GOOGLE_CLIENT_ID),
  }
}

export async function updateSettings(
  db: PrismaClient,
  user: { id: string; role: string },
  patch: Record<string, unknown>,
) {
  const current = await getSettings(db, user.id)
  const isAdmin = user.role === "admin"
  for (const key of Object.keys(patch)) {
    if (!SERVER_KEYS.has(key)) continue
    const unchanged =
      key === "googleClientSecret" ? !String(patch[key] ?? "").trim() : key === "clearGoogleClientSecret" ? patch[key] !== true : patch[key] === (current as Record<string, unknown>)[key]
    if (unchanged) delete patch[key]
    else if (!isAdmin) throw new HttpError(403, "Only an admin can change server settings.")
  }
  const data: Record<string, unknown> = {}
  const num = (key: string, min: number, max: number) => {
    if (patch[key] === undefined) return
    const value = Number(patch[key])
    if (!Number.isFinite(value)) throw new PermanentError(`${key} must be a number.`)
    data[key] = Math.min(max, Math.max(min, Math.round(value)))
  }
  const bool = (key: string) => {
    if (patch[key] === undefined) return
    data[key] = Boolean(patch[key])
  }
  const text = (key: string, maxLen: number) => {
    if (patch[key] === undefined) return
    data[key] = String(patch[key] ?? "").trim().slice(0, maxLen)
  }

  text("ollamaModel", 80)
  if (patch.ollamaBaseUrl !== undefined) data.ollamaBaseUrl = loopbackUrl(String(patch.ollamaBaseUrl))
  text("whisperModelPath", 400)
  text("whisperBinaryPath", 400)
  num("whisperThreads", 1, 8)
  num("ffmpegCrf", 18, 32)
  if (patch.ffmpegPreset !== undefined) {
    const preset = String(patch.ffmpegPreset)
    if (!PRESETS.includes(preset)) throw new PermanentError("Unknown FFmpeg preset.")
    data.ffmpegPreset = preset
  }
  if (patch.videoEncoder !== undefined) {
    const encoder = String(patch.videoEncoder)
    if (!["auto", "libx264", "h264_videotoolbox"].includes(encoder)) {
      throw new PermanentError("Encoder must be auto, libx264, or h264_videotoolbox.")
    }
    data.videoEncoder = encoder
  }
  if (patch.cropMode !== undefined) {
    const mode = String(patch.cropMode)
    if (!["center", "blur", "smart"].includes(mode)) throw new PermanentError("Unknown crop mode.")
    data.cropMode = mode
  }
  num("maxFfmpegConcurrency", 1, 1)
  if (patch.storageDir !== undefined) {
    const dir = String(patch.storageDir).trim()
    if (dir === "/" || dir === "") data.storageDir = ""
    else data.storageDir = dir.slice(0, 400)
  }
  bool("deleteSourcesAfterSuccess")
  num("diskWarnThresholdGb", 1, 200)
  num("clipsPerVideo", 3, 10)
  num("minDurationSec", 5, 60)
  num("maxDurationSec", 6, 90)
  bool("subtitlesEnabled")
  bool("autoMetadata")
  if (patch.publishFrequency !== undefined) {
    const frequency = String(patch.publishFrequency)
    if (!["manual", "daily", "after_approval"].includes(frequency)) {
      throw new PermanentError("Unknown publishing frequency.")
    }
    data.publishFrequency = frequency
  }
  if (patch.scheduleTime !== undefined) data.scheduleTime = hhmm(String(patch.scheduleTime))
  if (patch.defaultPrivacy !== undefined) {
    const privacy = String(patch.defaultPrivacy)
    if (!["private", "unlisted", "public"].includes(privacy)) throw new PermanentError("Unknown privacy.")
    data.defaultPrivacy = privacy
  }
  bool("manualReview")
  if (patch.allowUnattendedPublic !== undefined) {
    const enabled = Boolean(patch.allowUnattendedPublic)
    if (enabled && !patch.confirmUnattendedPublic && !current.allowUnattendedPublic) {
      throw new PermanentError("Confirm unattended public publishing before turning it on.")
    }
    data.allowUnattendedPublic = enabled
    if (enabled && !current.unattendedPublicConfirmedAt) data.unattendedPublicConfirmedAt = new Date()
    if (!enabled) data.unattendedPublicConfirmedAt = null
  }
  text("googleClientId", 200)
  text("youtubeCategoryId", 8)
  if (typeof patch.googleClientSecret === "string" && patch.googleClientSecret.trim()) {
    const key = process.env.TOKEN_ENCRYPTION_KEY || ""
    if (key.length < 16) throw new PermanentError("Set TOKEN_ENCRYPTION_KEY before saving a client secret.")
    data.googleClientSecretEnc = encryptString(patch.googleClientSecret.trim(), key)
  }
  if (patch.clearGoogleClientSecret === true) data.googleClientSecretEnc = ""

  const min = Number(data.minDurationSec ?? current.minDurationSec)
  const max = Number(data.maxDurationSec ?? current.maxDurationSec)
  if (min >= max) throw new PermanentError("Minimum duration must be shorter than the maximum.")

  num("quotaLimit", 0, 1_000_000)

  const serverData: Record<string, unknown> = {}
  const userData: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data)) {
    if (SERVER_KEYS.has(key) || key === "googleClientSecretEnc") serverData[key] = value
    else userData[key] = value
  }
  if (Object.keys(serverData).length) await db.appSetting.update({ where: { id: "default" }, data: serverData })
  if (Object.keys(userData).length) await db.userSetting.update({ where: { userId: user.id }, data: userData })
  return getSettings(db, user.id)
}
