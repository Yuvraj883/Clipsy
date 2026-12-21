export const PERMISSION_TEXT =
  "I own this video or have permission to reuse it. Cleepsy will not try to bypass DRM or access controls."

export const APP_PORT = Number(process.env.APP_PORT || 43123)

export const QUOTA_COSTS = {
  videosInsert: 1600,
  searchList: 100,
  channelsList: 1,
  videosList: 1,
} as const

export const DEFAULT_QUOTA_LIMIT = 10_000

export const HARD_MIN_FREE_BYTES = 2 * 1024 ** 3

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"
export const DRIVE_SCOPES = [DRIVE_SCOPE]

export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  DRIVE_SCOPE,
]

export const MARKER_PREFIX = "cleepsy:"

export function clipMarker(clipId: string): string {
  return `${MARKER_PREFIX}${clipId}`
}
