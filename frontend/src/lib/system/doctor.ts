import { existsSync } from "node:fs"
import { spawnSync } from "node:child_process"

import { aiModelName, aiProvider } from "../ai/provider"
import { resolveWhisperBinary, resolveWhisperModel } from "../whisper/whisper"

function version(bin: string, args: string[]) {
  const result = spawnSync(bin, args, { encoding: "utf8", timeout: 5000 })
  if (result.error || result.status !== 0) return null
  return (result.stdout || result.stderr).split("\n")[0].trim()
}

export function serverAiSummary(ollamaModel = "", env: NodeJS.ProcessEnv = process.env) {
  const provider = aiProvider(env)
  const model = aiModelName(env, ollamaModel)
  const configured =
    provider === "nvidia"
      ? Boolean(env.NVIDIA_API_KEY?.trim())
      : provider === "claude"
        ? Boolean(env.ANTHROPIC_API_KEY?.trim())
        : true
  return { provider, model, configured }
}

export function toolReport(settings?: { whisperBinaryPath?: string; whisperModelPath?: string }) {
  const whisperBinary = resolveWhisperBinary(settings?.whisperBinaryPath || "")
  const whisperModel = resolveWhisperModel(settings?.whisperModelPath || "")
  const aiInfo = serverAiSummary()
  const ai =
    aiInfo.provider === "ollama"
      ? version("ollama", ["--version"])
        ? "ollama"
        : null
      : aiInfo.configured
        ? `${aiInfo.provider} · ${aiInfo.model}`
        : null
  return {
    ffmpeg: version("ffmpeg", ["-version"]),
    ffprobe: version("ffprobe", ["-version"]),
    ytdlp: version("yt-dlp", ["--version"]),
    ollama: aiInfo.provider === "ollama" ? version("ollama", ["--version"]) : null,
    /** Which AI picks moments, e.g. "nvidia · moonshotai/kimi-k3_1-pro", or null if it can't run. */
    ai,
    whisperBinary: existsSync(whisperBinary) ? whisperBinary : null,
    whisperModel: existsSync(whisperModel) ? whisperModel : null,
    node: process.version,
  }
}
