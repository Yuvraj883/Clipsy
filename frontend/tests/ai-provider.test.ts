import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const create = vi.fn()

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = { messages: { create } }
  },
}))

import { claudeModel, DEFAULT_CLAUDE_MODEL } from "../src/lib/ai/claude"
import { DEFAULT_NVIDIA_MODEL, nvidiaModel, nvidiaStructured } from "../src/lib/ai/nvidia"
import { aiModelName, aiProvider, resolveRankingModel } from "../src/lib/ai/provider"
import { serverAiSummary } from "../src/lib/system/doctor"
import { gate, isPublicPath } from "../src/lib/auth/gate"

const settings = { ollamaBaseUrl: "http://127.0.0.1:1", ollamaModel: "llama3.2:3b" }
const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv

describe("AI provider switch", () => {
  it("defaults to Ollama", () => {
    expect(aiProvider(env({}))).toBe("ollama")
    expect(aiProvider(env({ AI_PROVIDER: "something-else" }))).toBe("ollama")
    expect(aiModelName(env({}), "llama3.2:3b")).toBe("llama3.2:3b")
  })

  it("uses Claude with the default or configured model", () => {
    expect(aiProvider(env({ AI_PROVIDER: " Claude " }))).toBe("claude")
    expect(aiModelName(env({ AI_PROVIDER: "claude" }))).toBe(DEFAULT_CLAUDE_MODEL)
    expect(aiModelName(env({ AI_PROVIDER: "claude", AI_MODEL: "claude-haiku-5-5" }))).toBe("claude-haiku-5-5")
  })

  it("returns a Claude model without touching Ollama", async () => {
    const model = await resolveRankingModel(settings, env({ AI_PROVIDER: "claude", ANTHROPIC_API_KEY: "test" }))
    expect(model?.engine).toBe("claude")
  })

  it("refuses to run Claude in production without a key", async () => {
    await expect(resolveRankingModel(settings, env({ AI_PROVIDER: "claude", NODE_ENV: "production" }))).rejects.toThrow(
      /ANTHROPIC_API_KEY/,
    )
  })

  it("falls back to null (heuristic ranking) when Ollama is unreachable", async () => {
    expect(await resolveRankingModel(settings, env({}))).toBeNull()
  })

  it("uses NVIDIA NIM with Kimi K3.1 Pro and requires NVIDIA_API_KEY", async () => {
    expect(aiProvider(env({ AI_PROVIDER: "nvidia" }))).toBe("nvidia")
    expect(aiProvider(env({ NVIDIA_API_KEY: "nvapi-test" }))).toBe("nvidia")
    expect(aiModelName(env({ AI_PROVIDER: "nvidia" }))).toBe(DEFAULT_NVIDIA_MODEL)

    const model = await resolveRankingModel(settings, env({ AI_PROVIDER: "nvidia", NVIDIA_API_KEY: "nvapi-test" }))
    expect(model?.engine).toBe("nvidia")

    await expect(resolveRankingModel(settings, env({ AI_PROVIDER: "nvidia" }))).rejects.toThrow(/NVIDIA_API_KEY/)
  })

  it("reports live server AI summary for Overview and Settings without Ollama", () => {
    expect(serverAiSummary("llama3.2:3b", env({ AI_PROVIDER: "nvidia", NVIDIA_API_KEY: "nvapi-x" }))).toEqual({
      provider: "nvidia",
      model: DEFAULT_NVIDIA_MODEL,
      configured: true,
    })
    expect(serverAiSummary("llama3.2:3b", env({ AI_PROVIDER: "nvidia" }))).toEqual({
      provider: "nvidia",
      model: DEFAULT_NVIDIA_MODEL,
      configured: false,
    })
  })
})

