export type CropMode = "center" | "blur" | "smart"
export type EncoderName = "libx264" | "h264_videotoolbox"
export type EncoderPreference = "auto" | EncoderName

export type CropWindow = { x: number; y: number; w: number; h: number }

export type RenderRequest = {
  input: string
  output: string
  start: number
  end: number
  mode: CropMode
  encoder: EncoderName
  crf: number
  preset: string
  subtitlesPath?: string
  smartCrop?: CropWindow | null
  hasAudio?: boolean
  /** Full-frame PNG drawn over the video (a border or frame). */
  overlayPath?: string
  /** Corner logo. */
  logo?: { path: string; widthPct: number; position: "top-left" | "top-right" | "bottom-left" | "bottom-right"; opacity: number }
  /** Folder holding an uploaded caption font, passed to libass. */
  fontsDir?: string
  /** Internal: pre-filter trim offset and duration so ASS captions burn at exact 0-based timestamps. */
  trimStart?: number
  duration?: number
  /**
   * An edit: the source ranges to keep (absolute seconds) with their zoom.
   * Replaces the single start–end trim. See lib/edit/plan.ts.
   */
  keeps?: { start: number; end: number; zoom: number }[]
  /** Source frame rate; the edit runs at it so cuts land on whole frames. */
  fps?: number
  /** Loudness-normalise to -14 LUFS, -1.5 dBTP (the usual Reels/Shorts target). */
  normalizeAudio?: boolean
  /** Internal: keeps relative to the input seek point. */
  relKeeps?: { start: number; end: number; zoom: number }[]
}

const PRESETS = new Set(["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow"])

export function resolveEncoder(preference: EncoderPreference, platform = process.platform): EncoderName {
  if (preference === "libx264" || preference === "h264_videotoolbox") return preference
  return platform === "darwin" ? "h264_videotoolbox" : "libx264"
}

export function videotoolboxBitrate(crf: number): string {
  const clamped = Math.min(32, Math.max(16, crf))
  const mbps = Math.round(14 - (clamped - 18) * 0.55)
  return `${Math.min(16, Math.max(4, mbps))}M`
}

export function evenDim(n: number): number {
  const floored = Math.floor(Math.max(0, n))
  return Math.max(2, floored - (floored % 2))
}

export function evenPos(n: number): number {
  const floored = Math.floor(Math.max(0, n))
  return floored - (floored % 2)
}

export function computeCoverCrop(
  srcW: number,
  srcH: number,
  focus: CropWindow | null | undefined,
): CropWindow {
  const aspect = 9 / 16
  let cropW: number
  let cropH: number
  if (srcW / Math.max(1, srcH) > aspect) {
    cropH = evenDim(srcH)
    cropW = evenDim(cropH * aspect)
  } else {
    cropW = evenDim(srcW)
    cropH = evenDim(cropW / aspect)
  }
  cropW = Math.min(cropW, evenDim(srcW))
  cropH = Math.min(cropH, evenDim(srcH))
  let cx = srcW / 2
  let cy = srcH / 2
  if (focus && focus.w > 0 && focus.h > 0) {
    const coverage = (focus.w * focus.h) / (srcW * srcH)
    if (coverage < 0.92) {
      cx = focus.x + focus.w / 2
      cy = focus.y + focus.h / 2
    }
  }
  let x = evenPos(cx - cropW / 2)
  let y = evenPos(cy - cropH / 2)
  if (x + cropW > srcW) x = evenPos(srcW - cropW)
  if (y + cropH > srcH) y = evenPos(srcH - cropH)
  return { x, y, w: cropW, h: cropH }
}

function secs(value: number): string {
  return Math.max(0, value).toFixed(3)
}

function quoteFilterPath(filePath: string): string {
  return `'${filePath.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`
}

function assFilter(filePath: string, fontsDir?: string): string {
  return `ass=${quoteFilterPath(filePath)}${fontsDir ? `:fontsdir=${quoteFilterPath(fontsDir)}` : ""}`
}

const LOGO_MARGIN = 48

function logoXY(position: NonNullable<RenderRequest["logo"]>["position"]) {
  const x = position.endsWith("left") ? `${LOGO_MARGIN}` : `W-w-${LOGO_MARGIN}`
  const y = position.startsWith("top") ? `${LOGO_MARGIN + 72}` : `H-h-${LOGO_MARGIN + 120}`
  return `${x}:${y}`
}

