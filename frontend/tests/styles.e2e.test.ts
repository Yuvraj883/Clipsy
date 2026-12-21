import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { runChecked } from "../src/lib/ffmpeg/exec"
import { probeFile } from "../src/lib/ffmpeg/probe"
import { renderShort } from "../src/lib/ffmpeg/render"
import type { Segment } from "../src/lib/highlights/types"
import { enqueueJob } from "../src/lib/queue/store"
import { styleAssetKey } from "../src/lib/storage/blob"
import { storageContext } from "../src/lib/storage/context"
import { runAnalyzeStyle } from "../src/lib/styles/analyze"
import { fontFamilyName } from "../src/lib/styles/font"
import { clipRangeFromSamples, parseProfile } from "../src/lib/styles/profile"
import { createStyle, loadRenderStyle, updateStyle } from "../src/lib/styles/store"
import { tempDb } from "./helpers/db"

const IMPACT = "/System/Library/Fonts/Supplemental/Impact.ttf"

const segments: Segment[] = [
  {
    start: 1,
    end: 5,
    text: "no way he made that jump",
    words: [
      { start: 1.0, end: 1.4, text: "no" },
      { start: 1.4, end: 1.8, text: "way" },
      { start: 1.8, end: 2.2, text: "he" },
      { start: 2.2, end: 2.8, text: "made" },
      { start: 2.8, end: 3.2, text: "that" },
      { start: 3.2, end: 4.0, text: "jump" },
    ],
  },
]

let dir = ""
const savedEnv = { STORAGE_DIR: process.env.STORAGE_DIR, STORAGE_DRIVER: process.env.STORAGE_DRIVER, key: process.env.ANTHROPIC_API_KEY, provider: process.env.AI_PROVIDER }

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "cleepsy-style-e2e-"))
  process.env.STORAGE_DIR = path.join(dir, "library")
  process.env.STORAGE_DRIVER = "local"
  // Measured-only analysis: no model calls from tests.
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.AI_PROVIDER
})

afterAll(async () => {
  for (const [name, value] of Object.entries({ STORAGE_DIR: savedEnv.STORAGE_DIR, STORAGE_DRIVER: savedEnv.STORAGE_DRIVER, ANTHROPIC_API_KEY: savedEnv.key, AI_PROVIDER: savedEnv.provider })) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  if (dir) await rm(dir, { recursive: true, force: true })
})

const ff = (args: string[]) => runChecked("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args], 120_000)

/** RGB of one pixel of a frame. */
function pixel(file: string, atSec: number, x: number, y: number): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-ss", String(atSec), "-i", file,
      "-frames:v", "1", "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-f", "rawvideo", "pipe:1",
    ])
    const chunks: Buffer[] = []
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk))
    child.on("error", reject)
    child.on("close", (code) => {
      const bytes = Buffer.concat(chunks)
      if (code !== 0 || bytes.length < 3) reject(new Error(`ffmpeg pixel read failed (${code})`))
      else resolve([bytes[0], bytes[1], bytes[2]])
    })
  })
}

