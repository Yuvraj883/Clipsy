import type { TranscriptWindow } from "./types"

export function buildHighlightPrompt(
  window: TranscriptWindow,
  minDur: number,
  maxDur: number,
  focus: string,
  titleStyle = "",
): string {
  const lines = window.segments
    .map((segment) => `${segment.start.toFixed(2)}-${segment.end.toFixed(2)} ${segment.text.trim()}`)
    .join("\n")
  return [
    "You select standout vertical Shorts/Reels clips from a transcript (podcasts, creator interviews, tech/business talks, commentary, stories, or gameplay).",
    `Focus: ${focus}.`,
    ...(titleStyle ? [`Write titles in this style: ${titleStyle}.`] : []),
    "Return only JSON with this shape:",
    '{"clips":[{"start":0,"end":28,"title":"specific hook title","description":"one or two concise sentences","hashtags":["#Shorts","#TopicTag","#CreatorTag"],"hookStrength":0.5,"payoffStrength":0.5,"reason":"why this stretch works"}]}',
    `The window covers ${window.start.toFixed(1)}s to ${window.end.toFixed(1)}s of the full video.`,
    "start and end are absolute seconds on the full video, not relative to the window.",
    `Each clip must be between ${minDur} and ${maxDur} seconds.`,
    "Cut strictly on complete sentence boundaries: start on a compelling opening hook sentence and end on a finished payoff sentence — never mid-sentence or mid-thought.",
    "Hashtags must match the actual topic of the clip (for podcasts/tech/business use #Podcast, #Tech, #AI, #Business, etc.; only use #Gaming if it is actually a game).",
    "Pick at most 3 clips from this window, and only when something is worth reviewing.",
    "Titles must describe what is said or happens. Do not clickbait with fake views or guarantees.",
    "hookStrength and payoffStrength are numbers from 0 to 1.",
    "Transcript:",
    lines || "(no speech in this window)",
  ].join("\n")
}
