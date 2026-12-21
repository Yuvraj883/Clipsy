import { clamp } from "../num"
import type { ScoreBreakdown, Segment } from "./types"

export const SCORE_WEIGHTS = {
  hook: 0.28,
  payoff: 0.22,
  commentary: 0.15,
  energy: 0.15,
  scene: 0.08,
  fit: 0.07,
  boundary: 0.05,
} as const

const HOOK_WORDS = /\b(wait|look|no|oh|what|watch|stop|why|how|secret|truth|mistake|nobody|actually|never|imagine|most)\b/i
const PAYOFF_WORDS = /\b(won|win|let's go|lets go|finish|clutch|because|therefore|result|exactly|difference|learn|build|matters|changed)\b/i

function textBetween(segments: Segment[], start: number, end: number): string {
  return segments
    .filter((segment) => segment.end > start && segment.start < end)
    .map((segment) => segment.text)
    .join(" ")
}

function wordCount(segments: Segment[], start: number, end: number): number {
  let count = 0
  for (const segment of segments) {
    if (segment.end <= start || segment.start >= end) continue
    if (segment.words && segment.words.length > 0) {
      count += segment.words.filter((word) => word.end > start && word.start < end).length
      continue
    }
    const words = segment.text.trim().split(/\s+/).filter(Boolean).length
    const overlap = Math.max(0, Math.min(segment.end, end) - Math.max(segment.start, start))
    const length = Math.max(0.001, segment.end - segment.start)
    count += words * (overlap / length)
  }
  return count
}

export function scoreCandidate(input: {
  start: number
  end: number
  segments: Segment[]
  minDur: number
  maxDur: number
  snapped: boolean
  hookStrength?: number
  payoffStrength?: number
  energyDb?: number | null
  sceneTimes?: number[] | null
}): ScoreBreakdown {
  const duration = Math.max(0.001, input.end - input.start)
  const early = textBetween(input.segments, input.start, Math.min(input.end, input.start + 4))
  const late = textBetween(input.segments, Math.max(input.start, input.end - 5), input.end)
  const hook =
    input.hookStrength === undefined
      ? clamp((HOOK_WORDS.test(early) ? 70 : 35) + (early.includes("?") || early.includes("!") ? 20 : 0), 0, 100)
      : clamp(input.hookStrength * 100, 0, 100)
  const payoff =
    input.payoffStrength === undefined
      ? clamp((PAYOFF_WORDS.test(late) ? 75 : 40) + (late.includes("!") ? 15 : 0), 0, 100)
      : clamp(input.payoffStrength * 100, 0, 100)
  const wordsPerSecond = wordCount(input.segments, input.start, input.end) / duration
  const commentary = clamp(((wordsPerSecond - 0.4) / 1.8) * 100, 0, 100)
  const energyMeasured = input.energyDb !== undefined && input.energyDb !== null && Number.isFinite(input.energyDb)
  const energy = energyMeasured ? clamp(((input.energyDb! - -40) / (-12 - -40)) * 100, 0, 100) : 50
  const sceneMeasured = Array.isArray(input.sceneTimes)
  let scene = 50
  if (sceneMeasured) {
    const times = input.sceneTimes!
    if (times.some((time) => time >= input.start - 0.4 && time <= input.start + 1.2)) scene = 100
    else if (times.some((time) => time > input.start && time < input.end)) scene = 55
    else scene = 25
  }
  const preferred = (input.minDur + input.maxDur) / 2
  const half = Math.max(0.001, (input.maxDur - input.minDur) / 2)
  const fit =
    duration < input.minDur || duration > input.maxDur
      ? clamp(40 - Math.abs(duration - clamp(duration, input.minDur, input.maxDur)) * 8, 0, 40)
      : clamp(100 - (Math.abs(duration - preferred) / half) * 35, 0, 100)
  const boundary = input.snapped ? 100 : 40
  const total = Math.round(
    hook * SCORE_WEIGHTS.hook +
      payoff * SCORE_WEIGHTS.payoff +
      commentary * SCORE_WEIGHTS.commentary +
      energy * SCORE_WEIGHTS.energy +
      scene * SCORE_WEIGHTS.scene +
      fit * SCORE_WEIGHTS.fit +
      boundary * SCORE_WEIGHTS.boundary,
  )
  return {
    hook: Math.round(hook),
    payoff: Math.round(payoff),
    commentary: Math.round(commentary),
    energy: Math.round(energy),
    scene: Math.round(scene),
    fit: Math.round(fit),
    boundary: Math.round(boundary),
    total: clamp(total, 0, 100),
    energyMeasured,
    sceneMeasured,
  }
}
