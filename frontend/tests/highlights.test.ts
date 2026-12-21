import { describe, expect, it } from "vitest"

import { detectHighlights } from "../src/lib/highlights/detect"
import { heuristicHighlights } from "../src/lib/highlights/heuristic"
import { parseHighlightJson } from "../src/lib/highlights/parse"
import { SCORE_WEIGHTS, scoreCandidate } from "../src/lib/highlights/score"
import { selectHighlights } from "../src/lib/highlights/select"
import { snapRange } from "../src/lib/highlights/snap"
import type { HighlightDraft, Segment } from "../src/lib/highlights/types"
import { transcriptWindows } from "../src/lib/highlights/windows"

const segments: Segment[] = [
  { start: 0, end: 3, text: "hello there friend" },
  { start: 3, end: 6, text: "this is the moment" },
  { start: 6, end: 9, text: "we won the race" },
  { start: 9, end: 12, text: "what a finish" },
]

describe("highlight JSON", () => {
  it("parses fenced JSON and pads hashtags", () => {
    const raw = "Sure.\n```json\n{\"clips\":[{\"start\":1,\"end\":8,\"title\":\"The finish\",\"description\":\"Race ends.\",\"hashtags\":[\"GTA6\"],\"hookStrength\":1.4,\"payoffStrength\":\"80\"}]}\n```"
    const clips = parseHighlightJson(raw)
    expect(clips[0].title).toBe("The finish")
    expect(clips[0].hookStrength).toBe(1)
    expect(clips[0].payoffStrength).toBe(0.8)
    expect(clips[0].hashtags[0]).toBe("#Shorts")
    expect(clips[0].hashtags).toContain("#GTA6")
    expect(clips[0].hashtags.length).toBeGreaterThanOrEqual(3)
    expect(clips[0].hashtags.length).toBeLessThanOrEqual(5)
  })

  it("accepts a top-level array and trailing commas", () => {
    const clips = parseHighlightJson('[{"start": 1, "end": 5, "title": "Look", "hashtags": ["#A", "#B", "#C"],},]')
    expect(clips).toHaveLength(1)
    expect(clips[0].title).toBe("Look")
  })

  it("rejects a response with no clips", () => {
    expect(() => parseHighlightJson('{"clips":[]}')).toThrow(/no usable clips/i)
  })
})

describe("boundary snapping", () => {
  it("snaps a mid-sentence range onto segment edges", () => {
    const snapped = snapRange(3.5, 8.2, segments, 5, 10)
    expect(snapped).toEqual({ start: 3, end: 9, snapped: true })
  })

  it("shrinks to the max duration on a segment boundary", () => {
    const snapped = snapRange(0.1, 11, segments, 4, 7)
    expect(snapped.start).toBe(0)
    expect(snapped.end).toBe(6)
    expect(snapped.end - snapped.start).toBeLessThanOrEqual(7)
  })

  it("extends short ranges by whole segments", () => {
    const snapped = snapRange(3.2, 5.2, segments, 5, 10)
    expect(snapped.start).toBe(3)
    expect(snapped.end - snapped.start).toBeGreaterThanOrEqual(5)
    expect(snapped.end).toBe(9)
  })

  it("clamps when there is no transcript", () => {
    const snapped = snapRange(1, 50, [], 8, 12)
    expect(snapped.snapped).toBe(false)
    expect(snapped.end - snapped.start).toBe(12)
  })
})

describe("scoring", () => {
  it("uses weights that sum to 1", () => {
    const sum = Object.values(SCORE_WEIGHTS).reduce((total, weight) => total + weight, 0)
    expect(sum).toBeCloseTo(1)
  })

  it("raises the total when the hook is stronger", () => {
    const low = scoreCandidate({ start: 3, end: 9, segments, minDur: 5, maxDur: 12, snapped: true, hookStrength: 0.1, payoffStrength: 0.4, energyDb: -28, sceneTimes: [] })
    const high = scoreCandidate({ start: 3, end: 9, segments, minDur: 5, maxDur: 12, snapped: true, hookStrength: 0.95, payoffStrength: 0.4, energyDb: -28, sceneTimes: [] })
    expect(high.total).toBeGreaterThan(low.total)
    expect(high.hook).toBe(95)
  })

  it("keeps energy neutral when it was not measured", () => {
    const scores = scoreCandidate({ start: 3, end: 9, segments, minDur: 5, maxDur: 12, snapped: true, energyDb: null, sceneTimes: null })
    expect(scores.energy).toBe(50)
    expect(scores.energyMeasured).toBe(false)
    expect(scores.sceneMeasured).toBe(false)
  })

  it("scores a scene change at the start higher than none", () => {
    const near = scoreCandidate({ start: 3, end: 9, segments, minDur: 5, maxDur: 12, snapped: true, sceneTimes: [3.2] })
    const none = scoreCandidate({ start: 3, end: 9, segments, minDur: 5, maxDur: 12, snapped: true, sceneTimes: [] })
    expect(near.scene).toBe(100)
    expect(none.scene).toBe(25)
  })

  it("prefers a duration near the middle of the allowed range", () => {
    const middle = scoreCandidate({ start: 0, end: 8.5, segments, minDur: 5, maxDur: 12, snapped: true })
    const edge = scoreCandidate({ start: 0, end: 5, segments, minDur: 5, maxDur: 12, snapped: true })
    expect(middle.fit).toBeGreaterThan(edge.fit)
  })
})

