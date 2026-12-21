import type { RawModelClip } from "./types"

const GENERIC_TAGS = ["#Shorts", "#Reels", "#Podcast", "#Creator"]

function inferTopicTags(text: string): string[] {
  const tags: string[] = []
  if (/gta\s*6|gta6/i.test(text)) tags.push("#GTA6")
  if (/\b(?:ai|claude|openai|chatgpt|llm|gpt)\b/i.test(text)) tags.push("#AI")
  if (/\b(?:podcast|interview|episode|conversation|guest|host)\b/i.test(text)) tags.push("#Podcast")
  if (/\b(?:startup|founder|business|revenue|marketing|brand|company)\b/i.test(text)) tags.push("#Business")
  if (/\b(?:code|coding|software|developer|tech|engineering|product)\b/i.test(text)) tags.push("#Tech")
  if (/\b(?:gameplay|valorant|minecraft|stream|boss|clutch)\b/i.test(text)) tags.push("#Gaming")
  return tags
}

export function extractJson(raw: string): unknown {
  let text = raw.trim().replace(/^\uFEFF/, "")
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) text = fence[1].trim()
  const objectAt = text.indexOf("{")
  const arrayAt = text.indexOf("[")
  const start =
    objectAt === -1 ? arrayAt : arrayAt === -1 ? objectAt : Math.min(objectAt, arrayAt)
  if (start < 0) throw new Error("The model response did not contain JSON.")
  const open = text[start]
  const close = open === "{" ? "}" : "]"
  const end = text.lastIndexOf(close)
  if (end <= start) throw new Error("The model JSON was truncated.")
  const body = text.slice(start, end + 1).replace(/,\s*([}\]])/g, "$1")
  return JSON.parse(body)
}

export function normalizeHashtags(tags: unknown, text = ""): string[] {
  const incoming = Array.isArray(tags) ? tags : []
  const out: string[] = []
  for (const raw of incoming) {
    let tag = String(raw).trim()
    if (!tag) continue
    tag = tag.replace(/\s+/g, "")
    if (!tag.startsWith("#")) tag = `#${tag}`
    tag = `#${tag.slice(1).replace(/[^\w]/g, "")}`
    if (tag.length < 2) continue
    if (!out.some((existing) => existing.toLowerCase() === tag.toLowerCase())) out.push(tag)
  }
  for (const inferred of inferTopicTags(text)) {
    if (!out.some((tag) => tag.toLowerCase() === inferred.toLowerCase())) out.push(inferred)
  }
  const withoutShorts = out.filter((tag) => tag.toLowerCase() !== "#shorts")
  const ordered = ["#Shorts", ...withoutShorts]
  for (const filler of GENERIC_TAGS) {
    if (ordered.length >= 3) break
    if (!ordered.some((tag) => tag.toLowerCase() === filler.toLowerCase())) ordered.push(filler)
  }
  return ordered.slice(0, 5)
}

function unit(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined
  const n = Number(value)
  if (!Number.isFinite(n)) return undefined
  if (n >= 2 && n <= 100) return n / 100
  return Math.min(1, Math.max(0, n))
}

export function parseHighlightJson(raw: string): RawModelClip[] {
  const data = extractJson(raw)
  const list = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { clips?: unknown }).clips)
      ? (data as { clips: unknown[] }).clips
      : null
  if (!list) throw new Error("Model JSON did not include a clips array.")
  const clips: RawModelClip[] = []
  for (const item of list) {
    if (!item || typeof item !== "object") continue
    const row = item as Record<string, unknown>
    const start = Number(row.start)
    const end = Number(row.end)
    const title = String(row.title ?? "").replace(/\s+/g, " ").trim()
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !title) continue
    const description = String(row.description ?? "").replace(/\s+/g, " ").trim()
    const reason = String(row.reason ?? "").replace(/\s+/g, " ").trim()
    clips.push({
      start,
      end,
      title: title.slice(0, 90),
      description: description.slice(0, 500),
      hashtags: normalizeHashtags(row.hashtags, `${title} ${description}`),
      hookStrength: unit(row.hookStrength),
      payoffStrength: unit(row.payoffStrength),
      reason: reason.slice(0, 280),
    })
  }
  if (clips.length === 0) throw new Error("Model JSON had no usable clips.")
  return clips
}
