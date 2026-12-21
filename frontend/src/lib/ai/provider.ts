import type { JsonModel } from "../highlights/types"
import { listOllamaModels, ollamaModel } from "../ollama/client"
import { claudeModel, DEFAULT_CLAUDE_MODEL } from "./claude"
import { DEFAULT_NVIDIA_MODEL, nvidiaModel } from "./nvidia"

export type AiProvider = "claude" | "nvidia" | "ollama"

/**
 * AI_PROVIDER=nvidia (or NVIDIA_API_KEY set with AI_PROVIDER unset): NVIDIA NIM API (free tier available).
 * AI_PROVIDER=claude in production (needs ANTHROPIC_API_KEY).
 * AI_PROVIDER=ollama, or unset without cloud keys, keeps the local Ollama setup for development.
 */
export function aiProvider(env: NodeJS.ProcessEnv = process.env): AiProvider {
  const raw = env.AI_PROVIDER?.trim().toLowerCase()
  if (raw === "claude") return "claude"
  if (raw === "nvidia") return "nvidia"
  if (!raw && env.NVIDIA_API_KEY?.trim()) return "nvidia"
  return "ollama"
}

export function aiModelName(env: NodeJS.ProcessEnv = process.env, ollamaModelName = ""): string {
  const provider = aiProvider(env)
  if (provider === "claude") return env.AI_MODEL?.trim() || DEFAULT_CLAUDE_MODEL
  if (provider === "nvidia") return env.AI_MODEL?.trim() || DEFAULT_NVIDIA_MODEL
  return ollamaModelName
}

/**
 * The model used to rank moments, or null when none is reachable.
 * Null makes the pipeline fall back to speech-density ranking (labeled "heuristic").
 */
export async function resolveRankingModel(
  settings: { ollamaBaseUrl: string; ollamaModel: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<JsonModel | null> {
  const provider = aiProvider(env)
  if (provider === "claude") {
    // Fail loudly in production rather than silently shipping heuristic clips.
    if (!env.ANTHROPIC_API_KEY?.trim() && env.NODE_ENV === "production") {
      throw new Error("AI_PROVIDER=claude but ANTHROPIC_API_KEY is not set.")
    }
    return claudeModel({ apiKey: env.ANTHROPIC_API_KEY?.trim() || undefined, model: aiModelName(env) })
  }
  if (provider === "nvidia") {
    if (!env.NVIDIA_API_KEY?.trim()) {
      throw new Error("AI_PROVIDER=nvidia but NVIDIA_API_KEY is not set.")
    }
    return nvidiaModel({ apiKey: env.NVIDIA_API_KEY.trim(), model: aiModelName(env) }, env)
  }
  try {
    await listOllamaModels(settings.ollamaBaseUrl)
    return ollamaModel(settings.ollamaBaseUrl, settings.ollamaModel)
  } catch {
    return null
  }
}