describe("selection and windows", () => {
  it("drops overlaps and keeps the stronger moment", () => {
    const make = (start: number, end: number, total: number): HighlightDraft => ({
      start,
      end,
      title: `${start}`,
      description: "",
      hashtags: ["#Shorts"],
      confidence: total / 100,
      scores: { hook: total, payoff: total, commentary: total, energy: 50, scene: 50, fit: 80, boundary: 100, total, energyMeasured: false, sceneMeasured: false },
      reason: "",
      engine: "ollama",
    })
    const picked = selectHighlights([make(0, 8, 40), make(1, 9, 90), make(20, 28, 70)], 3, 5, 12)
    expect(picked.map((clip) => clip.scores.total)).toEqual([90, 70])
  })

  it("splits a long transcript into overlapping windows", () => {
    const long: Segment[] = []
    for (let index = 0; index < 40; index += 1) {
      long.push({ start: index * 30, end: index * 30 + 20, text: `line ${index}` })
    }
    const windows = transcriptWindows(long, 180, 30)
    expect(windows.length).toBeGreaterThan(2)
    expect(windows[1].start).toBeLessThan(windows[0].end)
  })
})

describe("detection", () => {
  it("snaps model clips and records the engine", async () => {
    const result = await detectHighlights({
      segments,
      durationSec: 12,
      minDur: 5,
      maxDur: 10,
      count: 3,
      model: {
        async complete() {
          return JSON.stringify({
            clips: [{ start: 3.4, end: 8.1, title: "Race ends", description: "The player finishes.", hashtags: ["#Shorts", "#Gameplay", "#Highlights"], hookStrength: 0.6, payoffStrength: 0.8, reason: "The race resolves." }],
          })
        },
      },
    })
    expect(result.clips[0].engine).toBe("ollama")
    expect(result.clips[0].start).toBe(3)
    expect(result.clips[0].end).toBe(9)
    expect(JSON.stringify(result)).not.toMatch(/viral/i)
  })

  it("falls back when the model keeps returning junk", async () => {
    const result = await detectHighlights({
      segments,
      durationSec: 12,
      minDur: 4,
      maxDur: 8,
      count: 3,
      model: { async complete() { return "not json" } },
    })
    expect(result.clips.length).toBeGreaterThan(0)
    expect(result.clips.every((clip) => clip.engine === "heuristic")).toBe(true)
    expect(result.notes.join(" ")).toMatch(/unavailable|speech-density|nothing usable/i)
  })

  it("does not claim a guaranteed audience in heuristic copy", () => {
    const clips = heuristicHighlights(segments, 4, 8, 3)
    expect(JSON.stringify(clips)).not.toMatch(/viral/i)
  })
})

describe("sentence-start snapping", () => {
  const spoken: Segment[] = [
    { start: 0, end: 4, text: "First idea ends here." },
    { start: 4, end: 8, text: "Here is the bold claim" },
    { start: 8, end: 12, text: "that everyone gets wrong." },
    { start: 12, end: 20, text: "And the payoff lands." },
  ]
  it("moves a mid-sentence start back to where the sentence begins", () => {
    const snapped = snapRange(8.5, 20, spoken, 10, 30)
    expect(snapped.start).toBe(4)
  })

  it("does not move back when that would push the clip past max and cut the payoff", () => {
    const snapped = snapRange(8.5, 20, spoken, 10, 14)
    expect(snapped.end).toBe(20)
    expect(snapped.end - snapped.start).toBeLessThanOrEqual(14)
  })
})
