import { heuristicHighlights } from "./heuristic"
import { parseHighlightJson } from "./parse"
import { buildHighlightPrompt } from "./prompt"
import { scoreCandidate } from "./score"
import { selectHighlights } from "./select"
import { snapRange } from "./snap"
import { transcriptWindows } from "./windows"
import type { HighlightDraft, JsonModel, Segment } from "./types"

export async function detectHighlights(input: {
  segments: Segment[]
  durationSec: number
  minDur: number
  maxDur: number
  count: number
  focus?: string
  /** How titles should read, from the video's style. */
  titleStyle?: string
  model?: JsonModel | null
  energy?: (start: number, end: number) => Promise<number | null>
  scenes?: (start: number, end: number) => Promise<number[]>
}): Promise<{ clips: HighlightDraft[]; notes: string[] }> {
  const notes: string[] = []
  const minDur = input.minDur
  const maxDur = input.maxDur
  const count = input.count
  if (input.segments.length === 0) {
    return { clips: [], notes: ["No speech was found, so there is nothing to rank."] }
  }

  let drafts: HighlightDraft[] = []
  if (!input.model) {
    notes.push("No AI model was used. Moments were ranked from the transcript itself.")
    drafts = heuristicHighlights(input.segments, minDur, maxDur, count)
  } else {
    const windows = transcriptWindows(input.segments)
    const collected: HighlightDraft[] = []
    for (const window of windows) {
      const prompt = buildHighlightPrompt(
        window,
        minDur,
        maxDur,
        input.focus || "podcasts, creator interviews, storytelling, actionable insights, reactions, and strong self-contained moments",
        input.titleStyle,
      )
      let parsed = null as ReturnType<typeof parseHighlightJson> | null
      let lastError = ""
      for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
        try {
          const extra = attempt === 0 ? "" : "\nReply with JSON only. No markdown."
          parsed = parseHighlightJson(await input.model.complete(prompt + extra))
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error)
        }
      }
      if (!parsed) {
        notes.push(`A transcript window could not be parsed (${lastError}).`)
        continue
      }
      for (const clip of parsed) {
        const snapped = snapRange(clip.start, clip.end, input.segments, minDur, maxDur)
        if (snapped.end > input.durationSec + 0.25 && input.durationSec > 0) continue
        const scores = scoreCandidate({
          start: snapped.start,
          end: snapped.end,
          segments: input.segments,
          minDur,
          maxDur,
          snapped: snapped.snapped,
          hookStrength: clip.hookStrength,
          payoffStrength: clip.payoffStrength,
        })
        collected.push({
          start: snapped.start,
          end: snapped.end,
          title: clip.title,
          description: clip.description,
          hashtags: clip.hashtags,
          confidence: scores.total / 100,
          scores,
          reason: clip.reason || "Selected from the transcript.",
          engine: input.model.engine ?? "ollama",
        })
      }
    }
    if (collected.length === 0) {
      notes.push("The AI model returned nothing usable. Fell back to speech-density ranking.")
      drafts = heuristicHighlights(input.segments, minDur, maxDur, count)
    } else {
      drafts = collected
    }
  }

  const ranked = [...drafts].sort((a, b) => b.scores.total - a.scores.total)
  const enrichCount = Math.min(ranked.length, Math.max(count * 3, 8))
  const enriched: HighlightDraft[] = []
  for (const [index, clip] of ranked.entries()) {
    if (index >= enrichCount || (!input.energy && !input.scenes)) {
      enriched.push(clip)
      continue
    }
    const energyDb = input.energy ? await input.energy(clip.start, clip.end) : null
    const sceneTimes = input.scenes ? await input.scenes(clip.start, clip.end) : null
    const scores = scoreCandidate({
      start: clip.start,
      end: clip.end,
      segments: input.segments,
      minDur,
      maxDur,
      snapped: clip.scores.boundary >= 80,
      hookStrength: clip.engine !== "heuristic" ? clip.scores.hook / 100 : undefined,
      payoffStrength: clip.engine !== "heuristic" ? clip.scores.payoff / 100 : undefined,
      energyDb,
      sceneTimes,
    })
    enriched.push({ ...clip, scores, confidence: scores.total / 100 })
  }
  const clips = selectHighlights(enriched, count, minDur, maxDur)
  if (clips.length < Math.min(3, count)) {
    notes.push("Fewer than three moments cleared the duration and overlap rules.")
  }
  return { clips, notes }
}
