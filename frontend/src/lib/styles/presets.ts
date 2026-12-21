import { sanitizeProfile, type StyleProfile } from "./profile"

export type CreatorPreset = {
  id: string
  name: string
  badge: string
  tagline: string
  profile: StyleProfile
}

export const CREATOR_STYLE_PRESETS: CreatorPreset[] = [
  {
    id: "podcast-pop",
    name: "Podcast Pop",
    badge: "Default · Tech & Podcasts",
    tagline: "Bold Montserrat 3-word captions in the lower third, yellow word-by-word highlight, 3s hook bar & smart speaker framing.",
    profile: sanitizeProfile({
      summary: "Podcast Pop: bold white Montserrat, yellow active word, lower-third captions, 3s hook bar, smart speaker crop.",
      brief:
        "Select self-contained podcast, business, AI, tech, or money insights. Open on the first word of a bold hook sentence (a claim, a number, a question) so the first 3 seconds stop the scroll. Keep one clear idea with a specific example, number, or tool, and end on the finished takeaway sentence. Never start or end mid-sentence. Works for English, Hindi and Hinglish conversations.",
      titleStyle: "Punchy 4–7 word hook or takeaway in title case, specific value, Hinglish allowed",
      clip: { minSec: 25, maxSec: 55 },
      layout: "smart",
      captions: {
        enabled: true,
        font: "Montserrat",
        sizePx: 80,
        bold: true,
        color: "#FFFFFF",
        highlightColor: "#FFD400",
        outlineColor: "#000000",
        outlineWidth: 7,
        box: false,
        boxColor: "#000000",
        position: "bottom",
        uppercase: true,
        wordsPerLine: 3,
      },
      hook: {
        enabled: true,
        seconds: 3,
        sizePx: 60,
        color: "#080707",
        boxColor: "#FFD400",
      },
      edit: { tightenPauses: true, removeFillers: true, zoomCuts: true, zoomPct: 112, normalizeAudio: true },
      logo: { position: "top-right", widthPct: 16, opacity: 0.9 },
    }),
  },
  {
    id: "punch-caps",
    name: "Punch Caps",
    badge: "Fast Punch",
    tagline: "High-impact 2-word uppercase captions with bright teal focus words and heavy outline over smart framing.",
    profile: sanitizeProfile({
      summary: "Rapid 2-word uppercase captions, bright teal spoken emphasis, heavy outline & smart framing.",
      brief:
        "Find contrarian opinions, tactical breakdowns, and direct advice from conversations. Open right on the strongest claim and end on the punchline.",
      titleStyle: "Direct bold statement in 4–6 words",
      clip: { minSec: 25, maxSec: 55 },
      layout: "smart",
      captions: {
        enabled: true,
        font: "Montserrat",
        sizePx: 82,
        bold: true,
        color: "#FFFFFF",
        highlightColor: "#14B8A6",
        outlineColor: "#000000",
        outlineWidth: 9,
        box: false,
        boxColor: "#000000",
        position: "middle",
        uppercase: true,
        wordsPerLine: 2,
      },
      hook: {
        enabled: false,
        seconds: 3,
        sizePx: 60,
        color: "#FFFFFF",
        boxColor: "#080707",
      },
      edit: { tightenPauses: true, removeFillers: true, zoomCuts: true, zoomPct: 118, normalizeAudio: true },
      logo: { position: "top-right", widthPct: 16, opacity: 0.9 },
    }),
  },
  {
    id: "clean-editorial",
    name: "Clean Editorial",
    badge: "Minimal",
    tagline: "Sentence-case captions on a dark pill card over blurred 9:16 framing for podcasts, tutorials & screen-shares.",
    profile: sanitizeProfile({
      summary: "Clean editorial: dark caption card, readable sentence case, blurred 9:16 canvas.",
      brief:
        "Pick thoughtful explanations, frameworks, and mini-stories where clarity matters. Keep a full beginning, middle, and ending.",
      titleStyle: "Clean title case summary under 8 words",
      clip: { minSec: 28, maxSec: 60 },
      layout: "blur",
      captions: {
        enabled: true,
        font: "Montserrat",
        sizePx: 58,
        bold: true,
        color: "#FFFFFF",
        highlightColor: "#22D3EE",
        outlineColor: "#000000",
        outlineWidth: 4,
        box: true,
        boxColor: "#111315",
        position: "bottom",
        uppercase: false,
        wordsPerLine: 4,
      },
      hook: {
        enabled: false,
        seconds: 3,
        sizePx: 56,
        color: "#FFFFFF",
        boxColor: "#111315",
      },
      edit: { tightenPauses: true, removeFillers: true, zoomCuts: false, zoomPct: 108, normalizeAudio: true },
      logo: { position: "top-left", widthPct: 15, opacity: 0.85 },
    }),
  },
  {
    id: "high-energy",
    name: "Creator Highlights",
    badge: "Fast Clips",
    tagline: "Crisp Impact captions with bright coral/yellow word emphasis and tight 15–40s cuts.",
    profile: sanitizeProfile({
      summary: "Tight 15–40s cuts with Impact uppercase captions and vibrant spoken highlights.",
      brief:
        "Pick surprising turns, big reactions, rapid jokes, and sharp one-liners. Start just before the setup and stop cleanly right after the reaction.",
      titleStyle: "Short reaction hook under 7 words",
      clip: { minSec: 15, maxSec: 40 },
      layout: "fill",
      captions: {
        enabled: true,
        font: "Impact",
        sizePx: 78,
        bold: true,
        color: "#FFFFFF",
        highlightColor: "#FFD400",
        outlineColor: "#000000",
        outlineWidth: 8,
        box: false,
        boxColor: "#000000",
        position: "middle",
        uppercase: true,
        wordsPerLine: 2,
      },
      hook: {
        enabled: true,
        seconds: 2.5,
        sizePx: 58,
        color: "#080707",
        boxColor: "#FFD400",
      },
      edit: { tightenPauses: true, removeFillers: true, zoomCuts: true, zoomPct: 115, normalizeAudio: true },
      logo: { position: "top-right", widthPct: 16, opacity: 0.9 },
    }),
  },
]

/** The preset new users and blank styles start from. */
export const DEFAULT_PRESET_ID = "podcast-pop"

/** Ids used by earlier versions, so old links and clients still resolve. */
const LEGACY_IDS: Record<string, string> = { "ishan-sharma": "podcast-pop", "hormozi-podcast": "punch-caps" }

export function findCreatorPreset(id: string | undefined): CreatorPreset | undefined {
  if (!id) return undefined
  const resolved = LEGACY_IDS[id] ?? id
  return CREATOR_STYLE_PRESETS.find((preset) => preset.id === resolved)
}
