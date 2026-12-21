/**
 * A style profile is everything Cleepsy can copy from a creator's own Shorts:
 * which moments to pick, how long clips run, the framing, and the caption,
 * hook-title and branding look. It is stored as JSON on Style.profileJson and
 * is always passed through sanitizeProfile, so old or hand-edited JSON can't
 * break a render.
 */

export const LAYOUTS = ["fill", "blur", "smart"] as const
export const CAPTION_POSITIONS = ["top", "middle", "bottom"] as const
export const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const

export type Layout = (typeof LAYOUTS)[number]
export type CaptionPosition = (typeof CAPTION_POSITIONS)[number]
export type Corner = (typeof CORNERS)[number]

export type CaptionStyle = {
  enabled: boolean
  /** Font family. An uploaded font's family wins when fontAssetId is set. */
  font: string
  /** Size in pixels on the 1080×1920 frame. */
  sizePx: number
  bold: boolean
  color: string
  /** Colour of the word being spoken. Empty means no highlight. */
  highlightColor: string
  outlineColor: string
  outlineWidth: number
  /** Draw a solid box behind each caption instead of an outline. */
  box: boolean
  boxColor: string
  position: CaptionPosition
  uppercase: boolean
  wordsPerLine: number
}

export type HookStyle = {
  /** Shows the clip title at the top for the first seconds. */
  enabled: boolean
  seconds: number
  sizePx: number
  color: string
  boxColor: string
}

/** The editing pass on each clip. See lib/edit/plan.ts. */
export type EditStyle = {
  /** Shorten pauses longer than half a second. */
  tightenPauses: boolean
  /** Drop standalone "um" / "uh". */
  removeFillers: boolean
  /** Punch in on alternate sentences. */
  zoomCuts: boolean
  /** Punch-in size in percent, e.g. 112. */
  zoomPct: number
  /** Even loudness at the Reels/Shorts target (-14 LUFS). */
  normalizeAudio: boolean
}

export type LogoStyle = {
  position: Corner
  /** Logo width as a percentage of the frame width. */
  widthPct: number
  opacity: number
}

export type StyleProfile = {
  /** One line describing the look, shown in lists. */
  summary: string
  /** What moments to pick and the tone; fed to the ranking model. */
  brief: string
  /** How titles should read, e.g. "short, lower case, one emoji". */
  titleStyle: string
  clip: { minSec: number; maxSec: number }
  layout: Layout
  captions: CaptionStyle
  hook: HookStyle
  edit: EditStyle
  logo: LogoStyle
  logoAssetId: string | null
  overlayAssetId: string | null
  fontAssetId: string | null
}

/** Matches what Cleepsy rendered before styles existed. */
export const DEFAULT_PROFILE: StyleProfile = {
  summary: "",
  brief: "",
  titleStyle: "",
  clip: { minSec: 20, maxSec: 60 },
  layout: "fill",
  captions: {
    enabled: true,
    font: "Arial",
    sizePx: 68,
    bold: true,
    color: "#FFFFFF",
    highlightColor: "",
    outlineColor: "#000000",
    outlineWidth: 5,
    box: false,
    boxColor: "#000000",
    position: "bottom",
    uppercase: true,
    wordsPerLine: 4,
  },
  hook: { enabled: false, seconds: 3, sizePx: 64, color: "#000000", boxColor: "#FFFFFF" },
  edit: { tightenPauses: true, removeFillers: true, zoomCuts: false, zoomPct: 112, normalizeAudio: true },
  logo: { position: "top-right", widthPct: 18, opacity: 0.9 },
  logoAssetId: null,
  overlayAssetId: null,
  fontAssetId: null,
}

const HEX = /^#[0-9A-F]{6}$/

export function cleanColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback
  let hex = value.trim().toUpperCase()
  if (/^#[0-9A-F]{3}$/.test(hex)) hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
  return HEX.test(hex) ? hex : fallback
}

function optionalColor(value: unknown, fallback: string): string {
  if (value === "" || value === null) return ""
  return cleanColor(value, fallback)
}

function num(value: unknown, fallback: number, min: number, max: number, integer = false): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN
  if (!Number.isFinite(n)) return fallback
  const clamped = Math.min(max, Math.max(min, n))
  return integer ? Math.round(clamped) : Math.round(clamped * 100) / 100
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : ""
}

/** Font names end up inside an ASS style line, so keep them to safe characters. */
function fontName(value: unknown, fallback: string): string {
  const cleaned = text(value, 60).replace(/[^A-Za-z0-9 ._-]/g, "")
  return cleaned || fallback
}

function assetId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{6,40}$/.test(value) ? value : null
}

type Loose = Record<string, unknown>
const obj = (value: unknown): Loose => (value && typeof value === "object" && !Array.isArray(value) ? (value as Loose) : {})

