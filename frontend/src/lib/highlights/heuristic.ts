import { normalizeHashtags } from "./parse"
import { scoreCandidate } from "./score"
import { selectHighlights } from "./select"
import { snapRange } from "./snap"
import type { HighlightDraft, Segment } from "./types"

function titleFrom(text: string): string {
  const sentence = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0] || "Highlighted moment"
  const words = sentence.replace(/[.!?]+$/g, "").split(/\s+/).slice(0, 8).join(" ")
  return words || "Highlighted moment"
}

export function heuristicHighlights(
  segments: Segment[],
  minDur: number,
  maxDur: number,
  count: number,
  reason = "Ranked from speech density and emphasis because the language model was unavailable.",
): HighlightDraft[] {
  if (segments.length === 0) return []
  const length = (minDur + maxDur) / 2
  const step = Math.max(4, length / 2)
  const timelineEnd = Math.max(...segments.map((segment) => segment.end))
  const drafts: HighlightDraft[] = []
  for (let cursor = 0; cursor < timelineEnd; cursor += step) {
    const snapped = snapRange(cursor, Math.min(timelineEnd, cursor + length), segments, minDur, maxDur)
    if (snapped.end - snapped.start < minDur * 0.66) continue
    const text = segments
      .filter((segment) => segment.end > snapped.start && segment.start < snapped.end)
      .map((segment) => segment.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
    if (!text) continue
    const summary = text.length <= 220 ? text : text.slice(0, 220).replace(/\s+\S*$/, "").trim()
    const scores = scoreCandidate({
      start: snapped.start,
      end: snapped.end,
      segments,
      minDur,
      maxDur,
      snapped: snapped.snapped,
      energyDb: null,
      sceneTimes: null,
    })
    drafts.push({
      start: snapped.start,
      end: snapped.end,
      title: titleFrom(text).slice(0, 90),
      description: `${summary} Cut for review from a longer video.`,
      hashtags: normalizeHashtags([], text),
      confidence: scores.total / 100,
      scores,
      reason,
      engine: "heuristic",
    })
  }
  return selectHighlights(drafts, count, minDur, maxDur)
}