/** Extra inputs after the source, in the order buildVideoFilter numbers them. */
export function extraInputs(request: Pick<RenderRequest, "overlayPath" | "logo">): string[] {
  const inputs: string[] = []
  if (request.overlayPath) inputs.push(request.overlayPath)
  if (request.logo) inputs.push(request.logo.path)
  return inputs
}

/**
 * "gte(t,a)*lt(t,b)+..." for select/aselect: half-open, so back-to-back ranges
 * never take the frame on their shared edge twice and a cut adds no extra frame.
 */
function rangesExpr(ranges: { start: number; end: number }[]): string {
  return ranges.map((range) => `gte(t,${secs(range.start)})*lt(t,${secs(range.end)})`).join("+")
}

/** Edited-timeline windows where the zoom is on, merged. */
export function zoomWindows(keeps: { start: number; end: number; zoom: number }[]) {
  const windows: { start: number; end: number; zoom: number }[] = []
  let at = 0
  for (const keep of keeps) {
    const length = keep.end - keep.start
    if (keep.zoom > 1.001) {
      const last = windows[windows.length - 1]
      if (last && Math.abs(last.end - at) < 0.002 && last.zoom === keep.zoom) last.end = at + length
      else windows.push({ start: at, end: at + length, zoom: keep.zoom })
    }
    at += length
  }
  return windows
}

const LOUDNORM = "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000"

export function buildVideoFilter(
  request: Pick<
    RenderRequest,
    "mode" | "subtitlesPath" | "smartCrop" | "overlayPath" | "logo" | "fontsDir" | "trimStart" | "duration" | "hasAudio" | "relKeeps" | "fps" | "normalizeAudio"
  >,
): string {
  const steps: string[] = []
  const edit = request.relKeeps && request.relKeeps.length > 0 ? request.relKeeps : null
  const hasFilterTrim = !edit && request.trimStart !== undefined && request.duration !== undefined
  const videoIn = hasFilterTrim || edit ? "src" : "0:v"
  const fps = request.fps && request.fps > 0 ? Math.round(request.fps * 1000) / 1000 : 30
  if (edit) {
    // select/aselect stream frames through (no buffering, unlike trim+concat). A
    // fixed frame rate makes N/fps exact, so audio and video stay in sync.
    steps.push(`[0:v]fps=${fps},select='${rangesExpr(edit)}',setpts=N/${fps}/TB[src]`)
  } else if (hasFilterTrim) {
    steps.push(`[0:v]trim=start=${secs(request.trimStart!)}:duration=${secs(request.duration!)},setpts=PTS-STARTPTS[${videoIn}]`)
  }
  if (request.mode === "blur") {
    steps.push(
      `[${videoIn}]split[bg][fg]`,
      "[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:2[bgb]",
      "[fg]scale=1080:1920:force_original_aspect_ratio=decrease[fgf]",
      "[bgb][fgf]overlay=(W-w)/2:(H-h)/2[base]",
    )
  } else if (request.mode === "smart" && request.smartCrop) {
    const crop = request.smartCrop
    steps.push(`[${videoIn}]crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=1080:1920:flags=lanczos[base]`)
  } else {
    steps.push(`[${videoIn}]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920[base]`)
  }
  let current = "base"
  const windows = edit ? zoomWindows(edit) : []
  if (windows.length > 0) {
    // A punched-in copy shown over the base during zoom windows; faces sit high
    // in frame, so the zoom keeps the top third.
    const zoom = windows[0].zoom
    const w = evenDim(1080 / zoom)
    const h = evenDim(1920 / zoom)
    const x = evenPos((1080 - w) / 2)
    const y = evenPos((1920 - h) * 0.3)
    steps.push(
      "[base]split[wide][tight]",
      `[tight]crop=${w}:${h}:${x}:${y},scale=1080:1920:flags=lanczos[punch]`,
      `[wide][punch]overlay=0:0:enable='${rangesExpr(windows)}'[zoomed]`,
    )
    current = "zoomed"
  }
  let input = 1
  if (request.overlayPath) {
    steps.push(`[${input}:v]scale=1080:1920,format=rgba[frame]`, `[${current}][frame]overlay=0:0[framed]`)
    current = "framed"
    input++
  }
  if (request.logo) {
    const width = Math.max(16, Math.round((1080 * request.logo.widthPct) / 100 / 2) * 2)
    const opacity = Math.min(1, Math.max(0.1, request.logo.opacity)).toFixed(2)
    steps.push(
      `[${input}:v]scale=${width}:-2,format=rgba,colorchannelmixer=aa=${opacity}[logo]`,
      `[${current}][logo]overlay=${logoXY(request.logo.position)}[branded]`,
    )
    current = "branded"
    input++
  }
  const caption = request.subtitlesPath ? `${assFilter(request.subtitlesPath, request.fontsDir)},` : ""
  steps.push(`[${current}]${caption}format=yuv420p[v]`)
  const loud = request.normalizeAudio ? `,${LOUDNORM}` : ""
  if (edit && request.hasAudio !== false) {
    // 256-sample blocks (~5 ms) so aselect cuts as close to the video frame as it can.
    steps.push(`[0:a:0]asetnsamples=n=256:p=0,aselect='${rangesExpr(edit)}',asetpts=N/SR/TB${loud}[a]`)
  } else if (hasFilterTrim && request.hasAudio !== false) {
    steps.push(`[0:a:0]atrim=start=${secs(request.trimStart!)}:duration=${secs(request.duration!)},asetpts=PTS-STARTPTS${loud}[a]`)
  }
  return steps.join(";")
}

