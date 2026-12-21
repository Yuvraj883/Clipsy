import { existsSync } from "node:fs"
import path from "node:path"

import type { Segment, WordTiming } from "../highlights/types"
import { runChecked } from "../ffmpeg/exec"

export type WhisperJson = {
  result?: { language?: string }
  transcription?: {
    text?: string
    offsets?: { from?: number; to?: number }
    timestamps?: { from?: string; to?: string }
    tokens?: { text?: string; offsets?: { from?: number; to?: number } }[]
  }[]
}

const URDU_ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/

export function normalizeWhisperLanguage(language?: string): string {
  const raw = (language || "").trim().toLowerCase()
  if (raw === "ur" || raw === "urdu") return "hi"
  return language?.trim() || "auto"
}

export function isUrduTranscript(data: WhisperJson, segments: Segment[]): boolean {
  const detected = (data.result?.language || "").trim().toLowerCase()
  if (detected === "ur" || detected === "urdu") return true
  return segments.some((segment) => URDU_ARABIC_SCRIPT.test(segment.text))
}

function secondsFromOffsets(from?: number, to?: number, fallbackStart = 0, fallbackEnd = 0) {
  const start = typeof from === "number" ? from / 1000 : fallbackStart
  const end = typeof to === "number" ? to / 1000 : fallbackEnd
  return { start, end: Math.max(start + 0.05, end) }
}

const NON_SPEECH_SEGMENT = /^(?:\[[^\]]+\]|\([^)]+\))$/

export function parseWhisperJson(data: WhisperJson): Segment[] {
  const rows = data.transcription ?? []
  const segments: Segment[] = []
  for (const row of rows) {
    const cleanedText = String(row.text ?? "")
      .replace(/\[[^\]]+\]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
    if (!cleanedText || NON_SPEECH_SEGMENT.test(cleanedText)) continue
    const range = secondsFromOffsets(row.offsets?.from, row.offsets?.to)
    const words: WordTiming[] = []
    for (const token of row.tokens ?? []) {
      const rawText = String(token.text ?? "")
      if (!rawText.trim() || /^\s*\[[^\]]*\]\s*$/.test(rawText)) continue
      const startsNewWord = /^\s/.test(rawText)
      const piece = rawText.replace(/\s+/g, " ").trim()
      if (!piece) continue
      const timing = secondsFromOffsets(token.offsets?.from, token.offsets?.to, range.start, range.end)
      if (!startsNewWord && words.length > 0) {
        // Whisper -ojf splits words and contractions across BPE tokens; attach suffix tokens cleanly.
        const prev = words[words.length - 1]
        prev.text = `${prev.text}${piece}`
        prev.end = Math.max(prev.end, timing.end)
      } else {
        words.push({ ...timing, text: piece })
      }
    }
    const timed = words.length > 0 ? collapseRepeats(tidyWords(remapWords(words, range.start, range.end), range.start, range.end)) : []
    segments.push({
      start: range.start,
      end: range.end,
      text: timed.length > 0 && timed.length < words.length ? timed.map((word) => word.text).join(" ") : cleanedText,
      words: timed.length > 0 ? timed : undefined,
    })
  }
  return dropHallucinations(segments)
}

/**
 * With --vad, whisper.cpp maps segment times back onto the real timeline but
 * leaves token times on the silence-stripped one, so words drift seconds early.
 * When the words don't sit inside their segment, stretch them onto it.
 */
export function remapWords(words: WordTiming[], segStart: number, segEnd: number): WordTiming[] {
  if (words.length === 0) return words
  const first = words[0].start
  const last = words[words.length - 1].end
  // Only words that fall outside their segment were shifted; words inside it
  // (a segment that opens with a pause) already have true times.
  const outside = first < segStart - 0.3 || last > segEnd + 0.3
  if (!outside || last <= first) return words
  const scale = (segEnd - segStart) / (last - first)
  const map = (t: number) => segStart + (t - first) * scale
  return words.map((word) => ({ ...word, start: map(word.start), end: map(word.end) }))
}

