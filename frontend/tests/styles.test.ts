import { existsSync, readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"

import { buildRenderArgs, buildVideoFilter } from "../src/lib/ffmpeg/commands"
import { buildHighlightPrompt } from "../src/lib/highlights/prompt"
import type { BlobStore } from "../src/lib/storage/blob"
import { styleAssetKey } from "../src/lib/storage/blob"
import { fontFamilyName } from "../src/lib/styles/font"
import { assColor, clipRangeFromSamples, DEFAULT_PROFILE, describePace, parseProfile, sanitizeProfile } from "../src/lib/styles/profile"
import { createStyle, deleteAsset, deleteStyleAndFiles, styleForNewVideo, updateStyle } from "../src/lib/styles/store"
import { buildAss } from "../src/lib/subtitles/ass"
import { tempDb } from "./helpers/db"

const segments = [
  {
    start: 10,
    end: 14,
    text: "what a finish that was",
    words: [
      { start: 10.1, end: 10.5, text: "what" },
      { start: 10.5, end: 10.8, text: "a" },
      { start: 10.8, end: 11.4, text: "finish" },
      { start: 11.4, end: 11.8, text: "that" },
      { start: 11.8, end: 12.3, text: "was" },
    ],
  },
]

describe("style profile", () => {
  it("fills defaults and clamps everything a user or the model could get wrong", () => {
    expect(sanitizeProfile({})).toEqual(DEFAULT_PROFILE)
    const profile = sanitizeProfile({
      clip: { minSec: 2, maxSec: 3 },
      layout: "sideways",
      captions: { sizePx: 999, color: "#abc", highlightColor: "nope", font: "Bad,Font{\\}", position: "left", wordsPerLine: 0 },
      hook: { enabled: true, seconds: 60 },
      logo: { widthPct: 500, opacity: -1, position: "middle" },
      logoAssetId: "../../etc/passwd",
      brief: "x".repeat(2000),
    })
    expect(profile.clip).toEqual({ minSec: 5, maxSec: 10 })
    expect(profile.layout).toBe("fill")
    expect(profile.captions.sizePx).toBe(140)
    expect(profile.captions.color).toBe("#AABBCC")
    expect(profile.captions.highlightColor).toBe("")
    expect(profile.captions.font).toBe("BadFont")
    expect(profile.captions.position).toBe("bottom")
    expect(profile.captions.wordsPerLine).toBe(1)
    expect(profile.hook.seconds).toBe(10)
    expect(profile.logo).toEqual({ position: "top-right", widthPct: 60, opacity: 0.1 })
    expect(profile.logoAssetId).toBeNull()
    expect(profile.brief.length).toBe(800)
    expect(parseProfile("not json")).toEqual(DEFAULT_PROFILE)
  })

  it("keeps a highlight colour an analysis or user sets, and clears it on empty", () => {
    expect(sanitizeProfile({ captions: { highlightColor: "#ffd400" } }).captions.highlightColor).toBe("#FFD400")
    const base = sanitizeProfile({ captions: { highlightColor: "#FFD400" } })
    expect(sanitizeProfile({ captions: { highlightColor: "" } }, base).captions.highlightColor).toBe("")
    expect(sanitizeProfile({ captions: { size: 1 } }, base).captions.highlightColor).toBe("#FFD400")
  })

  it("converts colours to ASS and derives clip length and pace from samples", () => {
    expect(assColor("#FF8800")).toBe("&H000088FF")
    expect(assColor("#000000", 100)).toBe("&H64000000")
    expect(clipRangeFromSamples([30, 45])).toEqual({ minSec: 24, maxSec: 52 })
    expect(clipRangeFromSamples([8])).toEqual({ minSec: 6, maxSec: 11 })
    expect(clipRangeFromSamples([])).toBeNull()
    expect(describePace(40)).toMatch(/very fast/)
    expect(describePace(2)).toMatch(/long takes/)
  })
})

describe("styled captions", () => {
  it("renders the original look by default", () => {
    const ass = buildAss(segments, 10, 14)
    expect(ass).toContain("Style: Default,Arial,68,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,5,3,2,72,72,480,1")
    expect(ass).toContain("WHAT A FINISH THAT")
    expect(ass).not.toContain(",Hook,")
  })

  it("highlights the spoken word, draws a box, moves to the top and adds a hook title", () => {
    const captions = { ...DEFAULT_PROFILE.captions, highlightColor: "#FFD400", box: true, boxColor: "#111111", position: "top" as const, uppercase: false, wordsPerLine: 3 }
    const ass = buildAss(segments, 10, 14, {
      captions,
      fontFamily: "Impact",
      hook: { text: "He {really} did it", style: { ...DEFAULT_PROFILE.hook, enabled: true, seconds: 2.5 } },
    })
    const dialogue = ass.split("\n").filter((line) => line.startsWith("Dialogue: 0,"))
    expect(dialogue).toHaveLength(5)
    expect(dialogue[0]).toContain("{\\c&H00D4FF&}{\\fscx108\\fscy108}what{\\fscx100\\fscy100}{\\c&HFFFFFF&} a finish")
    expect(dialogue[2]).toContain("what a {\\c&H00D4FF&}{\\fscx108\\fscy108}finish{\\fscx100\\fscy100}{\\c&HFFFFFF&}")
    expect(ass).toMatch(/Style: Default,Impact,68,&H00FFFFFF,&H000000FF,&H00111111,&H64000000,-1,0,0,0,100,100,0,0,3,14,0,8,72,72,560,1/)
    expect(ass).toContain("Dialogue: 1,0:00:00.00,0:00:02.50,Hook,,0,0,0,,He \\{really\\} did it")
  })

  it("can show only the hook title, with captions off", () => {
    const ass = buildAss(segments, 10, 14, {
      captions: { ...DEFAULT_PROFILE.captions, enabled: false },
      hook: { text: "Title", style: { ...DEFAULT_PROFILE.hook, enabled: true } },
    })
    expect(ass).not.toContain("Dialogue: 0,")
    expect(ass).toContain(",Hook,,0,0,0,,Title")
  })
})

describe("styled render command", () => {
  const base = { input: "/in.mp4", output: "/out.mp4", start: 30, end: 50, encoder: "libx264" as const, crf: 23, preset: "veryfast" }

  it("layers frame, logo and captions in order, with the uploaded font folder", () => {
    const filter = buildVideoFilter({
      mode: "blur",
      subtitlesPath: "/tmp/c.ass",
      overlayPath: "/tmp/frame.png",
      logo: { path: "/tmp/logo.png", widthPct: 20, position: "bottom-left", opacity: 0.8 },
      fontsDir: "/tmp/fonts-1",
    })
    expect(filter).toContain("[1:v]scale=1080:1920,format=rgba[frame]")
    expect(filter).toContain("[base][frame]overlay=0:0[framed]")
    expect(filter).toContain("[2:v]scale=216:-2,format=rgba,colorchannelmixer=aa=0.80[logo]")
    expect(filter).toContain("[framed][logo]overlay=48:H-h-168[branded]")
    expect(filter).toContain("[branded]ass='/tmp/c.ass':fontsdir='/tmp/fonts-1',format=yuv420p[v]")
  })

  it("seeks only the source, adds image inputs after it, and trims in the filter graph", () => {
    const args = buildRenderArgs({ ...base, mode: "center", logo: { path: "/tmp/logo.png", widthPct: 15, position: "top-right", opacity: 1 } })
    const inputs = args.flatMap((arg, index) => (arg === "-i" ? [args[index + 1]] : []))
    expect(inputs).toEqual(["/in.mp4", "/tmp/logo.png"])
    // -ss before the first -i seeks the source only; the logo is a still and must not be seeked.
    const seekAt = args.indexOf("-ss")
    expect(args[seekAt + 2]).toBe("-i")
    expect(args[seekAt + 3]).toBe("/in.mp4")
    expect(args.lastIndexOf("-ss")).toBe(seekAt)
    const logoAt = args.indexOf("/tmp/logo.png")
    expect(logoAt).toBeLessThan(args.indexOf("-t"))
    const filter = args[args.indexOf("-filter_complex") + 1]
    expect(filter).toMatch(/^\[0:v\]trim=start=[\d.]+:duration=[\d.]+,setpts=PTS-STARTPTS\[src\]/)
    expect(filter).toContain("[0:a:0]atrim=")
  })

  it("is unchanged without a style", () => {
    expect(buildVideoFilter({ mode: "center" })).toBe("[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920[base];[base]format=yuv420p[v]")
  })
})

describe("prompt and storage", () => {
  it("passes the style's title guidance to the model", () => {
    const prompt = buildHighlightPrompt({ start: 0, end: 60, segments }, 20, 40, "fails with loud reactions", "lower case, one emoji")
    expect(prompt).toContain("Focus: fails with loud reactions.")
    expect(prompt).toContain("Write titles in this style: lower case, one emoji.")
  })

  it("keys style files under the owner", () => {
    expect(styleAssetKey("user_1", "asset1", ".PNG")).toBe("styles/user_1/asset1.png")
    expect(() => styleAssetKey("../x", "a", "png")).toThrow()
  })
})

/** A minimal sfnt with only a name table, enough for fontFamilyName. */
function fakeFont(family: string, typographic?: string) {
  const records: { id: number; value: string }[] = [{ id: 1, value: family }]
  if (typographic) records.push({ id: 16, value: typographic })
  const strings = records.map((record) => {
    const buffer = Buffer.from(record.value, "utf16le")
    buffer.swap16()
    return buffer
  })
  const nameHeader = 6 + records.length * 12
  const name = Buffer.alloc(nameHeader + strings.reduce((sum, item) => sum + item.length, 0))
  name.writeUInt16BE(0, 0)
  name.writeUInt16BE(records.length, 2)
  name.writeUInt16BE(nameHeader, 4)
  let offset = 0
  records.forEach((record, index) => {
    const at = 6 + index * 12
    name.writeUInt16BE(3, at)
    name.writeUInt16BE(1, at + 2)
    name.writeUInt16BE(0x409, at + 4)
    name.writeUInt16BE(record.id, at + 6)
    name.writeUInt16BE(strings[index].length, at + 8)
    name.writeUInt16BE(offset, at + 10)
    strings[index].copy(name, nameHeader + offset)
    offset += strings[index].length
  })
  const head = Buffer.alloc(12 + 16)
  head.writeUInt32BE(0x00010000, 0)
  head.writeUInt16BE(1, 4)
  head.write("name", 12, "latin1")
  head.writeUInt32BE(28, 20)
  head.writeUInt32BE(name.length, 24)
  return Buffer.concat([head, name])
}

describe("font family", () => {
  it("reads the family, preferring the typographic name", () => {
    expect(fontFamilyName(fakeFont("Inter Bold"))).toBe("Inter Bold")
    expect(fontFamilyName(fakeFont("Inter Bold", "Inter"))).toBe("Inter")
    expect(fontFamilyName(Buffer.from("definitely not a font"))).toBe("")
  })

  it.runIf(existsSync("/System/Library/Fonts/Supplemental/Impact.ttf"))("reads a real font file", () => {
    expect(fontFamilyName(readFileSync("/System/Library/Fonts/Supplemental/Impact.ttf"))).toBe("Impact")
  })
})

function memoryStore(): BlobStore & { deleted: string[] } {
  const deleted: string[] = []
  return {
    kind: "local",
    deleted,
    putFile: async () => undefined,
    putStream: async () => undefined,
    fetchToFile: async (key) => `/cache/${key}`,
    exists: async () => true,
    delete: async (key) => {
      deleted.push(key)
    },
    signedUrl: async () => null,
    localPath: () => null,
  }
}

describe("styles in the database", () => {
  it("keeps one default, checks ownership, and picks the style for new videos", async () => {
    const { db, close, user } = await tempDb()
    try {
      const alice = await user()
      const bob = await user()
      const first = await createStyle(db, alice.id, "  Loud fails ")
      const second = await createStyle(db, alice.id, "")
      expect(first.name).toBe("Loud fails")
      expect(first.isDefault).toBe(true)
      expect(second.isDefault).toBe(false)
      expect(second.name).toBe("Style 2")

      await updateStyle(db, alice.id, second.id, { isDefault: true })
      const defaults = await db.style.findMany({ where: { userId: alice.id, isDefault: true } })
      expect(defaults.map((style) => style.id)).toEqual([second.id])

      await expect(updateStyle(db, bob.id, first.id, { name: "mine now" })).rejects.toMatchObject({ status: 404 })
      expect(await styleForNewVideo(db, alice.id, undefined)).toBe(second.id)
      expect(await styleForNewVideo(db, alice.id, first.id)).toBe(first.id)
      expect(await styleForNewVideo(db, alice.id, "none")).toBeNull()
      await expect(styleForNewVideo(db, bob.id, first.id)).rejects.toMatchObject({ status: 400 })
      expect(await styleForNewVideo(db, bob.id, undefined)).toBeNull()

      // Profile asset references only stick when they're this style's files of that kind.
      const logo = await db.styleAsset.create({ data: { styleId: first.id, userId: alice.id, kind: "logo", key: `styles/${alice.id}/logo1.png`, filename: "logo.png" } })
      const foreign = await db.styleAsset.create({ data: { styleId: second.id, userId: alice.id, kind: "logo", key: `styles/${alice.id}/logo2.png`, filename: "other.png" } })
      const updated = await updateStyle(db, alice.id, first.id, { profile: { logoAssetId: logo.id, overlayAssetId: foreign.id, captions: { sizePx: 90 } } })
      const profile = parseProfile(updated.profileJson)
      expect(profile.logoAssetId).toBe(logo.id)
      expect(profile.overlayAssetId).toBeNull()
      expect(profile.captions.sizePx).toBe(90)

      const store = memoryStore()
      await deleteAsset(db, alice.id, first.id, logo.id, store)
      expect(parseProfile((await db.style.findUniqueOrThrow({ where: { id: first.id } })).profileJson).logoAssetId).toBeNull()
      expect(store.deleted).toEqual([logo.key])

      // Deleting the default hands the role to the remaining style and removes its files.
      await deleteStyleAndFiles(db, alice.id, second.id, store)
      expect(store.deleted).toContain(foreign.key)
      expect((await db.style.findUniqueOrThrow({ where: { id: first.id } })).isDefault).toBe(true)
    } finally {
      await close()
    }
  })
})