export function buildRenderArgs(request: RenderRequest): string[] {
  const keeps = request.keeps && request.keeps.length > 0 ? request.keeps : null
  const first = keeps ? keeps[0].start : request.start
  const duration = keeps
    ? Math.max(0.2, keeps.reduce((total, keep) => total + (keep.end - keep.start), 0))
    : Math.max(0.2, request.end - request.start)
  const preroll = first > 1 ? 1 : 0
  const inputSeek = Math.max(0, first - preroll)
  const trim = first - inputSeek
  // Keeps arrive on whole frames (render.ts snaps them). Shifting by half a frame
  // makes the half-open select take exactly the frames inside each keep.
  const half = 0.5 / (request.fps && request.fps > 0 ? request.fps : 30)
  const relKeeps = keeps?.map((keep) => ({ start: keep.start - inputSeek - half, end: keep.end - inputSeek - half, zoom: keep.zoom }))
  const crf = Math.min(51, Math.max(0, Math.round(request.crf)))
  const preset = PRESETS.has(request.preset) ? request.preset : "veryfast"
  const args = [
    "-y",
    "-ss",
    secs(inputSeek),
    // An edit drops frames, so the output may never reach -t; bound the read so
    // ffmpeg stops at the last kept frame instead of decoding the whole source.
    ...(keeps ? ["-t", secs(keeps[keeps.length - 1].end - inputSeek + 0.5)] : []),
    "-i",
    request.input,
    // Still images (overlay, logo). They hold their single frame for the whole clip.
    ...extraInputs(request).flatMap((file) => ["-i", file]),
    "-filter_complex",
    buildVideoFilter({ ...request, trimStart: trim, duration, relKeeps }),
    "-map",
    "[v]",
  ]
  if (request.hasAudio === false) {
    args.push("-an")
  } else {
    args.push("-map", "[a]", "-c:a", "aac", "-b:a", "160k", "-ar", "48000")
  }
  args.push("-t", secs(duration))
  if (request.encoder === "h264_videotoolbox") {
    args.push(
      "-c:v",
      "h264_videotoolbox",
      "-b:v",
      videotoolboxBitrate(crf),
      "-allow_sw",
      "1",
      "-pix_fmt",
      "yuv420p",
    )
  } else {
    args.push("-c:v", "libx264", "-crf", String(crf), "-preset", preset, "-pix_fmt", "yuv420p")
  }
  args.push("-movflags", "+faststart", "-avoid_negative_ts", "make_zero", request.output)
  return args
}

export function buildAudioExtractArgs(input: string, outputWav: string): string[] {
  return ["-y", "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", outputWav]
}

export function buildProbeArgs(input: string): string[] {
  return ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", input]
}
