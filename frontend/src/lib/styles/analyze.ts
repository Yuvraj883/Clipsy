import { readFile, rm } from "node:fs/promises"
import path from "node:path"

import type { Job, PrismaClient } from "@prisma/client"

import { claudeConfigured, claudeStructured, type ClaudeContent } from "../ai/claude"
import { nvidiaConfigured, nvidiaStructured, type NvidiaContentPart } from "../ai/nvidia"
import { aiModelName, aiProvider } from "../ai/provider"
import { buildAudioExtractArgs } from "../ffmpeg/commands"
import { runChecked } from "../ffmpeg/exec"
import { probeFile } from "../ffmpeg/probe"
import { detectScenes } from "../ffmpeg/signals"
import { PermanentError } from "../http"
import { log } from "../log"
import { updateJobProgress } from "../queue/store"
import { getSettings } from "../settings/store"
import { storageContext } from "../storage/context"
import { resolveWhisperBinary, resolveWhisperModel, transcribeWav } from "../whisper/whisper"
import { MAX_SAMPLE_SECONDS } from "./store"
import { clipRangeFromSamples, describePace, parseProfile, sanitizeProfile, CAPTION_POSITIONS, LAYOUTS } from "./profile"

const FRAME_POINTS = [0.12, 0.38, 0.62, 0.88]

type SampleFacts = {
  index: number
  filename: string
  durationSec: number
  width: number
  height: number
  cutsPerMinute: number
  frames: { atSec: number; path: string }[]
  transcript: string
}

async function grabFrame(input: string, atSec: number, output: string) {
  await runChecked(
    "ffmpeg",
    ["-y", "-ss", atSec.toFixed(2), "-i", input, "-frames:v", "1", "-vf", "scale='min(720,iw)':-2", "-q:v", "4", output],
    60_000,
  )
  return output
}

/** Any image the user uploaded, re-encoded as a modest JPEG for the model. */
async function normalizeImage(input: string, output: string) {
  await runChecked("ffmpeg", ["-y", "-i", input, "-frames:v", "1", "-vf", "scale='min(1080,iw)':-2", "-q:v", "4", output], 60_000)
  return output
}

type VisionPart = { kind: "text"; text: string } | { kind: "image"; base64: string }

async function jpegPart(file: string): Promise<VisionPart> {
  const base64 = (await readFile(file)).toString("base64")
  return { kind: "image", base64 }
}

function toClaudeContent(parts: VisionPart[]): ClaudeContent[] {
  return parts.map((part) =>
    part.kind === "text"
      ? { type: "text", text: part.text }
      : { type: "image", source: { type: "base64", media_type: "image/jpeg", data: part.base64 } },
  )
}

function toNvidiaContent(parts: VisionPart[]): NvidiaContentPart[] {
  return parts.map((part) =>
    part.kind === "text"
      ? { type: "text", text: part.text }
      : { type: "image_url", image_url: { url: `data:image/jpeg;base64,${part.base64}` } },
  )
}

const colorField = { type: "string", description: "Hex colour like #FFFFFF" }

const ANALYSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "brief", "titleStyle", "layout", "captions", "hook"],
  properties: {
    summary: { type: "string", description: "One short line describing the look, under 120 characters." },
    brief: {
      type: "string",
      description:
        "Instructions for picking moments from a long video so the Shorts feel like these samples: what kind of moments, tone, pacing, where the hook lands. Under 600 characters.",
    },
    titleStyle: { type: "string", description: "How titles read in this style (length, case, emoji, punctuation). Under 160 characters." },
    layout: { type: "string", enum: [...LAYOUTS], description: "fill = video fills the frame; blur = full video on a blurred copy; smart = cropped toward the action." },
    captions: {
      type: "object",
      additionalProperties: false,
      required: ["enabled", "font", "sizePx", "bold", "color", "highlightColor", "outlineColor", "outlineWidth", "box", "boxColor", "position", "uppercase", "wordsPerLine"],
      properties: {
        enabled: { type: "boolean" },
        font: { type: "string", description: "Closest of: Arial, Arial Black, Impact, Helvetica, Montserrat, Bebas Neue, Komika Axis." },
        sizePx: { type: "integer", description: "Text height on a 1080×1920 frame, 40–120." },
        bold: { type: "boolean" },
        color: colorField,
        highlightColor: { type: "string", description: "Colour of the word being spoken, or empty string if words aren't highlighted." },
        outlineColor: colorField,
        outlineWidth: { type: "integer", description: "0–12 pixels." },
        box: { type: "boolean", description: "True when captions sit on a solid box." },
        boxColor: colorField,
        position: { type: "string", enum: [...CAPTION_POSITIONS] },
        uppercase: { type: "boolean" },
        wordsPerLine: { type: "integer", description: "Words shown at once, 1–6." },
      },
    },
    hook: {
      type: "object",
      additionalProperties: false,
      required: ["enabled", "seconds", "color", "boxColor"],
      properties: {
        enabled: { type: "boolean", description: "True when a title or hook text sits at the top for the first seconds." },
        seconds: { type: "number" },
        color: colorField,
        boxColor: colorField,
      },
    },
  },
} as const