describe("NVIDIA client", () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("calls NVIDIA chat completions with json_object and strips reasoning/fences", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: { content: '<think>reasoning</think>\n```json\n{"clips":[]}\n```' },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    )
    const text = await nvidiaModel({ apiKey: "nvapi-test" }).complete("pick moments")
    expect(text).toBe('{"clips":[]}')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://integrate.api.nvidia.com/v1/chat/completions")
    const body = JSON.parse(String(init.body))
    expect(body.model).toBe("moonshotai/kimi-k3.1-pro")
    expect(body.response_format).toEqual({ type: "json_object" })
    expect(init.headers.authorization).toBe("Bearer nvapi-test")
  })

  it("retries on 429 rate limit and fails clearly on length truncation", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "rate limit" } }), {
          status: 429,
          headers: { "retry-after": "0.01" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ finish_reason: "stop", message: { content: '{"clips":[{"start":1,"end":20}]}' } }],
          }),
          { status: 200 },
        ),
      )

    const text = await nvidiaModel({ apiKey: "nvapi-test" }).complete("pick")
    expect(text).toBe('{"clips":[{"start":1,"end":20}]}')
    expect(fetchMock).toHaveBeenCalledTimes(2)

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ finish_reason: "length", message: { content: '{"clips":[' } }] }), {
        status: 200,
      }),
    )
    await expect(nvidiaModel({ apiKey: "nvapi-test" }).complete("pick")).rejects.toThrow(/cut off/)
  })

  it("sends multimodal image_url blocks for style analysis", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: '{"summary":"Bold captions"}' } }],
        }),
        { status: 200 },
      ),
    )

    const result = await nvidiaStructured({
      system: "sys",
      content: [
        { type: "text", text: "frame 1" },
        { type: "image_url", image_url: { url: "data:image/jpeg;base64,abc" } },
      ],
      schema: { type: "object", required: ["summary"] },
      env: env({ NVIDIA_API_KEY: "nvapi-test" }),
    })

    expect(result).toEqual({ summary: "Bold captions" })
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body))
    expect(body.messages[1].content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,abc" } })
    expect(body.messages[1].content[2].text).toContain("Return ONLY valid JSON")
  })
})

describe("Claude client", () => {
  beforeEach(() => create.mockReset())

  it("asks for schema-constrained JSON with refusal fallbacks and returns the text", async () => {
    create.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: '{"clips":[]}' }] })
    const text = await claudeModel({ apiKey: "test" }).complete("pick moments")
    expect(text).toBe('{"clips":[]}')
    const [body] = create.mock.calls[0]
    expect(body.model).toBe(DEFAULT_CLAUDE_MODEL)
    expect(body.output_config.format.type).toBe("json_schema")
    expect(body.fallbacks).toBe("default")
    expect(body.betas).toEqual(["server-side-fallback-2026-07-01"])
    expect(body).not.toHaveProperty("temperature")
  })

  it("omits fallbacks on models that don't accept them", async () => {
    create.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: "{}" }] })
    await claudeModel({ apiKey: "test", model: "claude-haiku-5-5" }).complete("x")
    expect(create.mock.calls[0][0]).not.toHaveProperty("fallbacks")
  })

  it("throws on refusal and on truncated answers", async () => {
    create.mockResolvedValueOnce({ stop_reason: "refusal", stop_details: { category: "cyber" }, content: [] })
    await expect(claudeModel({ apiKey: "test" }).complete("x")).rejects.toThrow(/declined.*cyber/)
    create.mockResolvedValueOnce({ stop_reason: "max_tokens", content: [{ type: "text", text: '{"cl' }] })
    await expect(claudeModel({ apiKey: "test" }).complete("x")).rejects.toThrow(/cut off/)
  })
})

describe("marketing pages", () => {
  it("are public without signing in", () => {
    for (const path of ["/pricing", "/terms", "/privacy"]) {
      expect(isPublicPath(path)).toBe(true)
      const result = gate({
        pathname: path,
        headers: new Headers({ host: "cleepsy.example.com", "x-forwarded-for": "1.2.3.4" }),
        env: { SESSION_SECRET: "secret-0123456789abcdef", ALLOWED_HOSTS: "cleepsy.example.com" },
      })
      expect(result.action).toBe("allow")
    }
    expect(isPublicPath("/library")).toBe(false)
  })
})
