import { createHash } from "node:crypto"

import { QUOTA_COSTS } from "../constants"

export type Privacy = "private" | "unlisted" | "public"

export function normalizePrivacy(value: string): Privacy {
  if (value === "public" || value === "unlisted" || value === "private") return value
  return "private"
}

export function clipIdempotencyKey(clipId: string, fileSha256: string): string {
  return createHash("sha256").update(`${clipId}:${fileSha256}`).digest("hex")
}

export type ExistingUpload = {
  status: string
  youtubeVideoId: string
} | null

export type UploadDecision =
  | { action: "create" }
  | { action: "already_done"; youtubeVideoId: string }
  | { action: "verify_remote" }
  | { action: "resume" }

export function decideUpload(existing: ExistingUpload): UploadDecision {
  if (!existing) return { action: "create" }
  if (existing.youtubeVideoId) return { action: "already_done", youtubeVideoId: existing.youtubeVideoId }
  if (existing.status === "uploading" || existing.status === "failed") return { action: "verify_remote" }
  return { action: "resume" }
}

export function assertPublicAllowed(input: {
  privacy: string
  confirmPublic: boolean
  allowUnattendedPublic: boolean
  hasConfirmedFirstPublic: boolean
}): { ok: true; markFirstPublic: boolean } | { ok: false; error: string } {
  if (input.privacy !== "public") return { ok: true, markFirstPublic: false }
  if (input.confirmPublic) return { ok: true, markFirstPublic: true }
  if (input.allowUnattendedPublic && input.hasConfirmedFirstPublic) {
    return { ok: true, markFirstPublic: false }
  }
  if (!input.allowUnattendedPublic) {
    return {
      ok: false,
      error: "Public publishing is locked. Confirm this upload, or enable unattended public publishing in Settings.",
    }
  }
  return {
    ok: false,
    error: "The first public upload needs an explicit confirmation.",
  }
}

export function nextOccurrence(now: Date, hhmm: string): Date {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  const hours = match ? Math.min(23, Number(match[1])) : 18
  const minutes = match ? Math.min(59, Number(match[2])) : 0
  const next = new Date(now)
  next.setSeconds(0, 0)
  next.setHours(hours, minutes, 0, 0)
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1)
  return next
}

export function youtubePublishPlan(input: {
  privacy: Privacy
  scheduleAt: Date | null
  now: Date
}): {
  uploadPrivacy: Privacy
  publishAt: string | null
  waitUntil: Date | null
} {
  if (!input.scheduleAt || input.scheduleAt.getTime() <= input.now.getTime() + 15_000) {
    return { uploadPrivacy: input.privacy, publishAt: null, waitUntil: null }
  }
  if (input.privacy === "public") {
    return {
      uploadPrivacy: "private",
      publishAt: input.scheduleAt.toISOString(),
      waitUntil: null,
    }
  }
  return { uploadPrivacy: input.privacy, publishAt: null, waitUntil: input.scheduleAt }
}

export function quotaDay(now: Date): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function applyQuota(
  state: { day: string; used: number; limit: number },
  today: string,
  cost: number,
): { ok: true; day: string; used: number } | { ok: false; reason: string; remaining: number } {
  const used = state.day === today ? state.used : 0
  const remaining = state.limit - used
  if (cost > remaining) {
    return {
      ok: false,
      reason: `YouTube quota would be exceeded. This call costs ${cost} units and ${Math.max(0, remaining)} remain today. An upload costs ${QUOTA_COSTS.videosInsert}.`,
      remaining: Math.max(0, remaining),
    }
  }
  return { ok: true, day: today, used: used + cost }
}

export function withMarker(description: string, marker: string): string {
  if (description.includes(marker)) return description.slice(0, 5000)
  const base = description.trim()
  const suffix = `\n\n—\n${marker}`
  return `${base}${suffix}`.slice(0, 5000)
}

export { extractYoutubeVideoId, formatStudioDescription, youtubeStudioUploadUrl, youtubeTags } from "./studio"
