import { describe, expect, it } from "vitest"

import { fromRanges, planEdit } from "../src/lib/edit/plan"
import { buildRenderArgs, zoomWindows } from "../src/lib/ffmpeg/commands"
import { retimeWords } from "../src/lib/subtitles/ass"

type W = { text: string; start: number; end: number }
const seg = (words: W[]) => [{ start: words[0].start, end: words[words.length - 1].end, text: words.map((w) => w.text).join(" "), words }]
const w = (text: string, start: number, end: number): W => ({ text, start, end })

describe("planEdit", () => {
  it("tightens a long pause and keeps a little air on each side", () => {
    const plan = planEdit(seg([w("We", 10, 10.3), w("built", 10.3, 10.7), w("it.", 10.7, 11), w("Then", 13, 13.3), w("it", 13.3, 13.5), w("grew.", 13.5, 14)]), 10, 14.5, { maxPauseSec: 0.45, removeFillers: true, zoom: 1 })
    expect(plan.keeps).toHaveLength(2)
    expect(plan.keeps[0].end).toBeCloseTo(11.12, 2)
    expect(plan.keeps[1].start).toBeCloseTo(12.88, 2)
    expect(plan.duration).toBeLessThan(3)
    // The 2 s pause is gone from the timeline; words after it move up.
    expect(plan.map(13)).toBeCloseTo(1.12 + 0.12, 2)
    expect(plan.map(12)).toBeNull()
  })

  it("drops a lone um but keeps one inside a phrase", () => {
    const words = [w("So", 0, 0.3), w("um", 0.6, 0.9), w("the", 1.2, 1.4), w("idea", 1.4, 1.8), w("is", 1.8, 2), w("um-hm", 2, 2.2), w("simple.", 2.2, 2.8)]
    const plan = planEdit(seg(words), 0, 3, { maxPauseSec: 0, removeFillers: true, zoom: 1 })
    expect(plan.map(0.75)).toBeNull()
    expect(plan.map(1.5)).not.toBeNull()
  })

  it("alternates zoom at sentence ends", () => {
    const words: W[] = []
    let t = 0
    for (let s = 0; s < 4; s++) {
      for (let i = 0; i < 8; i++) {
        words.push(w(i === 7 ? "end." : "word", t, t + 0.35))
        t += 0.4
      }
    }
    const plan = planEdit(seg(words), 0, t, { maxPauseSec: 0.45, removeFillers: true, zoom: 1.12 })
    expect(plan.keeps.map((keep) => keep.zoom)).toEqual([1, 1.12, 1, 1.12])
    expect(plan.duration).toBeCloseTo(t, 1)
  })

  it("leaves a clip without word timings alone", () => {
    const plan = planEdit([{ start: 0, end: 5, text: "x" }], 1, 4)
    expect(plan.keeps).toEqual([{ start: 1, end: 4, zoom: 1 }])
  })
})

describe("retimeWords", () => {
  it("drops cut words and shifts the rest onto the edited timeline", () => {
    const plan = fromRanges([{ start: 10, end: 11, zoom: 1 }, { start: 12, end: 13, zoom: 1 }])
    const out = retimeWords([w("a", 0.2, 0.5), w("cut", 1.2, 1.6), w("b", 2.1, 2.5)], 10, plan)
    expect(out.map((word) => word.text)).toEqual(["a", "b"])
    expect(out[1].start).toBeCloseTo(1.1, 3)
    expect(out[1].end).toBeCloseTo(1.5, 3)
  })
})

describe("edit render args", () => {
  const base = { input: "in.mp4", output: "out.mp4", start: 100, end: 110, mode: "center" as const, encoder: "libx264" as const, crf: 20, preset: "veryfast", fps: 25 }
  it("selects the kept ranges, bounds the read and normalises loudness", () => {
    const args = buildRenderArgs({ ...base, keeps: [{ start: 100, end: 104, zoom: 1 }, { start: 105, end: 110, zoom: 1.12 }], normalizeAudio: true })
    const graph = args[args.indexOf("-filter_complex") + 1]
    // Half a frame early, so each half-open range takes exactly the frames inside its keep.
    expect(graph).toContain("select='gte(t,0.980)*lt(t,4.980)+gte(t,5.980)*lt(t,10.980)'")
    expect(graph).toContain("aselect=")
    expect(graph).toContain("loudnorm=I=-14")
    expect(graph).toContain("overlay=0:0:enable='gte(t,4.000)*lt(t,9.000)'")
    expect(args.slice(0, 6)).toEqual(["-y", "-ss", "99.000", "-t", "11.500", "-i"])
    expect(args[args.indexOf("-t", 6) + 1]).toBe("9.000")
  })

  it("merges neighbouring zoom ranges into one window", () => {
    expect(zoomWindows([{ start: 0, end: 1, zoom: 1.1 }, { start: 2, end: 3, zoom: 1.1 }, { start: 3, end: 4, zoom: 1 }])).toEqual([{ start: 0, end: 2, zoom: 1.1 }])
  })
})
