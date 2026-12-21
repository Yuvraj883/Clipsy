const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/

/** Extracts an 11-character YouTube video ID from a URL or raw ID; returns "" if none matches. */
export function extractYoutubeVideoId(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ""
  if (YOUTUBE_ID_RE.test(trimmed)) return trimmed
  try {
    const url = new URL(trimmed)
    const v = url.searchParams.get("v")
    if (v && YOUTUBE_ID_RE.test(v)) return v
    const parts = url.pathname.split("/").filter(Boolean)
    const host = url.hostname.toLowerCase()
    if (host === "youtu.be" && parts[0] && YOUTUBE_ID_RE.test(parts[0])) return parts[0]
    if ((parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") && parts[1] && YOUTUBE_ID_RE.test(parts[1])) {
      return parts[1]
    }
  } catch {
    /* not a valid URL */
  }
  return ""
}

/** Normalizes up to 15 unique hashtags (up to 30 chars each, <= 450 chars total) for YouTube tags/descriptions. */
export function youtubeTags(hashtags: string[]): string[] {
  const tags: string[] = []
  for (const raw of hashtags) {
    const tag = raw.replace(/^#/, "").trim()
    if (!tag || tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) continue
    tags.push(tag.slice(0, 30))
    if (tags.join(",").length > 450) {
      tags.pop()
      break
    }
  }
  return tags.slice(0, 15)
}

/** Formats description + hashtags for manual upload in YouTube Studio. */
export function formatStudioDescription(description: string, hashtags: string[]): string {
  const base = description.trim()
  const formatted = youtubeTags(hashtags)
    .map((tag) => `#${tag}`)
    .filter((tag) => !base.toLowerCase().includes(tag.toLowerCase()))
  if (formatted.length === 0) return base.slice(0, 5000)
  return (base ? `${base}\n\n${formatted.join(" ")}` : formatted.join(" ")).slice(0, 5000)
}

/** Direct YouTube Studio upload URL for the connected channel (no API quota used). */
export function youtubeStudioUploadUrl(channelId?: string): string {
  const clean = (channelId || "").trim()
  if (!clean) return "https://studio.youtube.com"
  return `https://studio.youtube.com/channel/${encodeURIComponent(clean)}/videos/upload?d=ud`
}
