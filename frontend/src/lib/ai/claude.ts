import Anthropic from "@anthropic-ai/sdk"

import type { JsonModel } from "../highlights/types"

/** Default for quality. Set AI_MODEL=claude-haiku-5-5 for a much cheaper model. */
export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5"

/** Server-side refusal fallbacks are only accepted on these models. */
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"])

// Mirrors the shape buildHighlightPrompt asks for, so the reply always parses.
const clipSchema = {
  type: "object",
  additionalProperties: false,
  required: ["clips"],
  properties: {
    clips: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["start", "end", "title", "description", "hashtags", "hookStrength", "payoffStrength", "reason"],
        properties: {
          start: { type: "number" },
          end: { type: "number" },
          title: { type: "string" },
          description: { type: "string" },
          hashtags: { type: "array", items: { type: "string" } },
          hookStrength: { type: "number" },
          payoffStrength: { type: "number" },
          reason: { type: "string" },
        },
      },
    },
  },
} as const

const SYSTEM =
  "You pick short-form video highlights from transcripts for a creator who owns the footage. Follow the user's constraints exactly and answer only with the requested JSON."

export function claudeModel(options: { apiKey?: string; model?: string } = {}): JsonModel {
  // With no apiKey the SDK reads ANTHROPIC_API_KEY (or an `ant auth login` profile locally).
  const client = new Anthropic(options.apiKey ? { apiKey: options.apiKey } : {})
  const model = options.model || DEFAULT_CLAUDE_MODEL
  const fallbacks = FALLBACK_MODELS.has(model)

  return {
    engine: "claude",
    async complete(prompt: string) {
      const response = await client.beta.messages.create(
        {
          model,
          max_tokens: 16000,
          system: SYSTEM,
          output_config: {
            effort: "medium",
            format: { type: "json_schema", schema: clipSchema },
          },
          messages: [{ role: "user", content: prompt }],
          ...(fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        },
        { timeout: 180_000 },
      )
      if (response.stop_reason === "refusal") {
        throw new Error(`Claude declined this transcript window${response.stop_details?.category ? ` (${response.stop_details.category})` : ""}.`)
      }
      if (response.stop_reason === "max_tokens") {
        throw new Error("Claude's answer was cut off before it finished.")
      }
      const text = response.content
        .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
        .map((block) => block.text)
        .join("")
      if (!text.trim()) throw new Error("Claude returned an empty response.")
      return text
    },
  }
}

/** True when Claude can be called: an API key, or AI_PROVIDER=claude with a local `ant auth login`. */
export function claudeConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY?.trim()) || env.AI_PROVIDER?.trim().toLowerCase() === "claude"
}

export type ClaudeContent = Anthropic.Beta.BetaContentBlockParam

/**
 * One structured-output request with text and images. Returns the parsed JSON;
 * the schema guarantees its shape, callers still sanitize values.
 */
export async function claudeStructured(input: {
  system: string
  content: ClaudeContent[]
  schema: Record<string, unknown>
  env?: NodeJS.ProcessEnv
  maxTokens?: number
}): Promise<unknown> {
  const env = input.env ?? process.env
  const apiKey = env.ANTHROPIC_API_KEY?.trim()
  const client = new Anthropic(apiKey ? { apiKey } : {})
  const model = env.AI_PROVIDER?.trim().toLowerCase() === "claude" && env.AI_MODEL?.trim() ? env.AI_MODEL.trim() : DEFAULT_CLAUDE_MODEL
  const response = await client.beta.messages.create(
    {
      model,
      max_tokens: input.maxTokens ?? 16000,
      system: input.system,
      output_config: { effort: "medium", format: { type: "json_schema", schema: input.schema } },
      messages: [{ role: "user", content: input.content }],
      ...(FALLBACK_MODELS.has(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    },
    { timeout: 240_000 },
  )
  if (response.stop_reason === "refusal") throw new Error("Claude declined to analyse these files.")
  if (response.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off before it finished.")
  const text = response.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
    .map((block) => block.text)
    .join("")
  if (!text.trim()) throw new Error("Claude returned an empty response.")
  return JSON.parse(text)
}
