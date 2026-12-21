import type { Segment, WordTiming } from "../highlights/types"

/**
 * The editing pass a clip editor does by hand on a podcast Short: tighten dead
 * air, drop standalone "um"/"uh", and punch in (zoom) on alternate sentences so
 * a static talking head has visual rhythm. The plan is a list of source ranges
 * to keep, each with a zoom level, plus a map from source time to output time
 * so captions land on the edited timeline.
 */
export type EditOptions = {
  /** Shorten pauses longer than this (seconds); 0 disables. */
  maxPauseSec: number
  removeFillers: boolean
  /** Zoom of punched-in sentences, e.g. 1.12. 1 disables zoom cuts. */
  zoom: number
}

export type KeepRange = {
  /** Absolute source seconds. */
  start: number
  end: number
  zoom: number
}

export type EditPlan = {
  keeps: KeepRange[]
  /** Length of the edited clip. */
  duration: number
  /** Source seconds → edited seconds, or null when that moment was cut. */
  map: (sourceSec: number) => number | null
}

export const DEFAULT_EDIT: EditOptions = { maxPauseSec: 0.45, removeFillers: true, zoom: 1.12 }

/** Pause kept on each side of a tightened gap, so cuts still breathe. */
const PAUSE_PAD = 0.12
/** Pieces shorter than this are merged into a neighbour; tiny flashes look like glitches. */
const MIN_PIECE = 0.35
/** Don't switch zoom more often than this. */
const MIN_SHOT = 2.2

const FILLER = /^(?:u+m+|u+h+m*|e+r+m*|a+h+|h+m+|m+h*m+)$/i
const SENTENCE_END = /[.!?।॥]["')\]]*$/

function bare(text: string) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
}

function clipWords(segments: Segment[], start: number, end: number): WordTiming[] {
  const words: WordTiming[] = []
  for (const segment of segments) {
    if (segment.end <= start || segment.start >= end) continue
    for (const word of segment.words ?? []) {
      if (word.end <= start || word.start >= end || !word.text.trim()) continue
      words.push({ text: word.text, start: Math.max(start, word.start), end: Math.min(end, word.end) })
    }
  }
  return words.sort((a, b) => a.start - b.start)
}

/** A plan that keeps the whole range: used when there are no word timings. */
export function passthroughPlan(start: number, end: number): EditPlan {
  const duration = Math.max(0.2, end - start)
  return {
    keeps: [{ start, end, zoom: 1 }],
    duration,
    map: (t) => (t < start || t > end ? null : t - start),
  }
}

export function planEdit(segments: Segment[], clipStart: number, clipEnd: number, options: EditOptions = DEFAULT_EDIT): EditPlan {
  const words = clipWords(segments, clipStart, clipEnd)
  if (words.length < 3) return passthroughPlan(clipStart, clipEnd)

  // 1. Words to keep. A filler is dropped only when it stands alone (a pause
  //    around it), so "uh-huh" mid-phrase or a natural "um" before an answer stays.
  const kept = words.filter((word, index) => {
    if (!options.removeFillers || !FILLER.test(bare(word.text))) return true
    const prev = words[index - 1]
    const next = words[index + 1]
    const isolated = (!prev || word.start - prev.end > 0.08) || (!next || next.start - word.end > 0.08)
    return !isolated
  })
  if (kept.length === 0) return passthroughPlan(clipStart, clipEnd)

  // 2. Spans of speech: split wherever a removed filler or a long pause sits.
  type Span = { start: number; end: number; sentenceEnd: boolean }
  const spans: Span[] = []
  const pauseLimit = options.maxPauseSec > 0 ? options.maxPauseSec : Infinity
  // Open right on the first word: dead air before it is the first thing viewers skip.
  let current: Span = { start: Math.max(clipStart, kept[0].start - 0.15), end: kept[0].end, sentenceEnd: SENTENCE_END.test(kept[0].text) }
  for (let i = 1; i < kept.length; i++) {
    const prev = kept[i - 1]
    const word = kept[i]
    const skippedFiller = words.indexOf(word) - words.indexOf(prev) > 1
    const gap = word.start - prev.end
    if (gap > pauseLimit || (skippedFiller && gap > 0.05)) {
      current.end = Math.min(prev.end + PAUSE_PAD, word.start)
      spans.push(current)
      current = { start: Math.max(word.start - PAUSE_PAD, current.end), end: word.end, sentenceEnd: false }
    } else {
      current.end = word.end
    }
    current.sentenceEnd = SENTENCE_END.test(word.text)
  }
  // Let the last word ring out to the clip's own end.
  current.end = Math.max(current.end, Math.min(clipEnd, current.end + 0.35))
  spans.push(current)

  // 3. Merge slivers so no piece flashes by.
  const merged: Span[] = []
  for (const span of spans) {
    const last = merged[merged.length - 1]
    if (last && (span.end - span.start < MIN_PIECE || last.end - last.start < MIN_PIECE)) {
      last.end = span.end
      last.sentenceEnd = span.sentenceEnd
    } else {
      merged.push({ ...span })
    }
  }

  // 4. Zoom: change shot at sentence ends, alternating 1× and punched in. A long
  //    unbroken span is split at its sentence boundaries so the zoom can change.
  const pieces: Span[] = []
  for (const span of merged) {
    const inside = kept.filter((word) => word.end > span.start && word.end < span.end - 0.05 && SENTENCE_END.test(word.text))
    let from = span.start
    for (const word of inside) {
      const next = kept.find((candidate) => candidate.start >= word.end)
      if (!next) break
      const cut = (word.end + next.start) / 2
      if (cut - from < MIN_PIECE || span.end - cut < MIN_PIECE) continue
      pieces.push({ start: from, end: cut, sentenceEnd: true })
      from = cut
    }
    pieces.push({ start: from, end: span.end, sentenceEnd: span.sentenceEnd })
  }

  const keeps: KeepRange[] = []
  let punched = false
  let shotLength = 0
  for (const piece of pieces) {
    keeps.push({ start: round(piece.start), end: round(piece.end), zoom: options.zoom > 1 && punched ? options.zoom : 1 })
    shotLength += piece.end - piece.start
    if (piece.sentenceEnd && shotLength >= MIN_SHOT) {
      punched = !punched
      shotLength = 0
    }
  }

  // Neighbours with the same zoom and no gap between them are one range.
  const ranges: KeepRange[] = []
  for (const keep of keeps) {
    const last = ranges[ranges.length - 1]
    if (last && last.zoom === keep.zoom && Math.abs(last.end - keep.start) < 0.002) last.end = keep.end
    else ranges.push({ ...keep })
  }
  return fromRanges(ranges)
}

export function fromRanges(keeps: KeepRange[]): EditPlan {
  const offsets: number[] = []
  let total = 0
  for (const keep of keeps) {
    offsets.push(total)
    total += keep.end - keep.start
  }
  return {
    keeps,
    duration: Math.max(0.2, total),
    map: (t) => {
      for (let i = 0; i < keeps.length; i++) {
        const keep = keeps[i]
        if (t >= keep.start - 0.001 && t <= keep.end + 0.001) return offsets[i] + Math.min(keep.end, Math.max(keep.start, t)) - keep.start
      }
      return null
    },
  }
}

function round(n: number) {
  return Math.round(n * 1000) / 1000
}