describe("styles end to end", () => {
  it("measures a sample Short, then renders a clip with its frame, logo, font, hook and captions", async () => {
    const { db, close, user } = await tempDb()
    try {
      const owner = await user()
      const style = await createStyle(db, owner.id, "Test look")
      const { store, local } = await storageContext(db)

      // A 10-second vertical sample with three hard cuts, no audio.
      const sample = path.join(dir, "sample.mp4")
      await ff([
        "-f", "lavfi", "-i", "color=c=red:s=1080x1920:r=30:d=2.5",
        "-f", "lavfi", "-i", "color=c=green:s=1080x1920:r=30:d=2.5",
        "-f", "lavfi", "-i", "color=c=blue:s=1080x1920:r=30:d=2.5",
        "-f", "lavfi", "-i", "color=c=white:s=1080x1920:r=30:d=2.5",
        "-filter_complex", "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v]",
        "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", sample,
      ])
      // A solid magenta logo and a frame overlay that's a yellow bar at the top, clear elsewhere.
      const logo = path.join(dir, "logo.png")
      await ff(["-f", "lavfi", "-i", "color=c=0xFF00FF:s=200x100", "-frames:v", "1", logo])
      const overlay = path.join(dir, "frame.png")
      await ff([
        "-f", "lavfi", "-i", "color=c=yellow:s=1080x60,format=rgba",
        "-vf", "pad=1080:1920:0:0:color=black@0",
        "-frames:v", "1", overlay,
      ])

      const add = async (kind: string, file: string, ext: string, contentType: string, extra: Record<string, unknown> = {}) => {
        const asset = await db.styleAsset.create({ data: { styleId: style.id, userId: owner.id, kind, key: "", filename: path.basename(file), contentType, ...extra } })
        const key = styleAssetKey(owner.id, asset.id, ext)
        await store.putFile(key, file, contentType)
        return db.styleAsset.update({ where: { id: asset.id }, data: { key } })
      }
      await add("sample", sample, "mp4", "video/mp4")
      const logoAsset = await add("logo", logo, "png", "image/png")
      const overlayAsset = await add("overlay", overlay, "png", "image/png")
      let fontAssetId: string | null = null
      let fontFamily = "Arial"
      if (existsSync(IMPACT)) {
        const fontCopy = path.join(dir, "Impact.ttf")
        await copyFile(IMPACT, fontCopy)
        fontFamily = fontFamilyName(await readFile(fontCopy))
        fontAssetId = (await add("font", fontCopy, "ttf", "font/ttf", { fontFamily })).id
      }

      const { job } = await enqueueJob(db, { type: "analyze_style", userId: owner.id, payload: { styleId: style.id } })
      const result = await runAnalyzeStyle(db, job)
      expect(result).toMatchObject({ samples: 1, ai: false })
      const analyzed = await db.style.findUniqueOrThrow({ where: { id: style.id }, include: { assets: true } })
      expect(analyzed.status).toBe("ready")
      const measured = analyzed.assets.find((asset) => asset.kind === "sample")?.durationSec ?? 0
      const range = clipRangeFromSamples([measured])!
      expect(parseProfile(analyzed.profileJson).clip).toEqual(range)
      expect(range.minSec).toBe(8)
      expect(analyzed.notes).toContain(`so clips will be ${range.minSec}–${range.maxSec}s`)
      expect(analyzed.notes).toMatch(/ANTHROPIC_API_KEY/)
      expect(analyzed.assets.find((asset) => asset.kind === "sample")?.durationSec).toBeCloseTo(10, 0)

      await updateStyle(db, owner.id, style.id, {
        profile: {
          logoAssetId: logoAsset.id,
          overlayAssetId: overlayAsset.id,
          fontAssetId,
          logo: { position: "top-right", widthPct: 20, opacity: 1 },
          captions: { font: fontFamily, highlightColor: "#FFD400", box: true, boxColor: "#000000", position: "middle" },
          hook: { enabled: true, seconds: 3 },
        },
      })

      // A gray landscape source so frame, logo and captions are easy to tell apart.
      const source = path.join(dir, "source.mp4")
      await ff([
        "-f", "lavfi", "-i", "color=c=0x808080:s=1280x720:r=30:d=8",
        "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:d=8",
        "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", source,
      ])
      const renderStyle = await loadRenderStyle(db, style.id, store, local, "clip1")
      expect(renderStyle).not.toBeNull()
      const profile = renderStyle!.profile
      const output = path.join(dir, "out.mp4")
      try {
        const rendered = await renderShort({
          sourcePath: source,
          outputPath: output,
          start: 0.5,
          end: 6.5,
          mode: "center",
          encoder: "libx264",
          crf: 23,
          preset: "veryfast",
          segments,
          subtitles: profile.captions.enabled,
          subtitlePath: path.join(dir, "clip1.ass"),
          captionOptions: { captions: profile.captions, fontFamily: renderStyle!.fontFamily, hook: { text: "He tried 40 times", style: profile.hook } },
          overlayPath: renderStyle!.overlayPath,
          logo: renderStyle!.logoPath ? { path: renderStyle!.logoPath, ...profile.logo } : undefined,
          fontsDir: renderStyle!.fontsDir,
        })
        expect(rendered).toMatchObject({ width: 1080, height: 1920 })
        expect(rendered.durationSec).toBeCloseTo(6, 0)
      } finally {
        await renderStyle!.cleanup()
      }

      const probe = await probeFile(output)
      expect(probe.hasAudio).toBe(true)
      // Frame overlay: yellow bar across the top.
      const [r, g, b] = await pixel(output, 1, 540, 20)
      expect(r).toBeGreaterThan(200)
      expect(g).toBeGreaterThan(200)
      expect(b).toBeLessThan(70)
      // Logo: magenta, top right (216 wide, 48px from the right, 120px down).
      const [lr, lg, lb] = await pixel(output, 1, 1080 - 48 - 100, 120 + 50)
      expect(lr).toBeGreaterThan(200)
      expect(lg).toBeLessThan(70)
      expect(lb).toBeGreaterThan(200)
      // The middle of the frame is untouched gray outside the caption box.
      const [mr] = await pixel(output, 1, 20, 1300)
      expect(Math.abs(mr - 128)).toBeLessThan(20)
      // The black caption box sits mid-frame while words are on screen (~1.5s into the clip).
      const [cr, cg, cb] = await pixel(output, 1.5, 540, 960)
      expect(Math.max(cr, cg, cb)).toBeLessThan(255)
      expect(cr === 128 && cg === 128 && cb === 128).toBe(false)
    } finally {
      await close()
    }
  }, 240_000)
})
