import { round3 } from "../num"
import type { Segment } from "./types"

export type SnapResult = {
  start: number
  end: number
  snapped: boolean
}

type SpeechUnit = {
  start: number
  end: number
  text: string
  hasWordTimings: boolean
  endsSentence: boolean
}

// Includes the Devanagari danda (।) and full stop variants Whisper writes for Hindi.
const SENTENCE_END = /[.!?।॥]["')\]]*$/
const DANGLING_END = /(?:^|\s)(?:and|or|but|so|because|if|when|that|which|who|the|a|an|to|of|in|for|with|on|at|ko|ki|ka|ke|se|mein|aur|lekin|toh|jo|और|लेकिन|कि|तो|के|की|का|में|से|को|जो)$/i
/** A pause this long reads as a new thought even without punctuation. */
const THOUGHT_GAP = 0.7

/**
 * Splits multi-sentence Whisper segments into sentence/pause-aligned speech
 * units when word timings exist, while leaving coarse segments intact.
 */
function buildUnits(segments: Segment[]): SpeechUnit[] {
  const ordered = [...segments].sort((a, b) => a.start - b.start)
  const units: SpeechUnit[] = []
  for (const seg of ordered) {
    const words = seg.words
    if (!words || words.length < 2) {
      const text = seg.text.trim()
      units.push({
        start: seg.start,
        end: seg.end,
        text,
        hasWordTimings: Boolean(words?.length),
        endsSentence: SENTENCE_END.test(text),
      })
      continue
    }
    let chunkStart = words[0].start
    let chunkWords: string[] = []
    for (let i = 0; i < words.length; i++) {
      const word = words[i]
      const next = words[i + 1]
      chunkWords.push(word.text)
      const pauseAfter = next ? next.start - word.end >= 0.42 : true
      const terminal = SENTENCE_END.test(word.text)
      if (!next || terminal || (pauseAfter && chunkWords.length >= 3)) {
        const text = chunkWords.join(" ").trim()
        units.push({
          start: chunkStart,
          end: word.end,
          text,
          hasWordTimings: true,
          endsSentence: SENTENCE_END.test(text),
        })
        if (next) {
          chunkStart = next.start
          chunkWords = []
        }
      }
    }
  }
  return units
}

function startsThought(units: SpeechUnit[], index: number): boolean {
  if (index <= 0) return true
  const prev = units[index - 1]
  return prev.endsSentence || units[index].start - prev.end >= THOUGHT_GAP
}

function sentenceStart(units: SpeechUnit[], index: number, end: number, min: number, max: number): number {
  // Without any punctuation there is no telling where sentences begin.
  if (!units.some((unit) => unit.endsSentence)) return index
  if (startsThought(units, index)) return index
  for (let i = index - 1; i >= 0 && units[index].start - units[i].start <= 8; i--) {
    if (startsThought(units, i)) {
      // Moving back must not push the clip past max, or the payoff gets cut instead.
      if (end - units[i].start <= max) return i
      break
    }
  }
  for (let i = index + 1; i < units.length && units[i].start - units[index].start <= 8; i++) {
    if (startsThought(units, i) && end - units[i].start >= min * 0.8) return i
  }
  return index
}

function isCleanEnding(unit: SpeechUnit): boolean {
  const trimmed = unit.text.trim()
  if (unit.endsSentence) return true
  // A comma, colon or dash means the thought keeps going.
  if (/[,;:\-–—]$/.test(trimmed)) return false
  return !DANGLING_END.test(trimmed.replace(/[.,!?;:।॥]+$/, ""))
}

export function snapRange(
  start: number,
  end: number,
  segments: Segment[],
  minDur: number,
  maxDur: number,
): SnapResult {
  const min = Math.max(1, minDur)
  const max = Math.max(min, maxDur)
  if (segments.length === 0) {
    const snappedStart = Math.max(0, start)
    let snappedEnd = Math.max(snappedStart + 0.2, end)
    if (snappedEnd - snappedStart > max) snappedEnd = snappedStart + max
    if (snappedEnd - snappedStart < min) snappedEnd = snappedStart + min
    return { start: round3(snappedStart), end: round3(snappedEnd), snapped: false }
  }

  const units = buildUnits(segments)
  let startIdx = units.findIndex(
    (unit) => start >= unit.start - 0.05 && start < unit.end - 0.05,
  )
  if (startIdx === -1) {
    const nextIdx = units.findIndex((unit) => unit.start >= start - 0.2)
    startIdx = nextIdx === -1 ? units.length - 1 : nextIdx
  }

  let endIdx = units.findIndex(
    (unit) => end > unit.start + 0.05 && end <= unit.end + 0.05,
  )
  if (endIdx === -1) {
    let prevIdx = -1
    for (let i = units.length - 1; i >= 0; i--) {
      if (units[i].end <= end + 0.2) {
        prevIdx = i
        break
      }
    }
    endIdx = prevIdx === -1 ? 0 : prevIdx
  }

  // Open on the first word of a sentence, not mid-thought. Look back a little for
  // where this sentence began; failing that, move forward to the next one.
  startIdx = sentenceStart(units, startIdx, end, min, max)

  if (endIdx < startIdx) {
    endIdx = startIdx
  }

  // Extend to meet minimum duration, stopping cleanly on complete sentences when possible.
  while (units[endIdx].end - units[startIdx].start < min && endIdx + 1 < units.length) {
    const next = units[endIdx + 1]
    const nextDur = next.end - units[startIdx].start
    const currDur = units[endIdx].end - units[startIdx].start
    if (nextDur > max && currDur >= min * 0.66) break
    endIdx += 1
  }

  // If the chosen end is a dangling clause and adding one short unit completes the thought within max, extend.
  while (
    !isCleanEnding(units[endIdx]) &&
    endIdx + 1 < units.length &&
    units[endIdx + 1].end - units[startIdx].start <= max
  ) {
    endIdx += 1
    if (isCleanEnding(units[endIdx])) break
  }

  // Shrink if over max duration, preferring a clean sentence ending over mid-sentence truncation.
  while (units[endIdx].end - units[startIdx].start > max && endIdx > startIdx) {
    if (units[endIdx - 1].end - units[startIdx].start < min) break
    endIdx -= 1
  }
  if (
    !isCleanEnding(units[endIdx]) &&
    endIdx > startIdx &&
    units[endIdx - 1].end - units[startIdx].start >= min &&
    isCleanEnding(units[endIdx - 1])
  ) {
    endIdx -= 1
  }

  let snappedStart = units[startIdx].start
  let snappedEnd = units[endIdx].end

  // Subtle conversational breath buffer on word-timed boundaries so syllables aren't clipped.
  if (units[startIdx].hasWordTimings) {
    const prevUnit = units[startIdx - 1]
    const gapBefore = prevUnit ? Math.max(0, snappedStart - prevUnit.end) : snappedStart
    const leadIn = Math.min(0.15, gapBefore * 0.5)
    snappedStart = Math.max(0, snappedStart - leadIn)
  }
  if (units[endIdx].hasWordTimings) {
    const nextUnit = units[endIdx + 1]
    const gapAfter = nextUnit ? Math.max(0, nextUnit.start - snappedEnd) : 0.25
    const tailOut = Math.min(0.3, gapAfter * 0.6)
    if (snappedEnd + tailOut - snappedStart <= max) {
      snappedEnd += tailOut
    }
  }

  let snapped = true
  if (snappedEnd - snappedStart > max) {
    snappedEnd = snappedStart + max
    snapped = false
  }

  return {
    start: round3(snappedStart),
    end: round3(Math.max(snappedEnd, snappedStart + 0.2)),
    snapped,
  }
}
