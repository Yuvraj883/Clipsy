export type WordTiming = {
  start: number
  end: number
  text: string
}

export type Segment = {
  start: number
  end: number
  text: string
  words?: WordTiming[]
}

export type ScoreBreakdown = {
  hook: number
  payoff: number
  commentary: number
  energy: number
  scene: number
  fit: number
  boundary: number
  total: number
  energyMeasured: boolean
  sceneMeasured: boolean
}

export type RawModelClip = {
  start: number
  end: number
  title: string
  description: string
  hashtags: string[]
  hookStrength?: number
  payoffStrength?: number
  reason: string
}

export type HighlightDraft = {
  start: number
  end: number
  title: string
  description: string
  hashtags: string[]
  confidence: number
  scores: ScoreBreakdown
  reason: string
  engine: "ollama" | "claude" | "nvidia" | "heuristic"
}

export type JsonModel = {
  /** Recorded on each clip so the library shows which engine picked it. Defaults to "ollama". */
  engine?: "ollama" | "claude" | "nvidia"
  complete(prompt: string): Promise<string>
}

export type TranscriptWindow = {
  start: number
  end: number
  segments: Segment[]
}