export function sanitizeProfile(input: unknown, base: StyleProfile = DEFAULT_PROFILE): StyleProfile {
  const raw = obj(input)
  const clip = obj(raw.clip)
  const captions = obj(raw.captions)
  const hook = obj(raw.hook)
  const logo = obj(raw.logo)
  const edit = obj(raw.edit)
  const d = base
  const minSec = num(clip.minSec, d.clip.minSec, 5, 170, true)
  const maxSec = Math.max(minSec + 5, num(clip.maxSec, d.clip.maxSec, 10, 180, true))
  return {
    summary: "summary" in raw ? text(raw.summary, 160) : d.summary,
    brief: "brief" in raw ? text(raw.brief, 800) : d.brief,
    titleStyle: "titleStyle" in raw ? text(raw.titleStyle, 200) : d.titleStyle,
    clip: { minSec, maxSec: Math.min(180, maxSec) },
    layout: oneOf(raw.layout, LAYOUTS, d.layout),
    captions: {
      enabled: bool(captions.enabled, d.captions.enabled),
      font: fontName(captions.font, d.captions.font),
      sizePx: num(captions.sizePx, d.captions.sizePx, 28, 140, true),
      bold: bool(captions.bold, d.captions.bold),
      color: cleanColor(captions.color, d.captions.color),
      highlightColor: "highlightColor" in captions ? optionalColor(captions.highlightColor, d.captions.highlightColor) : d.captions.highlightColor,
      outlineColor: cleanColor(captions.outlineColor, d.captions.outlineColor),
      outlineWidth: num(captions.outlineWidth, d.captions.outlineWidth, 0, 14, true),
      box: bool(captions.box, d.captions.box),
      boxColor: cleanColor(captions.boxColor, d.captions.boxColor),
      position: oneOf(captions.position, CAPTION_POSITIONS, d.captions.position),
      uppercase: bool(captions.uppercase, d.captions.uppercase),
      wordsPerLine: num(captions.wordsPerLine, d.captions.wordsPerLine, 1, 8, true),
    },
    hook: {
      enabled: bool(hook.enabled, d.hook.enabled),
      seconds: num(hook.seconds, d.hook.seconds, 1, 10),
      sizePx: num(hook.sizePx, d.hook.sizePx, 32, 120, true),
      color: cleanColor(hook.color, d.hook.color),
      boxColor: cleanColor(hook.boxColor, d.hook.boxColor),
    },
    edit: {
      tightenPauses: bool(edit.tightenPauses, d.edit.tightenPauses),
      removeFillers: bool(edit.removeFillers, d.edit.removeFillers),
      zoomCuts: bool(edit.zoomCuts, d.edit.zoomCuts),
      zoomPct: num(edit.zoomPct, d.edit.zoomPct, 102, 135, true),
      normalizeAudio: bool(edit.normalizeAudio, d.edit.normalizeAudio),
    },
    logo: {
      position: oneOf(logo.position, CORNERS, d.logo.position),
      widthPct: num(logo.widthPct, d.logo.widthPct, 5, 60, true),
      opacity: num(logo.opacity, d.logo.opacity, 0.1, 1),
    },
    logoAssetId: "logoAssetId" in raw ? assetId(raw.logoAssetId) : d.logoAssetId,
    overlayAssetId: "overlayAssetId" in raw ? assetId(raw.overlayAssetId) : d.overlayAssetId,
    fontAssetId: "fontAssetId" in raw ? assetId(raw.fontAssetId) : d.fontAssetId,
  }
}

export function parseProfile(json: string | null | undefined): StyleProfile {
  try {
    return sanitizeProfile(JSON.parse(json || "{}"))
  } catch {
    return sanitizeProfile({})
  }
}

/** "#RRGGBB" → ASS "&HAABBGGRR" (alpha 00 is opaque). */
export function assColor(hex: string, alpha = 0): string {
  const clean = cleanColor(hex, "#FFFFFF")
  const a = Math.min(255, Math.max(0, Math.round(alpha))).toString(16).padStart(2, "0")
  return `&H${a}${clean.slice(5, 7)}${clean.slice(3, 5)}${clean.slice(1, 3)}`.toUpperCase()
}

/** Clip length range suggested by the sample Shorts' own lengths. */
export function clipRangeFromSamples(durations: number[]): { minSec: number; maxSec: number } | null {
  const usable = durations.filter((value) => Number.isFinite(value) && value >= 3).sort((a, b) => a - b)
  if (usable.length === 0) return null
  const shortest = usable[0]
  const longest = usable[usable.length - 1]
  const minSec = Math.max(5, Math.min(170, Math.floor(shortest * 0.8)))
  const maxSec = Math.min(180, Math.max(minSec + 5, Math.ceil(longest * 1.15)))
  return { minSec, maxSec }
}

/** Plain-language description of a cut rate, for notes and the AI brief. */
export function describePace(cutsPerMinute: number): string {
  if (cutsPerMinute >= 30) return "very fast cuts (about every 2 seconds or less)"
  if (cutsPerMinute >= 15) return "fast cuts (every 2–4 seconds)"
  if (cutsPerMinute >= 6) return "steady cuts (every 4–10 seconds)"
  return "long takes with few cuts"
}
