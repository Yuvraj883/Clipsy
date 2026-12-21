import type { HighlightDraft } from "./types"

function overlapRatio(a: HighlightDraft, b: HighlightDraft): number {
  const start = Math.max(a.start, b.start)
  const end = Math.min(a.end, b.end)
  const intersection = Math.max(0, end - start)
  const shorter = Math.min(a.end - a.start, b.end - b.start)
  if (shorter <= 0) return 0
  return intersection / shorter
}

export function selectHighlights(
  candidates: HighlightDraft[],
  count: number,
  minDur: number,
  maxDur: number,
): HighlightDraft[] {
  const wanted = Math.max(1, Math.min(10, Math.round(count)))
  const eligible = candidates
    .filter((clip) => {
      const duration = clip.end - clip.start
      return duration >= minDur - 0.4 && duration <= maxDur + 0.4 && clip.end > clip.start
    })
    .sort((a, b) => b.scores.total - a.scores.total || b.confidence - a.confidence)
  const picked: HighlightDraft[] = []
  for (const candidate of eligible) {
    if (picked.some((existing) => overlapRatio(existing, candidate) > 0.45)) continue
    picked.push(candidate)
    if (picked.length >= wanted) break
  }
  return picked.sort((a, b) => a.start - b.start)
}
