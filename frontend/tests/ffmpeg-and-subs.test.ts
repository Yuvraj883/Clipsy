import { describe, expect, it } from "vitest"

import { buildAudioExtractArgs, buildRenderArgs, computeCoverCrop, resolveEncoder } from "../src/lib/ffmpeg/commands"
import { parseCrop, parseRmsDb, parseSceneTimes } from "../src/lib/ffmpeg/signals"
import { assTime, buildAss, chunkCaptionWords, wordsForClip } from "../src/lib/subtitles/ass"
import {
  buildFormatSelector,
  buildLiveStatusArgs,
  buildYtDlpArgs,
  bytesNeededForDownload,
  downloadFailureMessage,
  heightFitsDisk,
  parseProbeOutput,
  stripImpersonate,
} from "../src/lib/import/ytdlp"
import type { Segment } from "../src/lib/highlights/types"

describe("ffmpeg command builder", () => {
  const base = {
    input: "/videos/source.mp4",
    output: "/videos/out.mp4",
    start: 12.5,
    end: 36.5,
    crf: 23,
    preset: "veryfast",
    hasAudio: true,
  }

  it("builds a blurred 1080x1920 libx264 command without a shell string", () => {
    const args = buildRenderArgs({ ...base, mode: "blur", encoder: "libx264" })
    expect(Array.isArray(args)).toBe(true)
    expect(args).toContain("libx264")
    expect(args).toContain("23")
    expect(args).toContain("veryfast")
    const filter = args[args.indexOf("-filter_complex") + 1]
    expect(filter).toContain("boxblur")
    expect(filter).toContain("1080:1920")
    expect(filter).not.toContain("h264_videotoolbox")
    expect(args).toContain("aac")
  })

  it("uses videotoolbox bitrate instead of libx264 when asked", () => {
    const args = buildRenderArgs({ ...base, mode: "center", encoder: "h264_videotoolbox" })
    expect(args).toContain("h264_videotoolbox")
    expect(args).not.toContain("libx264")
    expect(args).toContain("-b:v")
  })

  it("center-crops and can burn an ass file", () => {
    const args = buildRenderArgs({
      ...base,
      mode: "center",
      encoder: "libx264",
      subtitlesPath: "/tmp/cleepsy/clip.ass",
    })
    const filter = args[args.indexOf("-filter_complex") + 1]
    expect(filter).toContain("crop=1080:1920")
    expect(filter).toContain("ass='/tmp/cleepsy/clip.ass'")
  })

  it("smart-crops around a detected region", () => {
    const crop = computeCoverCrop(1920, 1080, { x: 200, y: 100, w: 400, h: 300 })
    expect(crop.w / crop.h).toBeCloseTo(9 / 16, 1)
    expect(crop.x % 2).toBe(0)
    expect(crop.y % 2).toBe(0)
    const args = buildRenderArgs({ ...base, mode: "smart", encoder: "libx264", smartCrop: crop })
    expect(args.join(" ")).toContain(`crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`)
  })

  it("falls back to center when the detected area is almost the whole frame", () => {
    const crop = computeCoverCrop(1280, 720, { x: 0, y: 0, w: 1280, h: 720 })
    const centered = computeCoverCrop(1280, 720, null)
    expect(crop).toEqual(centered)
  })

  it("extracts 16 kHz mono pcm and chooses the Mac encoder only on darwin", () => {
    expect(buildAudioExtractArgs("in.mp4", "out.wav")).toEqual([
      "-y", "-i", "in.mp4", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "out.wav",
    ])
    expect(resolveEncoder("auto", "darwin")).toBe("h264_videotoolbox")
    expect(resolveEncoder("auto", "linux")).toBe("libx264")
    expect(resolveEncoder("libx264", "darwin")).toBe("libx264")
  })

  it("parses ffmpeg signal logs", () => {
    expect(parseRmsDb("RMS level dB: -21.073726\nRMS level dB: -18.5")).toBe(-18.5)
    expect(parseCrop("crop=320:180:0:0\ncrop=1264:720:8:0")).toEqual({ w: 1264, h: 720, x: 8, y: 0 })
    expect(parseSceneTimes("pts_time:1.25\npts_time:4", 10)).toEqual([11.25, 14])
  })
})

describe("yt-dlp args", () => {
  it("never asks for browser cookies or unplayable formats", () => {
    const args = buildYtDlpArgs("https://www.youtube.com/watch?v=abc", "/tmp/out.mp4")
    expect(args).toContain("--no-playlist")
    expect(args).toContain("--impersonate")
    expect(args).toContain("chrome")
    expect(args.join(" ")).toContain("height<=1080")
    expect(args.join(" ")).not.toMatch(/cookies|unplayable/i)
    expect(buildLiveStatusArgs("https://youtu.be/abc")).toContain("--impersonate")
    expect(stripImpersonate(args).join(" ")).not.toMatch(/impersonate|chrome/)
  })

  it("caps format height and estimates disk headroom", () => {
    expect(buildFormatSelector(360)).toContain("height<=360")
    expect(bytesNeededForDownload(5 * 1024 ** 3)).toBe(15 * 1024 ** 3)
    expect(heightFitsDisk(5 * 1024 ** 3, 21 * 1024 ** 3)).toBe(true)
    expect(heightFitsDisk(31 * 1024 ** 3, 21 * 1024 ** 3)).toBe(false)
    const probe = parseProbeOutput(
      "GTA 6 Walkthrough\tnot_live\t104381\t360\t5582425356\n",
    )
    expect(probe).toMatchObject({ liveStatus: "not_live", durationSec: 104381, height: 360, filesizeBytes: 5582425356 })
    expect(downloadFailureMessage("Sign in to confirm you’re not a bot")).toMatch(/bot check/i)
    expect(downloadFailureMessage()).not.toMatch(/bot check/i)
  })
})

describe("ASS captions", () => {
  const segments: Segment[] = [
    {
      start: 10,
      end: 14,
      text: "what a finish folks",
      words: [
        { start: 10, end: 10.4, text: "what" },
        { start: 10.4, end: 10.7, text: "a" },
        { start: 10.7, end: 11.2, text: "finish" },
        { start: 11.2, end: 12, text: "{folks}" },
      ],
    },
  ]

  it("builds 2-4 word cues relative to the clip", () => {
    const words = wordsForClip(segments, 10, 14)
    expect(words[0].start).toBe(0)
    const groups = chunkCaptionWords(words)
    expect(groups.every((group) => group.length >= 1 && group.length <= 4)).toBe(true)
    const ass = buildAss(segments, 10, 14)
    expect(ass).toContain("Dialogue: 0,0:00:00.00,")
    expect(ass).toContain("WHAT A FINISH")
    expect(ass).toContain("\\{FOLKS\\}")
    expect(ass).toContain("Bold")
    expect(ass).toContain(",-1,")
    expect(ass).toContain("Arial")
    expect(assTime(65.2)).toBe("0:01:05.20")
  })
})
