import type { Segment, WordTiming } from "../highlights/types"
import { assColor, DEFAULT_PROFILE, type CaptionStyle, type HookStyle } from "../styles/profile"

export type CaptionWord = WordTiming

export function assTime(seconds: number): string {
  const centiseconds = Math.max(0, Math.round(seconds * 100))
  const cs = centiseconds % 100
  const totalSeconds = Math.floor(centiseconds / 100)
  const s = totalSeconds % 60
  const m = Math.floor(totalSeconds / 60) % 60
  const h = Math.floor(totalSeconds / 3600)
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`
}

export function escapeAss(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, " ")
}

export function wordsForClip(segments: Segment[], clipStart: number, clipEnd: number): CaptionWord[] {
  const maxSpan = Math.max(0.2, clipEnd - clipStart)
  const words: CaptionWord[] = []
  for (const segment of segments) {
    if (segment.end <= clipStart || segment.start >= clipEnd) continue
    if (segment.words && segment.words.length > 0) {
      for (const word of segment.words) {
        if (word.end <= clipStart || word.start >= clipEnd) continue
        const wordLen = Math.max(0.05, word.end - word.start)
        // Skip words that mostly belong before the cut or barely begin at the end edge.
        if (word.start < clipStart - 0.12 && word.end - clipStart < Math.max(0.14, wordLen * 0.5)) continue
        if (word.start > clipEnd - 0.08) continue
        const text = word.text.trim()
        if (!text) continue
        const start = Math.max(0, word.start - clipStart)
        const end = Math.min(maxSpan, Math.max(start + 0.05, Math.min(clipEnd, word.end) - clipStart))
        words.push({ start, end, text })
      }
      continue
    }
    const tokens = segment.text.trim().split(/\s+/).filter(Boolean)
    if (tokens.length === 0) continue
    const visibleStart = Math.max(segment.start, clipStart)
    const visibleEnd = Math.min(segment.end, clipEnd)
    const span = Math.max(0.2, visibleEnd - visibleStart)
    tokens.forEach((token, index) => {
      const start = Math.max(0, visibleStart - clipStart + (span * index) / tokens.length)
      const end = Math.min(maxSpan, Math.max(start + 0.05, visibleStart - clipStart + (span * (index + 1)) / tokens.length))
      words.push({ start, end, text: token })
    })
  }
  return words
}

export function chunkCaptionWords(words: CaptionWord[], minWords = 2, maxWords = 4, maxGapSec = 0.38): CaptionWord[][] {
  const groups: CaptionWord[][] = []
  let current: CaptionWord[] = []
  const flush = () => {
    if (current.length > 0) groups.push(current)
    current = []
  }
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    const prev = current[current.length - 1]
    if (prev && word.start - prev.end > maxGapSec) flush()
    current.push(word)
    const punctuated = /[.!?।॥]$/.test(word.text)
    if (current.length >= maxWords || punctuated || (/[;,]$/.test(word.text) && current.length >= minWords)) flush()
  }
  flush()
  return groups
}

/** Where clip moments land after an edit (cuts, tightened pauses). See lib/edit/plan.ts. */
export type Timeline = { duration: number; map: (sourceSec: number) => number | null }

/** Moves clip-relative words onto the edited timeline; words that were cut are dropped. */
export function retimeWords(words: CaptionWord[], clipStart: number, timeline: Timeline): CaptionWord[] {
  const out: CaptionWord[] = []
  for (const word of words) {
    const absStart = clipStart + word.start
    const absEnd = clipStart + word.end
    const start = timeline.map(absStart) ?? timeline.map(Math.max(absStart, absEnd - 0.03))
    if (start === null) continue
    const end = timeline.map(absEnd) ?? start + Math.min(0.3, word.end - word.start)
    const prev = out[out.length - 1]
    const from = prev ? Math.max(start, prev.end) : start
    out.push({ text: word.text, start: from, end: Math.min(timeline.duration, Math.max(from + 0.04, end)) })
  }
  return out
}

export type AssOptions = {
  /** Set when the clip was edited: captions follow the cuts. */
  timeline?: Timeline
  captions?: CaptionStyle
  /** Family of an uploaded font; overrides captions.font. */
  fontFamily?: string
  /** Clip title shown at the top for the first seconds. */
  hook?: { text: string; style: HookStyle }
}

const ALIGNMENT: Record<CaptionStyle["position"], number> = { bottom: 2, middle: 5, top: 8 }

function captionMarginV(captions: CaptionStyle, hookOn: boolean) {
  // Lower third, clear of the Reels/Shorts caption, buttons and progress bar.
  if (captions.position === "bottom") return 480
  if (captions.position === "top") return hookOn ? 560 : 300
  return 0
}

/** `{\c&HBBGGRR&}` for an inline colour change. */
function inlineColor(hex: string) {
  return `{\\c${assColor(hex).replace(/^&H00/, "&H")}&}`
}

export function buildAss(segments: Segment[], clipStart: number, clipEnd: number, options: AssOptions = {}): string {
  const captions = options.captions ?? DEFAULT_PROFILE.captions
  const font = (options.fontFamily || captions.font).replace(/,/g, " ")
  const hookOn = Boolean(options.hook?.style.enabled && options.hook.text.trim())
  const clean = (word: CaptionWord) => {
    const value = word.text.replace(/^[,.!?;:।॥]+|[,.;:!?।॥]+$/g, "")
    return captions.uppercase ? value.toUpperCase() : value
  }
  const lines: string[] = []
  if (captions.enabled) {
    const raw = wordsForClip(segments, clipStart, clipEnd).filter((word) => clean(word) !== "")
    const clipWords = options.timeline ? retimeWords(raw, clipStart, options.timeline) : raw
    const groups = chunkCaptionWords(clipWords, Math.min(2, captions.wordsPerLine), captions.wordsPerLine)
    const clipDuration = options.timeline ? options.timeline.duration : Math.max(0.2, clipEnd - clipStart)
    for (const [groupIndex, group] of groups.entries()) {
      const start = group[0].start
      const nextStart = groups[groupIndex + 1]?.[0].start
      let end = Math.max(start + 0.3, group[group.length - 1].end)
      // Hold the line through short pauses so captions don't blink off between groups.
      if (nextStart !== undefined && nextStart - end < 0.45) end = nextStart
      if (nextStart !== undefined) end = Math.min(end, nextStart)
      end = Math.min(clipDuration, end)
      const words = group.map((word) => escapeAss(clean(word)))
      if (!captions.highlightColor) {
        lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Default,,0,0,0,,${words.join(" ")}`)
        continue
      }
      // One event per spoken word: the same line, with the current word recoloured.
      group.forEach((word, index) => {
        const from = index === 0 ? start : word.start
        const to = index === group.length - 1 ? end : Math.max(from + 0.04, group[index + 1].start)
        const text = words
          .map((value, i) =>
            i === index
              ? `${inlineColor(captions.highlightColor)}{\\fscx108\\fscy108}${value}{\\fscx100\\fscy100}${inlineColor(captions.color)}`
              : value,
          )
          .join(" ")
        lines.push(`Dialogue: 0,${assTime(from)},${assTime(to)},Default,,0,0,0,,${text}`)
      })
    }
  }
  if (hookOn && options.hook) {
    const seconds = Math.min(options.hook.style.seconds, Math.max(0.5, options.timeline ? options.timeline.duration : clipEnd - clipStart))
    lines.push(`Dialogue: 1,${assTime(0)},${assTime(seconds)},Hook,,0,0,0,,${escapeAss(options.hook.text.trim().slice(0, 120))}`)
  }
  const box = captions.box
  const captionStyle = [
    "Default",
    font,
    captions.sizePx,
    assColor(captions.color),
    "&H000000FF",
    assColor(box ? captions.boxColor : captions.outlineColor),
    "&H64000000",
    captions.bold ? -1 : 0,
    0, 0, 0, 100, 100, 0, 0,
    box ? 3 : 1,
    box ? 14 : captions.outlineWidth,
    // Soft drop shadow keeps outlined text readable on bright frames.
    box ? 0 : 3,
    ALIGNMENT[captions.position],
    72,
    72,
    captionMarginV(captions, hookOn),
    1,
  ].join(",")
  const hook = options.hook?.style ?? DEFAULT_PROFILE.hook
  const hookStyle = ["Hook", font, hook.sizePx, assColor(hook.color), "&H000000FF", assColor(hook.boxColor), "&H00000000", -1, 0, 0, 0, 100, 100, 0, 0, 3, 18, 0, 8, 90, 90, 220, 1].join(",")
  return `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: ${captionStyle}
Style: ${hookStyle}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join("\n")}
`
}
