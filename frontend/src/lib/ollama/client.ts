import type { JsonModel } from "../highlights/types"

export async function listOllamaModels(baseUrl: string): Promise<string[]> {
  const response = await fetch(new URL("/api/tags", baseUrl), { signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`)
  const body = (await response.json()) as { models?: { name?: string }[] }
  return (body.models ?? []).map((model) => model.name || "").filter(Boolean)
}

export function ollamaModel(baseUrl: string, model: string): JsonModel {
  return {
    engine: "ollama",
    async complete(prompt: string) {
      const response = await fetch(new URL("/api/generate", baseUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          prompt,
          stream: false,
          format: "json",
          options: { temperature: 0.2, num_predict: 1400 },
        }),
        signal: AbortSignal.timeout(180_000),
      })
      if (!response.ok) {
        throw new Error(`Ollama returned HTTP ${response.status}. Is "${model}" pulled?`)
      }
      const body = (await response.json()) as { response?: string }
      if (!body.response) throw new Error("Ollama returned an empty response.")
      return body.response
    },
  }
}