/**
 * Token timestamps from whisper.cpp overlap and sometimes run backwards. Captions
 * flash and cut points slip when they do, so words are made monotonic, kept
 * inside their segment and never shorter than 40 ms.
 */
export function tidyWords(words: WordTiming[], segStart: number, segEnd: number): WordTiming[] {
  const out: WordTiming[] = []
  for (const word of words) {
    const prev = out[out.length - 1]
    let start = Math.min(Math.max(word.start, segStart), segEnd)
    if (prev && start < prev.end) start = prev.end
    let end = Math.min(Math.max(word.end, start + 0.04), Math.max(segEnd, start + 0.04))
    if (end <= start) end = start + 0.04
    out.push({ start, end, text: word.text })
  }
  return out
}

/**
 * Keeps one copy of a phrase (2–12 words) that Whisper wrote three or more
 * times in a row inside one segment ("you can make it. you can make it. ...").
 */
export function collapseRepeats(words: WordTiming[]): WordTiming[] {
  const key = (word: WordTiming) => normalizeLine(word.text)
  const out = [...words]
  for (let size = 12; size >= 2; size--) {
    let i = 0
    while (i + size * 3 <= out.length) {
      const phrase = out.slice(i, i + size).map(key).join(" ")
      let copies = 1
      while (out.slice(i + size * copies, i + size * (copies + 1)).map(key).join(" ") === phrase) copies++
      if (copies >= 3 && phrase.trim()) out.splice(i + size, size * (copies - 1))
      else i++
    }
  }
  return out
}

function normalizeLine(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N} ]/gu, "").replace(/\s+/g, " ").trim()
}

/**
 * Whisper sometimes loops, writing the same sentence for minutes over speech it
 * can't follow (wrong language, music, crosstalk). Those lines don't match the
 * audio, so captions and cut points built on them are wrong. A line repeated
 * three or more times in a row is kept once; a segment that repeats one short
 * phrase inside itself is dropped.
 */
export function dropHallucinations(segments: Segment[]): Segment[] {
  const out: Segment[] = []
  let runKey = ""
  let runLength = 0
  let keptRepeat: Segment | null = null
  for (const segment of segments) {
    const key = normalizeLine(segment.text)
    if (!key) continue
    if (key === runKey) {
      runLength += 1
      if (runLength >= 2) {
        // Third copy in a row: also drop the second copy, if it was kept.
        if (keptRepeat && out[out.length - 1] === keptRepeat) out.pop()
        keptRepeat = null
        continue
      }
    } else {
      runKey = key
      runLength = 0
      keptRepeat = null
    }
    const tokens = key.split(" ")
    if (tokens.length >= 8) {
      const distinct = new Set(tokens).size
      if (distinct / tokens.length < 0.3) continue
    }
    if (runLength === 1) keptRepeat = segment
    out.push(segment)
  }
  return out
}


export function resolveWhisperBinary(configured: string): string {
  if (configured && existsSync(configured)) return configured
  const candidates = [
    path.join(process.cwd(), "vendor", "whisper.cpp", "build", "bin", "whisper-cli"),
    path.join(process.cwd(), "vendor", "whisper.cpp", "build", "bin", "main"),
    "/opt/cleepsy/whisper/bin/whisper-cli",
    "/usr/local/bin/whisper-cli",
    "/tmp/whisper.cpp/build/bin/whisper-cli",
    "/tmp/whisper.cpp/build/bin/main",
  ]
  return candidates.find((candidate) => existsSync(candidate)) || configured || "whisper-cli"
}

/**
 * Multilingual models come first: podcasts are often Hindi, Hinglish or mixed,
 * and an English-only (.en) model invents English sentences over them.
 */
