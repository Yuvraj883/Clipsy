import { describe, expect, it } from "vitest"

import {
  buildWhisperArgs,
  collapseRepeats,
  dropHallucinations,
  isEnglishOnlyModel,
  isUrduTranscript,
  normalizeWhisperLanguage,
  remapWords,
  tidyWords,
} from "../src/lib/whisper/whisper"

const w = (text: string, start: number, end = start + 0.2) => ({ text, start, end })

describe("whisper transcript cleanup", () => {
  it("keeps one copy of a line Whisper looped on", () => {
    const loop = Array.from({ length: 6 }, (_, i) => ({ start: i * 2, end: i * 2 + 2, text: "That's Klimitapala." }))
    const segments = [{ start: -2, end: 0, text: "Hello there." }, ...loop, { start: 12, end: 14, text: "Real talk now." }]
    expect(dropHallucinations(segments).map((s) => s.text)).toEqual(["Hello there.", "That's Klimitapala.", "Real talk now."])
  })

  it("keeps a line said twice", () => {
    const segments = [{ start: 0, end: 1, text: "No way." }, { start: 1, end: 2, text: "No way." }]
    expect(dropHallucinations(segments)).toHaveLength(2)
  })

  it("collapses a phrase repeated inside one segment", () => {
    const words = ["So", "you", "can", "make", "it.", "you", "can", "make", "it.", "you", "can", "make", "it.", "Done."].map((t, i) => w(t, i))
    expect(collapseRepeats(words).map((x) => x.text).join(" ")).toBe("So you can make it. Done.")
  })

  it("stretches VAD-shifted word times back onto their segment", () => {
    const words = remapWords([w("to", 23.2, 23.3), w("build", 23.3, 23.4), w("it", 25.4, 25.6)], 24.09, 26.7)
    expect(words[0].start).toBeCloseTo(24.09)
    expect(words[2].end).toBeCloseTo(26.7)
  })

  it("leaves word times alone when they sit inside a segment that opens with a pause", () => {
    const words = [w("building", 95.9, 96.3), w("now.", 96.4, 123.2)]
    expect(remapWords(words, 89.49, 123.4)).toEqual(words)
  })

  it("drops only repeat copies, never the line before the loop", () => {
    const segments = [
      { start: 0, end: 1, text: "Before." },
      { start: 1, end: 2, text: "Loop line." },
      { start: 2, end: 3, text: "Loop line." },
      { start: 3, end: 4, text: "Loop line." },
    ]
    expect(dropHallucinations(segments).map((s) => s.text)).toEqual(["Before.", "Loop line."])
  })

  it("makes overlapping word times monotonic", () => {
    const words = tidyWords([w("a", 1, 1.5), w("b", 1.2, 1.6), w("c", 1.6, 1.6)], 1, 2)
    for (let i = 1; i < words.length; i++) expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].end)
    expect(words[2].end - words[2].start).toBeGreaterThanOrEqual(0.04)
  })

  it("auto-detects language on multilingual models and blocks context loops", () => {
    const args = buildWhisperArgs({ model: "/m/ggml-large-v3-turbo-q5_0.bin", wav: "a.wav", outputBase: "o", threads: 4 })
    expect(args.join(" ")).toContain("-l auto")
    expect(args.join(" ")).toContain("-mc 0")
    expect(isEnglishOnlyModel("/m/ggml-base.en.bin")).toBe(true)
    expect(buildWhisperArgs({ model: "/m/ggml-base.en.bin", wav: "a.wav", outputBase: "o", threads: 4 }).join(" ")).toContain("-l en")
  })

  it("never uses Urdu and maps Urdu detection or Perso-Arabic script back to Hindi", () => {
    expect(normalizeWhisperLanguage("ur")).toBe("hi")
    expect(normalizeWhisperLanguage("Urdu")).toBe("hi")
    expect(buildWhisperArgs({ model: "/m/ggml-large-v3-turbo-q5_0.bin", wav: "a.wav", outputBase: "o", threads: 4, language: "ur" }).join(" ")).toContain("-l hi")
    expect(isUrduTranscript({ result: { language: "ur" } }, [])).toBe(true)
    expect(isUrduTranscript({ result: { language: "hi" } }, [{ start: 0, end: 1, text: "تمہیں اکیلاپن" }])).toBe(true)
    expect(isUrduTranscript({ result: { language: "hi" } }, [{ start: 0, end: 1, text: "अकेले रहो" }])).toBe(false)
  })
})
