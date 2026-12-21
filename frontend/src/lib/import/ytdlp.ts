import { PERMISSION_TEXT } from "../constants"
import { PermanentError } from "../http"

const ALLOWED_HOSTS = new Set(["youtube.com", "m.youtube.com", "youtu.be", "music.youtube.com"])

export const DEFAULT_MAX_HEIGHT = 1080
export const HEIGHT_LADDER = [1080, 720, 480, 360] as const
const MERGE_HEADROOM = 2.2
const PROCESS_RESERVE_BYTES = 4 * 1024 ** 3

export type FormatProbe = {
  title: string
  liveStatus: string
  durationSec: number
  height: number
  filesizeBytes: number
}

export function assertPermission(confirmed: boolean) {
  if (confirmed !== true) {
    throw new PermanentError("Confirm that you own this video or have permission to reuse it.")
  }
}

export function permissionRecord(confirmed: boolean, now = new Date()) {
  assertPermission(confirmed)
  return { permissionConfirmed: true, permissionText: PERMISSION_TEXT, permissionConfirmedAt: now }
}

export function parseYoutubeUrl(input: string): string {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new PermanentError("That is not a valid URL.")
  }
  const host = url.hostname.replace(/^www\./, "")
  if (!ALLOWED_HOSTS.has(host)) throw new PermanentError("Only a YouTube video URL can be imported.")
  const single =
    host === "youtu.be"
      ? url.pathname.length > 1
      : Boolean(url.searchParams.get("v")) ||
        url.pathname.startsWith("/shorts/") ||
        url.pathname.startsWith("/live/")
  if (!single) throw new PermanentError("Paste a link to one video, not a channel or playlist.")
  return url.toString()
}

export function buildFormatSelector(maxHeight = DEFAULT_MAX_HEIGHT): string {
  const height = Math.max(144, Math.min(DEFAULT_MAX_HEIGHT, Math.round(maxHeight)))
  return `bv*[height<=${height}][ext=mp4]+ba[ext=m4a]/b[height<=${height}][ext=mp4]/bv*[height<=${height}]+ba/b`
}

export function impersonateArgs(): string[] {
  return ["--impersonate", "chrome"]
}

export function stripImpersonate(args: string[]): string[] {
  const next: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--impersonate") {
      i += 1
      continue
    }
    next.push(args[i])
  }
  return next
}

export function isImpersonateUnavailable(text: string): boolean {
  return /impersonate target/i.test(text)
}

export function isBotCheckError(text: string): boolean {
  return /sign in to confirm you/i.test(text) || /confirm you’re not a bot/i.test(text) || /confirm you're not a bot/i.test(text)
}

export function buildYtDlpArgs(url: string, outputPath: string, maxHeight = DEFAULT_MAX_HEIGHT): string[] {
  return [
    ...impersonateArgs(),
    "--no-playlist",
    "--no-progress",
    "--no-write-comments",
    "--restrict-filenames",
    "-f",
    buildFormatSelector(maxHeight),
    "--merge-output-format",
    "mp4",
    "-o",
    outputPath,
    url,
  ]
}

export function buildLiveStatusArgs(url: string): string[] {
  return [...impersonateArgs(), "--no-playlist", "--skip-download", "--print", "live_status", url]
}

/** Records a stream that is live right now, from the moment it starts. Stopped with SIGINT after the record window. */
export function buildLiveRecordArgs(url: string, outputPath: string): string[] {
  return [
    ...impersonateArgs(),
    "--no-playlist",
    "--no-part",
    "--no-progress",
    "-f",
    `bv*[height<=${DEFAULT_MAX_HEIGHT}]+ba/b`,
    "--merge-output-format",
    "mp4",
    "-o",
    outputPath,
    url,
  ]
}

export function buildYtDlpProbeArgs(url: string, maxHeight = DEFAULT_MAX_HEIGHT): string[] {
  return [
    ...impersonateArgs(),
    "--no-playlist",
    "--skip-download",
    "-f",
    buildFormatSelector(maxHeight),
    "--print",
    "%(title)s\t%(live_status)s\t%(duration)s\t%(height)s\t%(filesize,filesize_approx)s",
    url,
  ]
}

export function parseProbeOutput(stdout: string): FormatProbe | null {
  const line = stdout
    .trim()
    .split("\n")
    .map((row) => row.trim())
    .filter(Boolean)
    .at(-1)
  if (!line) return null
  const parts = line.split("\t")
  if (parts.length < 5) return null
  const [title, liveStatus, duration, height, filesize] = parts
  const durationSec = Number(duration)
  const filesizeBytes = Number(filesize)
  return {
    title: title || "YouTube import",
    liveStatus: liveStatus || "",
    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0,
    height: Number(height) || 0,
    filesizeBytes: Number.isFinite(filesizeBytes) && filesizeBytes > 0 ? filesizeBytes : 0,
  }
}

export function bytesNeededForDownload(filesizeBytes: number): number {
  return Math.ceil(filesizeBytes * MERGE_HEADROOM) + PROCESS_RESERVE_BYTES
}

export function formatBytesGb(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1)
}

export function heightFitsDisk(filesizeBytes: number, freeBytes: number): boolean {
  if (filesizeBytes <= 0) return freeBytes >= PROCESS_RESERVE_BYTES * 2
  return bytesNeededForDownload(filesizeBytes) <= freeBytes
}

export function diskTooSmallMessage(input: {
  durationSec: number
  neededBytes: number
  freeBytes: number
  height?: number
}): string {
  const hours = input.durationSec > 0 ? `${(input.durationSec / 3600).toFixed(1)} hours` : "this long"
  const height = input.height ? ` at ${input.height}p` : ""
  return `This video is about ${hours} and needs about ${formatBytesGb(input.neededBytes)} GB free${height}. This Mac only has ${formatBytesGb(input.freeBytes)} GB free. Free some space, or import a shorter file.`
}

export function liveRecordMinutes(): number {
  const value = Number(process.env.LIVE_RECORD_MINUTES || "20")
  return Number.isFinite(value) && value >= 1 && value <= 180 ? value : 20
}

export function downloadFailureMessage(detail = ""): string {
  if (isBotCheckError(detail)) {
    return "YouTube blocked this automated download (bot check). Cleepsy will not use cookies or bypass access controls. Try again in a few minutes, or upload a file you already have permission to use."
  }
  return "Download failed. If this video is private, age-restricted, region-locked, or protected, Cleepsy will not bypass that. Upload a file you already have permission to use."
}

const BLOCKED_FLAGS = ["--cookies-from-browser", "--cookies", "--allow-unplayable-formats", "--embed-subs"]

export function assertSafeYtDlpArgs(args: string[]) {
  for (const flag of BLOCKED_FLAGS) {
    if (args.includes(flag)) throw new Error(`Refusing yt-dlp flag ${flag}.`)
  }
}