const MODEL_PREFERENCE = [
  "ggml-large-v3-turbo-q5_0.bin",
  "ggml-large-v3-turbo-q8_0.bin",
  "ggml-large-v3-turbo.bin",
  "ggml-medium.bin",
  "ggml-small.bin",
  "ggml-base.bin",
  "ggml-small.en.bin",
  "ggml-base.en.bin",
  "ggml-tiny.en.bin",
]

export function resolveWhisperModel(configured: string): string {
  if (configured && existsSync(configured)) return configured
  const dirs = [
    path.join(process.cwd(), "vendor", "whisper.cpp", "models"),
    "/opt/cleepsy/whisper/models",
    "/tmp/whisper.cpp/models",
  ]
  for (const name of MODEL_PREFERENCE) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name)
      if (existsSync(candidate)) return candidate
    }
  }
  return configured
}

export function isEnglishOnlyModel(model: string): boolean {
  return /\.en(?:-q\d_\d)?\.(bin|gguf)$/i.test(model)
}

/** Silero VAD model next to the Whisper models, when downloaded. */
export function resolveVadModel(model: string): string {
  const dirs = [
    path.dirname(model || "."),
    "/opt/cleepsy/whisper/models",
    path.join(process.cwd(), "vendor", "whisper.cpp", "models"),
  ]
  for (const dir of dirs) {
    for (const name of ["ggml-silero-v5.1.2.bin", "ggml-silero-v6.2.0.bin"]) {
      const candidate = path.join(dir, name)
      if (existsSync(candidate)) return candidate
    }
  }
  return ""
}

export function buildWhisperArgs(input: {
  model: string
  wav: string
  outputBase: string
  threads: number
  /** "auto" (default) or a Whisper language code such as "en" or "hi". Never "ur". */
  language?: string
  vadModel?: string
}): string[] {
  const language = isEnglishOnlyModel(input.model) ? "en" : normalizeWhisperLanguage(input.language)
  const args = [
    "-m",
    input.model,
    "-f",
    input.wav,
    "-of",
    input.outputBase,
    "-ojf",
    "-t",
    String(Math.max(1, input.threads)),
    "-l",
    language,
    // Without earlier text as context Whisper can't get stuck repeating a line.
    "-mc",
    "0",
    // No "[Music]" / "(laughs)" tokens.
    "-sns",
    "-np",
  ]
  if (input.vadModel) {
    // Skip silence and music, the main source of invented lines.
    args.push("--vad", "-vm", input.vadModel, "-vsd", "300", "-vp", "120")
  }
  return args
}

export async function transcribeWav(input: {
  binary: string
  model: string
  wav: string
  outputBase: string
  threads: number
  timeoutMs?: number
  language?: string
  /**
   * Silence skipping. Off by default: whisper.cpp leaves word times on the
   * silence-stripped timeline under VAD, which throws word-by-word captions off
   * by a quarter second or more. -mc 0 and dropHallucinations handle loops.
   */
  vad?: boolean
}): Promise<Segment[]> {
  const vadModel = input.vad ? resolveVadModel(input.model) : ""
  const timeoutMs = input.timeoutMs ?? 3 * 60 * 60 * 1000
  const requested = normalizeWhisperLanguage(input.language)
  await runChecked(input.binary, buildWhisperArgs({ ...input, language: requested, vadModel }), timeoutMs)
  const { readFile } = await import("node:fs/promises")
  let parsed = JSON.parse(await readFile(`${input.outputBase}.json`, "utf8")) as WhisperJson
  let segments = parseWhisperJson(parsed)
  // Auto-detect frequently mistakes spoken Hindi for Urdu script; re-run forcing Hindi Devanagari.
  if (!isEnglishOnlyModel(input.model) && requested === "auto" && isUrduTranscript(parsed, segments)) {
    await runChecked(input.binary, buildWhisperArgs({ ...input, language: "hi", vadModel }), timeoutMs)
    parsed = JSON.parse(await readFile(`${input.outputBase}.json`, "utf8")) as WhisperJson
    segments = parseWhisperJson(parsed)
  }
  return segments
}
