import type { JsonModel } from "../highlights/types"

/** Model & endpoint from https://build.nvidia.com/moonshotai/kimi-k3_1-pro */
export const DEFAULT_NVIDIA_MODEL = "moonshotai/kimi-k3.1-pro"
export const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"

const SYSTEM =
  "You pick short-form video highlights from transcripts for a creator who owns the footage. Follow the user's constraints exactly and answer only with the requested JSON."

export type NvidiaContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }

type ChatCompletionResponse = {
  choices?: Array<{
    finish_reason?: string | null
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null
    }
  }>
  error?: { message?: string }
}

/** True when an NVIDIA NIM API key is configured. */
export function nvidiaConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.NVIDIA_API_KEY?.trim())
}

function resolveBaseUrl(baseUrl?: string, env: NodeJS.ProcessEnv = process.env): string {
  return (baseUrl || env.NVIDIA_BASE_URL || DEFAULT_NVIDIA_BASE_URL).trim().replace(/\/+$/, "")
}

/** Removes optional `<think>...</think>` blocks and markdown fences so JSON.parse succeeds cleanly. */
export function cleanJsonResponse(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim()
}

function extractMessageText(data: ChatCompletionResponse): string {
  const choice = data.choices?.[0]
  if (!choice) throw new Error("NVIDIA API returned no choices.")
  if (choice.finish_reason === "length") {
    throw new Error("NVIDIA API's answer was cut off before it finished.")
  }
  const content = choice.message?.content
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .filter((part) => part && typeof part.text === "string")
            .map((part) => part.text)
            .join("")
        : ""
  const cleaned = cleanJsonResponse(text)
  if (!cleaned) throw new Error("NVIDIA API returned an empty response.")
  return cleaned
}

function retryDelayMs(response: Response, attempt: number): number {
  const retryAfter = Number(response.headers.get("retry-after") || "")
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(15_000, retryAfter * 1000)
  }
  return Math.min(12_000, 1500 * 2 ** attempt)
}

async function callNvidiaChat(input: {
  apiKey: string
  baseUrl: string
  model: string
  messages: Array<{ role: "system" | "user"; content: string | NvidiaContentPart[] }>
  maxTokens: number
  timeoutMs: number
}): Promise<string> {
  if (!input.apiKey.trim()) {
    throw new Error("NVIDIA_API_KEY is not set.")
  }
  const url = `${input.baseUrl}/chat/completions`
  let lastError: Error | null = null
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.apiKey.trim()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: input.model,
        messages: input.messages,
        temperature: 0.2,
        top_p: 0.95,
        max_tokens: input.maxTokens,
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(input.timeoutMs),
    })

    if (response.ok) {
      const data = (await response.json()) as ChatCompletionResponse
      return extractMessageText(data)
    }

    const bodyText = await response.text().catch(() => "")
    const detail = parseErrorDetail(bodyText) || `HTTP ${response.status}`
    if ((response.status === 429 || response.status >= 500) && attempt < 3) {
      lastError = new Error(`NVIDIA API returned ${detail}`)
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs(response, attempt)))
      continue
    }
    throw new Error(
      response.status === 429
        ? `NVIDIA API rate limit reached (40 RPM free tier). ${detail}`
        : `NVIDIA API error (${response.status}): ${detail}`,
    )
  }
  throw lastError ?? new Error("NVIDIA API request failed.")
}

function parseErrorDetail(raw: string): string {
  if (!raw.trim()) return ""
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string }; detail?: string; message?: string }
    return parsed.error?.message || parsed.detail || parsed.message || raw.slice(0, 200)
  } catch {
    return raw.slice(0, 200)
  }
}

export function nvidiaModel(
  options: { apiKey?: string; model?: string; baseUrl?: string } = {},
  env: NodeJS.ProcessEnv = process.env,
): JsonModel {
  const apiKey = (options.apiKey ?? env.NVIDIA_API_KEY ?? "").trim()
  const model = (options.model || env.AI_MODEL || DEFAULT_NVIDIA_MODEL).trim()
  const baseUrl = resolveBaseUrl(options.baseUrl, env)

  return {
    engine: "nvidia",
    async complete(prompt: string) {
      return callNvidiaChat({
        apiKey,
        baseUrl,
        model,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: prompt },
        ],
        maxTokens: 4096,
        timeoutMs: 180_000,
      })
    },
  }
}

/**
 * Multimodal structured JSON request using NVIDIA NIM (text + base64 JPEG image_url parts).
 */
export async function nvidiaStructured(input: {
  system: string
  content: NvidiaContentPart[]
  schema: Record<string, unknown>
  env?: NodeJS.ProcessEnv
  maxTokens?: number
}): Promise<unknown> {
  const env = input.env ?? process.env
  const apiKey = (env.NVIDIA_API_KEY || "").trim()
  const model = (env.AI_MODEL || DEFAULT_NVIDIA_MODEL).trim()
  const baseUrl = resolveBaseUrl(undefined, env)

  const schemaInstruction: NvidiaContentPart = {
    type: "text",
    text: `Return ONLY valid JSON matching this JSON schema:\n${JSON.stringify(input.schema)}`,
  }

  const text = await callNvidiaChat({
    apiKey,
    baseUrl,
    model,
    messages: [
      { role: "system", content: input.system },
      { role: "user", content: [...input.content, schemaInstruction] },
    ],
    maxTokens: input.maxTokens ?? 4096,
    timeoutMs: 240_000,
  })
  return JSON.parse(text)
}
