import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import { runChecked } from "../src/lib/ffmpeg/exec"
import { probeFile } from "../src/lib/ffmpeg/probe"
import { renderShort } from "../src/lib/ffmpeg/render"
import { detectHighlights } from "../src/lib/highlights/detect"
import type { Segment } from "../src/lib/highlights/types"
import { parseWhisperJson } from "../src/lib/whisper/whisper"
import { resolveWhisperBinary, resolveWhisperModel, transcribeWav } from "../src/lib/whisper/whisper"

const segments: Segment[] = [
  { start: 1, end: 4, text: "Wait look at this race." },
  { start: 4, end: 8, text: "What a finish folks." },
  { start: 8, end: 12, text: "We won the whole thing." },
]

const dirPromise = mkdtemp(path.join(tmpdir(), "cleepsy-e2e-"))

afterAll(async () => {
  const dir = await dirPromise
  await rm(dir, { recursive: true, force: true })
})

async function frameHash(file: string, at: number, dest: string) {
  await runChecked("ffmpeg", ["-y", "-ss", String(at), "-i", file, "-frames:v", "1", dest], 60_000)
  const bytes = await readFile(dest)
  return createHash("sha256").update(bytes).digest("hex")
}

describe("end-to-end render", () => {
  it("cuts a generated video into a playable 1080x1920 Short with burned captions", async () => {
    const dir = await dirPromise
    const source = path.join(dir, "source.mp4")
    await runChecked(
      "ffmpeg",
      [
        "-y",
        "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=16",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=16",
        "-shortest",
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        source,
      ],
      60_000,
    )

    const detected = await detectHighlights({
      segments,
      durationSec: 16,
      minDur: 6,
      maxDur: 12,
      count: 3,
      model: {
        async complete() {
          return JSON.stringify({
            clips: [{
              start: 1.4,
              end: 9.2,
              title: "The finish",
              description: "The race ends and the player wins.",
              hashtags: ["#Shorts", "#Gameplay", "#Highlights"],
              hookStrength: 0.8,
              payoffStrength: 0.9,
              reason: "The result lands inside the sentence boundaries.",
            }],
          })
        },
      },
    })
    expect(detected.clips[0].engine).toBe("ollama")
    expect(detected.clips[0].start).toBeLessThanOrEqual(1.4)
    expect(detected.clips[0].end).toBeGreaterThanOrEqual(9)

    const shared = {
      sourcePath: source,
      start: detected.clips[0].start,
      end: detected.clips[0].end,
      mode: "blur" as const,
      encoder: "libx264" as const,
      crf: 30,
      preset: "ultrafast",
      segments,
    }
    const withSubs = path.join(dir, "with-subs.mp4")
    const plain = path.join(dir, "plain.mp4")
    const rendered = await renderShort({ ...shared, outputPath: withSubs, subtitles: true })
    await renderShort({ ...shared, outputPath: plain, subtitles: false })

    const probed = await probeFile(withSubs)
    expect(probed.width).toBe(1080)
    expect(probed.height).toBe(1920)
    expect(probed.videoCodec).toBe("h264")
    expect(probed.audioCodec).toBe("aac")
    const expected = detected.clips[0].end - detected.clips[0].start
    expect(Math.abs(rendered.durationSec - expected)).toBeLessThan(0.8)
    expect(probed.durationSec).toBeGreaterThan(5)

    const captioned = await frameHash(withSubs, 1.1, path.join(dir, "captioned.png"))
    const clean = await frameHash(plain, 1.1, path.join(dir, "clean.png"))
    expect(captioned).not.toBe(clean)
  })
})

const whisperBin = resolveWhisperBinary("")
const whisperModel = resolveWhisperModel("")
const canWhisper = existsSync(whisperBin) && existsSync(whisperModel)

describe.skipIf(!canWhisper)("whisper.cpp on generated speech", () => {
  it("transcribes a short spoken line", async () => {
    const dir = await dirPromise
    const wav = path.join(dir, "speech.wav")
    const spoken = path.join(dir, "spoken.mp4")
    await runChecked("espeak-ng", ["-w", wav, "-s", "140", "What a finish. We won the race."], 30_000)
    await runChecked(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=15:duration=6", "-i", wav, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", spoken],
      60_000,
    )
    const audio = path.join(dir, "speech-16k.wav")
    await runChecked("ffmpeg", ["-y", "-i", spoken, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", audio], 30_000)
    const transcript = await transcribeWav({
      binary: whisperBin,
      model: whisperModel,
      wav: audio,
      outputBase: path.join(dir, "whisper-out"),
      threads: 2,
    })
    const text = transcript.map((segment) => segment.text).join(" ").toLowerCase()
    expect(text).toMatch(/finish|won|race/)
    const sample = parseWhisperJson({
      transcription: [{ text: " hello", offsets: { from: 0, to: 500 }, tokens: [{ text: " hello", offsets: { from: 0, to: 500 } }] }],
    })
    expect(sample[0].words?.[0].text).toBe("hello")
  })
})