const SYSTEM =
  "You are a short-form video editor. You study a creator's own sample Shorts and brand images and describe their editing style precisely, so new clips can be edited the same way. Describe only what you can see or what the measurements say. Answer with the requested JSON only."

export async function runAnalyzeStyle(db: PrismaClient, job: Job) {
  const { styleId } = JSON.parse(job.payloadJson || "{}") as { styleId?: string }
  const style = styleId ? await db.style.findUnique({ where: { id: styleId }, include: { assets: true } }) : null
  if (!style) throw new PermanentError("The style is gone.")
  const samples = style.assets.filter((asset) => asset.kind === "sample")
  const references = style.assets.filter((asset) => asset.kind === "reference")
  if (samples.length === 0 && references.length === 0) {
    throw new PermanentError("Add at least one sample Short or reference image, then analyze again.")
  }
  await db.style.update({ where: { id: style.id }, data: { status: "analyzing", error: "" } })
  const { local, store } = await storageContext(db)
  const settings = await getSettings(db, style.userId)
  const scratch: string[] = []
  const notes: string[] = []
  try {
    const facts: SampleFacts[] = []
    for (const [index, sample] of samples.entries()) {
      await updateJobProgress(db, job.id, 10 + Math.round((index / Math.max(1, samples.length)) * 50), `Measuring sample ${index + 1} of ${samples.length}`)
      const file = await store.fetchToFile(sample.key, local.cache)
      const info = await probeFile(file)
      const duration = info.durationSec
      await db.styleAsset.update({ where: { id: sample.id }, data: { durationSec: duration, width: info.width, height: info.height } })
      // Long uploads (possible with remote storage) are measured over their first minutes only.
      const measured = Math.min(duration, MAX_SAMPLE_SECONDS)
      const cuts = measured > 0 ? await detectScenes(file, 0, measured).catch(() => []) : []
      const frames: SampleFacts["frames"] = []
      for (const point of FRAME_POINTS) {
        const at = Math.max(0, duration * point)
        const out = path.join(local.tmp, `style-${sample.id}-${Math.round(point * 100)}.jpg`)
        scratch.push(out)
        try {
          frames.push({ atSec: at, path: await grabFrame(file, at, out) })
        } catch {
          // A frame that can't be read is skipped; the rest still help.
        }
      }
      let transcript = ""
      if (info.hasAudio && duration > 0) {
        const wav = path.join(local.tmp, `style-${sample.id}.wav`)
        const base = path.join(local.tmp, `style-${sample.id}-whisper`)
        scratch.push(wav, `${base}.json`)
        try {
          await runChecked("ffmpeg", buildAudioExtractArgs(file, wav), 5 * 60 * 1000)
          const segments = await transcribeWav({
            binary: resolveWhisperBinary(settings.whisperBinaryPath),
            model: resolveWhisperModel(settings.whisperModelPath),
            wav,
            outputBase: base,
            threads: settings.whisperThreads,
            timeoutMs: 10 * 60 * 1000,
          })
          transcript = segments.map((segment) => segment.text.trim()).join(" ").slice(0, 1200)
        } catch {
          // Speech helps the brief but isn't required.
        }
      }
      facts.push({
        index: index + 1,
        filename: sample.filename,
        durationSec: duration,
        width: info.width,
        height: info.height,
        cutsPerMinute: measured > 0 ? (cuts.length / measured) * 60 : 0,
        frames,
        transcript,
      })
    }

    const current = parseProfile(style.profileJson)
    const range = clipRangeFromSamples(facts.map((fact) => fact.durationSec))
    const pace = facts.length ? facts.reduce((sum, fact) => sum + fact.cutsPerMinute, 0) / facts.length : 0
    if (range) notes.push(`Samples run ${facts.map((fact) => `${Math.round(fact.durationSec)}s`).join(", ")}, so clips will be ${range.minSec}–${range.maxSec}s.`)
    if (facts.length) notes.push(`Editing pace: ${describePace(pace)}.`)
    const vertical = facts.filter((fact) => fact.height > fact.width).length
    if (facts.length && vertical < facts.length) notes.push(`${facts.length - vertical} sample(s) aren't vertical; Shorts are 9:16.`)

    let learned: Record<string, unknown> = {}
    const provider = aiProvider()
    const useNvidia = provider === "nvidia" && nvidiaConfigured()
    const useClaude = !useNvidia && claudeConfigured()
    if (useNvidia || useClaude) {
      await updateJobProgress(db, job.id, 70, useNvidia ? `Studying the look with ${aiModelName()}` : "Studying the look with Claude")
      const parts: VisionPart[] = [
        {
          kind: "text",
          text: [
            `Style name: ${style.name}`,
            facts.length
              ? `Measured from ${facts.length} sample Short(s): ${facts
                  .map((fact) => `sample ${fact.index} is ${fact.durationSec.toFixed(1)}s, ${fact.width}×${fact.height}, ${fact.cutsPerMinute.toFixed(1)} cuts per minute`)
                  .join("; ")}.`
              : "No sample videos, only reference images.",
            "Frames from each sample follow, then any reference images the creator added (screenshots of captions, thumbnails, brand look).",
          ].join("\n"),
        },
      ]
      for (const fact of facts) {
        if (fact.transcript) parts.push({ kind: "text", text: `Speech in sample ${fact.index}: ${fact.transcript}` })
        for (const frame of fact.frames) {
          parts.push({ kind: "text", text: `Sample ${fact.index}, frame at ${frame.atSec.toFixed(1)}s:` })
          parts.push(await jpegPart(frame.path))
        }
      }
      for (const [index, reference] of references.entries()) {
        const file = await store.fetchToFile(reference.key, local.cache)
        const out = path.join(local.tmp, `style-ref-${reference.id}.jpg`)
        scratch.push(out)
        try {
          await normalizeImage(file, out)
          parts.push({ kind: "text", text: `Reference image ${index + 1} (${reference.filename}):` })
          parts.push(await jpegPart(out))
        } catch {
          notes.push(`Couldn't read ${reference.filename}.`)
        }
      }
      parts.push({
        kind: "text",
        text: "Describe this style so new Shorts cut from long gameplay or stream footage match it. If captions aren't visible, set captions.enabled to false. If you can't tell a value, use a sensible choice for this look.",
      })
      const schema = ANALYSIS_SCHEMA as unknown as Record<string, unknown>
      learned = (useNvidia
        ? await nvidiaStructured({ system: SYSTEM, content: toNvidiaContent(parts), schema })
        : await claudeStructured({ system: SYSTEM, content: toClaudeContent(parts), schema })) as Record<string, unknown>
      notes.push(
        `Caption look, layout and moment brief were read from your samples by ${useNvidia ? aiModelName() : "Claude"}. Adjust anything below.`,
      )
    } else {
      notes.push(
        "Only length and pace were measured. To read the caption look and write a moment brief from your samples, set NVIDIA_API_KEY (AI_PROVIDER=nvidia) or ANTHROPIC_API_KEY on the server and analyze again. Until then, set the look by hand below.",
      )
    }

    // Keep what the creator chose by hand that analysis can't know: files and logo placement.
    const profile = sanitizeProfile(
      {
        ...learned,
        clip: range ?? current.clip,
        logo: current.logo,
        logoAssetId: current.logoAssetId,
        overlayAssetId: current.overlayAssetId,
        fontAssetId: current.fontAssetId,
        ...(current.fontAssetId && typeof learned.captions === "object"
          ? { captions: { ...(learned.captions as object), font: current.captions.font } }
          : {}),
      },
      current,
    )
    await db.style.update({
      where: { id: style.id },
      data: { profileJson: JSON.stringify(profile), status: "ready", error: "", notes: notes.join("\n"), analyzedAt: new Date() },
    })
    return { styleId: style.id, samples: facts.length, references: references.length, ai: Object.keys(learned).length > 0 }
  } catch (error) {
    log("warn", "style analysis failed", { styleId: style.id, message: error instanceof Error ? error.message : String(error) })
    throw error
  } finally {
    await Promise.all(scratch.map((file) => rm(file, { force: true })))
  }
}
