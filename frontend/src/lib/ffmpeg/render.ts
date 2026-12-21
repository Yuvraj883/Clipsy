import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

import { buildAss, type AssOptions } from "../subtitles/ass"
import type { Segment } from "../highlights/types"
import { buildRenderArgs, computeCoverCrop, type CropMode, type EncoderName, type RenderRequest } from "./commands"
import { runChecked } from "./exec"
import { probeFile } from "./probe"
import { detectContentCrop } from "./signals"
import { DEFAULT_PROFILE, type EditStyle } from "../styles/profile"
import { fromRanges, planEdit, type EditPlan } from "../edit/plan"

export async function renderShort(input: {
  sourcePath: string
  outputPath: string
  start: number
  end: number
  mode: CropMode
  encoder: EncoderName
  crf: number
  preset: string
  segments?: Segment[]
  subtitles: boolean
  subtitlePath?: string
  /** Caption look and hook title from a style. */
  captionOptions?: AssOptions
  overlayPath?: string
  logo?: RenderRequest["logo"]
  fontsDir?: string
  /** The editing pass; without it the clip is one straight cut. */
  edit?: EditStyle
}): Promise<{ outputPath: string; durationSec: number; width: number; height: number; videoCodec: string; audioCodec: string }> {
  await mkdir(path.dirname(input.outputPath), { recursive: true })
  const source = await probeFile(input.sourcePath)
  let smartCrop = null
  if (input.mode === "smart" && source.width > 0 && source.height > 0) {
    const detected = await detectContentCrop(input.sourcePath, input.start, input.end)
    smartCrop = computeCoverCrop(source.width, source.height, detected)
  }
  const fps = source.fps > 0 ? source.fps : 30
  let plan: EditPlan | null = null
  if (input.edit && (input.edit.tightenPauses || input.edit.removeFillers || input.edit.zoomCuts) && (input.segments?.length ?? 0) > 0) {
    const raw = planEdit(input.segments ?? [], input.start, input.end, {
      maxPauseSec: input.edit.tightenPauses ? 0.45 : 0,
      removeFillers: input.edit.removeFillers,
      zoom: input.edit.zoomCuts ? input.edit.zoomPct / 100 : 1,
    })
    // On whole frames, so the cut list and the captions agree to the frame.
    const onFrame = (t: number) => Math.round(t * fps) / fps
    const keeps = raw.keeps.map((keep) => ({ ...keep, start: onFrame(keep.start), end: onFrame(keep.end) })).filter((keep) => keep.end > keep.start)
    // A plan that keeps everything at 1× is just the straight cut.
    const changed = keeps.length > 1 || keeps.some((keep) => keep.zoom !== 1)
    if (keeps.length > 0 && changed) plan = fromRanges(keeps)
  }
  let subtitlesPath: string | undefined
  const options = { ...(input.captionOptions ?? {}), ...(plan ? { timeline: plan } : {}) }
  const captionsWanted = input.subtitles && (options.captions?.enabled ?? true) && (input.segments?.length ?? 0) > 0
  const hookWanted = Boolean(options.hook?.style.enabled && options.hook.text.trim())
  if (captionsWanted || hookWanted) {
    subtitlesPath = input.subtitlePath || input.outputPath.replace(/\.mp4$/i, ".ass")
    await mkdir(path.dirname(subtitlesPath), { recursive: true })
    const captions = options.captions ? { ...options.captions, enabled: captionsWanted } : captionsWanted ? undefined : { ...DEFAULT_PROFILE.captions, enabled: false }
    await writeFile(subtitlesPath, buildAss(input.segments ?? [], input.start, input.end, { ...options, captions }), "utf8")
  }
  const args = buildRenderArgs({
    input: input.sourcePath,
    output: input.outputPath,
    start: input.start,
    end: input.end,
    mode: input.mode,
    encoder: input.encoder,
    crf: input.crf,
    preset: input.preset,
    subtitlesPath,
    smartCrop,
    hasAudio: source.hasAudio,
    overlayPath: input.overlayPath,
    logo: input.logo,
    fontsDir: input.fontsDir,
    keeps: plan?.keeps,
    fps,
    normalizeAudio: input.edit?.normalizeAudio ?? false,
  })
  await runChecked("ffmpeg", args, 30 * 60 * 1000)
  const probed = await probeFile(input.outputPath)
  if (probed.width !== 1080 || probed.height !== 1920) {
    throw new Error(`Expected 1080x1920, got ${probed.width}x${probed.height}.`)
  }
  if (probed.videoCodec !== "h264") {
    throw new Error(`Expected H.264 video, got ${probed.videoCodec || "none"}.`)
  }
  if (source.hasAudio && probed.audioCodec !== "aac") {
    throw new Error(`Expected AAC audio, got ${probed.audioCodec || "none"}.`)
  }
  return {
    outputPath: input.outputPath,
    durationSec: probed.durationSec,
    width: probed.width,
    height: probed.height,
    videoCodec: probed.videoCodec,
    audioCodec: probed.audioCodec,
  }
}
