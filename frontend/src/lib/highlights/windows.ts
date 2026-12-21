import type { Segment, TranscriptWindow } from "./types"

export function transcriptWindows(
  segments: Segment[],
  windowSec = 8 * 60,
  overlapSec = 45,
): TranscriptWindow[] {
  if (segments.length === 0) return []
  const timelineEnd = Math.max(...segments.map((segment) => segment.end))
  if (timelineEnd <= windowSec) {
    return [{ start: 0, end: timelineEnd, segments }]
  }
  const windows: TranscriptWindow[] = []
  const step = Math.max(30, windowSec - overlapSec)
  for (let cursor = 0; cursor < timelineEnd; cursor += step) {
    const start = cursor
    const end = Math.min(timelineEnd, cursor + windowSec)
    const slice = segments.filter((segment) => segment.end > start && segment.start < end)
    if (slice.length > 0) windows.push({ start, end, segments: slice })
    if (end >= timelineEnd) break
  }
  return windows
}
