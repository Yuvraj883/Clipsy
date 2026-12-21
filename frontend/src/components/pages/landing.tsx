"use client"

import Image from "next/image"
import Link from "next/link"
import { useEffect, useState, useSyncExternalStore } from "react"
import {
  ArrowRight,
  CalendarClock,
  Check,
  ChevronDownIcon,
  Clapperboard,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Film,
  HardDrive,
  KeyRound,
  Layers,
  Library,
  Link2,
  Palette,
  ScanSearch,
  Send,
  Settings,
  Sparkles,
  Type,
  Upload,
} from "lucide-react"

import { ThemeToggle } from "@/components/shell"
import { ShortsWall } from "@/components/shorts-wall"
import { buttonVariants } from "@/components/ui/button"
import { SCORE_WEIGHTS } from "@/lib/highlights/score"
import { PRICING, SITE_NAME, SUPPORT_EMAIL } from "@/lib/site"
import { CREATOR_STYLE_PRESETS, type CreatorPreset } from "@/lib/styles/presets"

const noSubscribe = () => () => {}

function CurrentYear() {
  return useSyncExternalStore(
    noSubscribe,
    () => String(new Date().getFullYear()),
    () => "",
  )
}

const PRESET_MEDIA: Record<string, { image: string; pos: string; hookText: string; words: string[]; sampleScore: number }> = {
  "podcast-pop": {
    image: "/yt-23.jpg",
    pos: "object-center",
    hookText: "WHY MOST AI CLIPS FAIL",
    words: ["START", "ON", "THE", "HOOK", "NOT", "THE", "INTRO"],
    sampleScore: 91,
  },
  "punch-caps": {
    image: "/yt-42.jpg",
    pos: "object-top",
    hookText: "CUT THE FIRST 3 SECONDS",
    words: ["SHIP", "DAILY", "LET", "DATA", "DECIDE"],
    sampleScore: 88,
  },
  "clean-editorial": {
    image: "/yt-47.jpg",
    pos: "object-center",
    hookText: "ONE FRAMEWORK THAT STICKS",
    words: ["One", "clear", "idea", "always", "beats", "ten", "noisy", "ones."],
    sampleScore: 86,
  },
  "high-energy": {
    image: "/viral-4.jpg",
    pos: "object-top",
    hookText: "WAIT FOR THE CLUTCH",
    words: ["OH", "NO", "WAIT", "WATCH", "THIS", "FINISH"],
    sampleScore: 94,
  },
}

const SCORE_SIGNALS: { key: keyof typeof SCORE_WEIGHTS; label: string; sample: number; detail: string }[] = [
  { key: "hook", label: "Hook", sample: 94, detail: "Scores opening 4 seconds for tension, questions, numbers, and bold claims." },
  { key: "payoff", label: "Payoff", sample: 90, detail: "Checks the closing 5 seconds for a clear reaction, punchline, or takeaway." },
  { key: "commentary", label: "Commentary", sample: 88, detail: "Measures speech density and clarity across the selected window." },
  { key: "energy", label: "Energy", sample: 85, detail: "Reads FFmpeg astats loudness peaks so flat silence never wins." },
  { key: "scene", label: "Scene cuts", sample: 79, detail: "Counts FFmpeg scene-change cues for visual momentum and pacing." },
  { key: "fit", label: "Length fit", sample: 96, detail: "Rewards clips sitting cleanly inside your preset min/max duration." },
  { key: "boundary", label: "Clean snap", sample: 100, detail: "Confirms start and end land cleanly on transcript segment boundaries." },
]

const PIPELINE_STEPS = [
  {
    num: "01",
    title: "Ingest safely",
    body: "Paste a link to your own YouTube video (including livestreams) or upload a local file. A rights checkbox is required, and direct browser-to-Drive/Blob uploads bypass small request limits.",
    meta: "yt-dlp · Direct upload",
    icon: Link2,
  },
  {
    num: "02",
    title: "Extract & transcribe",
    body: "FFmpeg writes a lightweight 16 kHz mono WAV without loading the whole video into Node. whisper.cpp (large-v3-turbo + Silero VAD) produces word-level timestamps in English, Hindi, and Hinglish.",
    meta: "whisper.cpp · VAD",
    icon: Type,
  },
  {
    num: "03",
    title: "Rank moments with AI",
    body: "Long transcripts are scanned in overlapping windows by your choice of Ollama (local & free), NVIDIA NIM (Kimi K3.1 Pro), or Claude. If no model is reachable, a speech-density heuristic takes over.",
    meta: "Ollama · NIM · Claude",
    icon: Sparkles,
  },
  {
    num: "04",
    title: "Score every signal",
    body: "Optional FFmpeg loudness (astats) and scene-change passes combine with AI ratings into a transparent 7-part breakdown. Scores explain why a moment was chosen—never a hype promise.",
    meta: "7 weighted signals",
    icon: ScanSearch,
  },
  {
    num: "05",
    title: "Snap to full sentences",
    body: "In and out points snap cleanly to transcript segments and word offsets inside your target duration (20–45 s by default, 3–10 clips), keeping complete thoughts without mid-word cuts.",
    meta: "Segment & word snap",
    icon: Clapperboard,
  },
  {
    num: "06",
    title: "Render 1080×1920",
    body: "FFmpeg encodes H.264/AAC vertical Shorts with burned-in ASS captions, active-word highlights, hook banners, optional zoom cuts, audio normalization, blurred/smart/fill crops, logos, and PNG frames.",
    meta: "FFmpeg · ASS captions",
    icon: Film,
  },
]

const CAPABILITIES = [
  {
    icon: Palette,
    eyebrow: "Styles & brand kit",
    title: "Teach Clipsy your exact editing look",
    description:
      "Upload up to 3 sample Shorts and 6 reference images. FFmpeg measures duration and cut pace automatically; with Claude configured, vision analysis infers caption styling, framing, moment brief, and title voice.",
    bullets: [
      "Custom TTF/OTF fonts, logos (corner, size, opacity) & 1080×1920 PNG frames",
      "Word-by-word highlight colors, outline or solid pill box & top hook bar",
      "Pause tightening, filler removal, zoom cuts & audio normalization toggles",
    ],
  },
  {
    icon: Library,
    eyebrow: "Review library",
    title: "Edit before a single frame goes public",
    description:
      "Every generated clip waits in your Library with its video preview, full 7-signal score breakdown, editable titles, descriptions, hashtags, and in/out timestamps. Adjust a cut and regenerate in one click.",
    bullets: [
      "Side-by-side preview, transcript timing & AI rationale",
      "One-click re-render after changing clip boundaries or metadata",
      "Download clean 1080×1920 MP4s or queue approved clips for publishing",
    ],
  },
  {
    icon: Send,
    eyebrow: "Safe publishing",
    title: "Direct YouTube Shorts + Studio export",
    description:
      "Connect your channel with encrypted Google OAuth tokens. Manual review is on by default, new uploads start private, and the first public upload asks for confirmation. Duplicate markers prevent double posting.",
    bullets: [
      "Schedule uploads, monitor daily API quota & inspect upload history",
      "Unique cleepsy:<clip id> marker guards retries against duplicate uploads",
      "Zero-quota YouTube Studio export with formatted title, description & hashtags",
    ],
  },
  {
    icon: HardDrive,
    eyebrow: "Flexible storage",
    title: "Store footage where it makes sense",
    description:
      "Keep everything on disk locally, save heavy sources and rendered Shorts directly into each creator's Google Drive, or deploy with Vercel Blob and Cloudflare R2 with automatic retention sweeps.",
    bullets: [
      "Local disk (STORAGE_DIR) for zero-cost desktop editing",
      "User Google Drive ('Clipsy' folder) with ranged video streaming",
      "Vercel Blob auto-cleanup & private Cloudflare R2 with signed links",
    ],
  },
  {
    icon: Layers,
    eyebrow: "Resilient queue & workers",
    title: "Background jobs that recover cleanly",
    description:
      "All import, transcription, style analysis, rendering, and upload tasks run through a Postgres job queue with exponential backoff, heartbeat monitoring, and automatic recovery for interrupted jobs.",
    bullets: [
      "Inline worker inside npm run dev for effortless local use",
      "Standalone Dockerfile.worker for 24/7 external execution",
      "On-demand Vercel Sandbox cloud worker with signed idle callback",
    ],
  },
  {
    icon: KeyRound,
    eyebrow: "Multi-user & billing",
    title: "Built to run solo or as a SaaS",
    description:
      "Per-user data isolation powered by Google OAuth and HMAC-signed HttpOnly cookies. Host allowlisting, same-origin checks, and role-based settings keep server controls admin-only.",
    bullets: [
      "Dual billing support: Stripe (USD Checkout & Portal) + PayU India (INR)",
      "Per-minute source video usage ledger with Free & Pro plan gates",
      "Server-side webhook signature verification & replay protection",
    ],
  },
]

type RunModeId = "local" | "cloud"

const RUN_MODES: Record<
  RunModeId,
  {
    label: string
    badge: string
    summary: string
    commandTitle: string
    command: string
    specs: { k: string; v: string }[]
  }
> = {
  local: {
    label: "Local Studio",
    badge: "No paid APIs",
    summary:
      "Runs on 127.0.0.1 on macOS Apple Silicon (16 GB). Uses whisper.cpp with Metal, local Ollama ranking, FFmpeg rendering, Postgres, and local disk—plus an optional Cloudflare quick tunnel for phone access.",
    commandTitle: "Quick start",
    command: `git clone <your-repo-url> cleepsy
cd cleepsy
bash scripts/setup-mac.sh
bash scripts/doctor
npm run dev`,
    specs: [
      { k: "Transcription", v: "whisper.cpp large-v3-turbo (Metal + Silero VAD)" },
      { k: "AI ranking", v: "Local Ollama (e.g. llama3.2:3b) or heuristic fallback" },
      { k: "Storage", v: "Local disk via STORAGE_DIR" },
      { k: "Worker", v: "Inline inside npm run dev" },
      { k: "Remote access", v: "npm run tunnel (Cloudflare quick tunnel)" },
    ],
  },
  cloud: {
    label: "Cloud Multi-User",
    badge: "SaaS-ready",
    summary:
      "Deploy the Next.js web app separately from heavy FFmpeg/Whisper processing. Users sign in with Google, store heavy media in Drive/R2/Blob, run jobs on Docker or Vercel Sandbox, and upgrade via Stripe or PayU.",
    commandTitle: "External worker",
    command: `docker build -f Dockerfile.worker -t cleepsy-worker .
docker run --env-file .env.worker cleepsy-worker

# Web app environment
CLEEPSY_WORKER="external"
STORAGE_DRIVER="r2" # or blob / drive`,
    specs: [
      { k: "Auth & roles", v: "Google OAuth + HMAC sessions + ADMIN_EMAILS" },
      { k: "AI ranking", v: "NVIDIA NIM (Kimi K3.1 Pro) or Claude API" },
      { k: "Storage", v: "User Google Drive, Vercel Blob, or Cloudflare R2" },
      { k: "Worker", v: "Dockerfile.worker or on-demand Vercel Sandbox" },
      { k: "Billing", v: "Stripe (USD) & PayU India (INR) with usage ledger" },
    ],
  },
}

const FAQS = [
  {
    q: "What videos work best with Clipsy?",
    a: "Long-form gameplay VODs, podcasts, commentary, reactions, tech breakdowns, tutorials, and recorded livestreams. Clipsy transcribes English, Hindi, and Hinglish (and explicitly forces Hindi script over Urdu in Whisper).",
  },
  {
    q: "Can I use it without paying for AI APIs?",
    a: "Yes. Locally, Clipsy pairs whisper.cpp (Metal) with Ollama for zero-API-cost ranking. If Ollama or a cloud key is unavailable, it still finishes the job using a speech-density heuristic and labels the clip clearly.",
  },
  {
    q: "What counts toward the monthly minutes?",
    a: "The duration of each source video you process. A 45-minute stream uses 45 minutes regardless of how many Shorts come out of it. On Free, you get 1 video (1 reel) up to 60 source minutes; unused monthly Pro minutes do not roll over.",
  },
  {
    q: "Can I paste any YouTube URL?",
    a: "No—links require confirming rights to the footage, and hosted setups restrict links to videos from your connected YouTube channel. For other videos you own or have permission to reuse, upload the file directly. Clipsy never bypasses DRM.",
  },
  {
    q: "Does Clipsy post to YouTube automatically without asking?",
    a: "No. Manual review is enabled by default, new uploads default to private, and your first public upload prompts a confirmation dialog. You can also export formatted metadata directly to YouTube Studio without using API quota.",
  },
  {
    q: "Are highlight scores a guarantee of views?",
    a: "No. Scores transparently show why a moment was selected across hook, payoff, commentary, energy, scene cuts, duration fit, and boundary snap. Actual performance depends on your content, audience, and platform.",
  },
]

const NAV_LINKS = [
  { href: "#styles", label: "Styles" },
  { href: "#pipeline", label: "Pipeline" },
  { href: "#features", label: "Features" },
  { href: "#architecture", label: "Deploy" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
]

function activeWordIndex(wordCount: number, reduceMotion: boolean) {
  return reduceMotion ? Math.min(2, Math.max(0, wordCount - 1)) : 0
}

function CaptionOverlay({ preset, wordIndex }: { preset: CreatorPreset; wordIndex: number }) {
  const media = PRESET_MEDIA[preset.id] ?? PRESET_MEDIA["podcast-pop"]
  const { captions } = preset.profile
  const chunkSize = Math.max(1, captions.wordsPerLine)
  const chunkStart = Math.floor(wordIndex / chunkSize) * chunkSize
  const visibleWords = media.words.slice(chunkStart, chunkStart + chunkSize)

  const positionClass =
    captions.position === "top"
      ? "top-16"
      : captions.position === "middle"
        ? "top-1/2 -translate-y-1/2"
        : "bottom-12"

  const fontFamily =
    captions.font.toLowerCase().includes("impact")
      ? 'Impact, "Arial Black", "Montserrat", sans-serif'
      : '"Montserrat", system-ui, sans-serif'

  const shadowWidth = Math.max(1, Math.round(captions.outlineWidth * 0.35))
  const textShadow = captions.box
    ? "none"
    : `-${shadowWidth}px -${shadowWidth}px 0 ${captions.outlineColor}, ${shadowWidth}px -${shadowWidth}px 0 ${captions.outlineColor}, -${shadowWidth}px ${shadowWidth}px 0 ${captions.outlineColor}, ${shadowWidth}px ${shadowWidth}px 0 ${captions.outlineColor}, 0 4px 14px rgba(0,0,0,0.65)`

  return (
    <div className={`pointer-events-none absolute inset-x-3 z-20 flex justify-center ${positionClass}`}>
      <p
        className="px-2.5 py-1 text-center leading-[1.08] tracking-tight"
        style={{
          fontFamily,
          fontSize: captions.sizePx >= 80 ? "1.35rem" : captions.sizePx <= 60 ? "1.02rem" : "1.22rem",
          fontWeight: captions.bold ? 900 : 600,
          textTransform: captions.uppercase ? "uppercase" : "none",
          backgroundColor: captions.box ? captions.boxColor : "transparent",
          textShadow,
        }}
      >
        {visibleWords.map((word, idx) => {
          const globalIndex = chunkStart + idx
          const active = globalIndex === wordIndex && Boolean(captions.highlightColor)
          return (
            <span
              key={`${word}-${globalIndex}`}
              className="mx-[0.16em] inline-block transition-transform duration-150"
              style={{
                color: active ? captions.highlightColor : captions.color,
                transform: active ? "scale(1.07)" : "scale(1)",
              }}
            >
              {word}
            </span>
          )
        })}
      </p>
    </div>
  )
}

function InteractiveStudioShowcase() {
  const [selectedId, setSelectedId] = useState<string>(CREATOR_STYLE_PRESETS[0]?.id ?? "podcast-pop")
  const [wordIndex, setWordIndex] = useState(0)

  const preset = CREATOR_STYLE_PRESETS.find((item) => item.id === selectedId) ?? CREATOR_STYLE_PRESETS[0]
  const media = PRESET_MEDIA[preset.id] ?? PRESET_MEDIA["podcast-pop"]
  const { captions, hook, edit, clip, layout } = preset.profile

  useEffect(() => {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
    if (reduceMotion) {
      const kick = setTimeout(() => setWordIndex(activeWordIndex(media.words.length, true)), 0)
      return () => clearTimeout(kick)
    }
    const reset = setTimeout(() => setWordIndex(0), 0)
    const timer = setInterval(() => {
      setWordIndex((current) => (current + 1) % media.words.length)
    }, 520)
    return () => {
      clearTimeout(reset)
      clearInterval(timer)
    }
  }, [preset.id, media.words.length])

  const editFlags = [
    { label: "Tighten pauses", on: edit.tightenPauses },
    { label: "Remove fillers", on: edit.removeFillers },
    { label: `Zoom cuts (${edit.zoomPct}%)`, on: edit.zoomCuts },
    { label: "Normalize audio", on: edit.normalizeAudio },
  ]

  return (
    <section id="styles" className="scroll-mt-16 border-b border-border bg-background py-20 md:py-24">
      <div className="mx-auto w-full max-w-6xl px-4 md:px-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-brand-ink uppercase">
              Interactive style &amp; score preview
            </p>
            <h2 className="mt-2 font-display text-3xl font-bold md:text-4xl">
              Your look, burned in. Every cut explained.
            </h2>
            <p className="mt-3 text-base text-muted-foreground">
              Switch between Clipsy&apos;s built-in creator presets below—the exact profiles rendered by FFmpeg and ASS subtitles—or train your own style from 3 sample Shorts and 6 reference images.
            </p>
          </div>
          <Link href="/styles" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Open style editor
            <ArrowRight className="size-3.5" />
          </Link>
        </div>

        <div className="mt-8 flex flex-wrap gap-2">
          {CREATOR_STYLE_PRESETS.map((item) => {
            const active = item.id === preset.id
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedId(item.id)}
                className={`cursor-pointer border px-3.5 py-2 text-left transition-all duration-150 outline-none focus-visible:ring-1 focus-visible:ring-foreground ${
                  active
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-card text-foreground hover:border-foreground/50"
                }`}
              >
                <span className="block font-display text-sm font-semibold leading-none">{item.name}</span>
                <span
                  className={`mt-1 block font-mono text-[10px] tracking-[0.06em] uppercase ${
                    active ? "text-primary" : "text-muted-foreground"
                  }`}
                >
                  {item.badge}
                </span>
              </button>
            )
          })}
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-[310px_1fr]">
          {/* 9:16 Live Frame Mockup */}
          <div className="mx-auto w-full max-w-[310px] border border-foreground/25 bg-[#060b0a] p-2.5 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.65)]">
            <div className="relative aspect-[9/16] overflow-hidden border border-white/15 bg-[#0b1412]">
              {layout === "blur" ? (
                <>
                  <Image
                    src={media.image}
                    alt=""
                    fill
                    sizes="300px"
                    unoptimized
                    className="scale-110 object-cover opacity-55 blur-xl"
                  />
                  <div className="absolute inset-x-0 top-1/2 aspect-video -translate-y-1/2 overflow-hidden border-y border-white/20">
                    <Image
                      src={media.image}
                      alt={`${preset.name} preview frame`}
                      fill
                      sizes="300px"
                      unoptimized
                      className={`object-cover ${media.pos}`}
                    />
                  </div>
                </>
              ) : (
                <Image
                  src={media.image}
                  alt={`${preset.name} preview frame`}
                  fill
                  sizes="300px"
                  unoptimized
                  className={`object-cover transition-transform duration-500 ${media.pos} ${layout === "smart" ? "scale-105" : "scale-100"}`}
                />
              )}

              <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/65" />

              {/* Top chrome */}
              <div className="relative z-20 flex items-center justify-between p-2.5">
                <span className="border border-white/20 bg-black/70 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tracking-[0.06em] text-primary uppercase">
                  1080×1920 · {layout}
                </span>
                <span className="border border-white/20 bg-black/70 px-1.5 py-0.5 font-mono text-[9.5px] text-white tabular-nums">
                  {clip.minSec}–{clip.maxSec}s
                </span>
              </div>

              {/* Hook banner */}
              {hook.enabled ? (
                <div className="pointer-events-none absolute inset-x-4 top-11 z-20 flex justify-center">
                  <span
                    className="px-2.5 py-1 text-center font-mono text-[10px] font-extrabold tracking-[0.04em] uppercase shadow-md"
                    style={{
                      backgroundColor: hook.boxColor,
                      color: hook.color,
                    }}
                  >
                    {media.hookText} · {hook.seconds}s
                  </span>
                </div>
              ) : null}

              {/* Animated burned-in captions */}
              <CaptionOverlay preset={preset} wordIndex={wordIndex} />

              {/* Bottom bar */}
              <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-between border-t border-white/15 bg-black/75 px-3 py-2 backdrop-blur-xs">
                <span className="font-mono text-[9.5px] tracking-[0.06em] text-white/80 uppercase">
                  {captions.font} · {captions.wordsPerLine}w/line
                </span>
                <span className="font-mono text-[10px] font-bold text-primary tabular-nums">
                  Score {media.sampleScore}/100
                </span>
              </div>
            </div>
          </div>

          {/* Right side: Preset details + Real 7-signal score breakdown */}
          <div className="grid gap-6">
            <div className="border border-border bg-card p-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                <div>
                  <p className="font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase">
                    Selected preset
                  </p>
                  <h3 className="mt-1 font-display text-2xl font-bold">{preset.name}</h3>
                </div>
                <span className="border border-foreground/20 bg-primary px-2 py-1 font-mono text-[10px] font-semibold tracking-[0.08em] text-primary-foreground uppercase">
                  {layout} framing
                </span>
              </div>
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{preset.tagline}</p>

              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                {editFlags.map((flag) => (
                  <div
                    key={flag.label}
                    className={`flex items-center justify-between border px-3 py-2 font-mono text-[11px] ${
                      flag.on ? "border-foreground/25 bg-accent text-foreground" : "border-border bg-muted/40 text-muted-foreground"
                    }`}
                  >
                    <span>{flag.label}</span>
                    <span className={flag.on ? "font-bold text-brand-ink" : ""}>{flag.on ? "ON" : "OFF"}</span>
                  </div>
                ))}
              </div>

              <div className="mt-5 border border-border bg-muted/40 p-3.5">
                <p className="font-mono text-[10px] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                  AI moment brief
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-foreground/90">{preset.profile.brief}</p>
              </div>
            </div>

            <div className="border border-border bg-card p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <p className="font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase">
                    Explainable ranking · real weights
                  </p>
                  <h3 className="mt-1 font-display text-lg font-semibold">
                    Why Clipsy kept this moment
                  </h3>
                </div>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  Weights sum to 100%
                </span>
              </div>

              <div className="mt-5 space-y-3">
                {SCORE_SIGNALS.map((signal) => {
                  const weightPct = Math.round(SCORE_WEIGHTS[signal.key] * 100)
                  return (
                    <div key={signal.key} className="grid gap-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="font-medium text-foreground">
                          {signal.label}{" "}
                          <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                            ({weightPct}% weight)
                          </span>
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-foreground tabular-nums">
                          {signal.sample}/100
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden border border-border bg-muted">
                        <div
                          className="h-full bg-primary transition-all duration-300"
                          style={{ width: `${signal.sample}%` }}
                        />
                      </div>
                      <p className="text-[11.5px] text-muted-foreground">{signal.detail}</p>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function RunModesSection() {
  const [mode, setMode] = useState<RunModeId>("local")
  const [copied, setCopied] = useState(false)
  const current = RUN_MODES[mode]

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(current.command)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section id="architecture" className="scroll-mt-16 border-b border-border bg-muted/35 py-20 md:py-24">
      <div className="mx-auto w-full max-w-6xl px-4 md:px-8">
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-brand-ink uppercase">
              Deployment architecture
            </p>
            <h2 className="mt-2 font-display text-3xl font-bold md:text-4xl">
              Run free on your Mac, or scale to the cloud.
            </h2>
            <p className="mt-3 text-base text-muted-foreground">
              The exact same codebase powers a zero-cost single-machine desktop studio and a multi-user SaaS with split web/worker infrastructure.
            </p>
          </div>
          <div className="inline-flex border border-border bg-card p-1">
            {(["local", "cloud"] as const).map((id) => {
              const active = id === mode
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setMode(id)
                    setCopied(false)
                  }}
                  className={`cursor-pointer px-3.5 py-2 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase transition-colors outline-none focus-visible:ring-1 focus-visible:ring-foreground ${
                    active ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {RUN_MODES[id].label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          <div className="border border-border bg-card p-6">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="font-display text-2xl font-bold">{current.label}</h3>
              <span className="border border-foreground/20 bg-primary px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.08em] text-primary-foreground uppercase">
                {current.badge}
              </span>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{current.summary}</p>
            <dl className="mt-6 divide-y divide-border border-t border-border">
              {current.specs.map((row) => (
                <div key={row.k} className="grid gap-1 py-3 sm:grid-cols-[140px_1fr] sm:items-baseline">
                  <dt className="font-mono text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                    {row.k}
                  </dt>
                  <dd className="text-sm text-foreground">{row.v}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="flex flex-col border border-foreground/20 bg-[#060b0a] text-[#f6f8f2]">
            <div className="flex items-center justify-between border-b border-white/15 px-4 py-3">
              <span className="font-mono text-[10.5px] font-semibold tracking-[0.1em] text-[#2dd4bf] uppercase">
                {current.commandTitle}
              </span>
              <button
                type="button"
                onClick={copyCommand}
                className="inline-flex cursor-pointer items-center gap-1.5 border border-white/20 px-2.5 py-1 font-mono text-[10px] tracking-[0.06em] text-white/85 uppercase transition-colors hover:border-[#2dd4bf] hover:text-[#2dd4bf]"
              >
                {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <pre className="flex-1 overflow-x-auto p-5 font-mono text-[12.5px] leading-relaxed text-[#ccfbf1]">
              <code>{current.command}</code>
            </pre>
            <div className="border-t border-white/15 px-4 py-3 font-mono text-[10.5px] text-white/60">
              {mode === "local"
                ? "scripts/setup-mac.sh uses Homebrew only, checks free disk, and never calls sudo."
                : "Worker reports heartbeats every minute; Overview flags offline workers immediately."}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* Sticky header */}
      <header className="sticky top-0 z-40 border-b border-border/80 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4 md:px-8">
          <Link href="/welcome" className="group flex shrink-0 items-center gap-2.5 outline-none">
            <Image
              src="/logo.png"
              alt=""
              width={28}
              height={28}
              unoptimized
              priority
              className="size-7 transition-transform duration-200 group-hover:scale-105 group-hover:-rotate-3"
            />
            <span className="font-display text-[17px] font-bold tracking-[-0.03em]">{SITE_NAME}</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 lg:flex">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="px-3 py-1.5 font-mono text-[11px] font-medium tracking-[0.06em] text-muted-foreground uppercase transition-colors hover:text-foreground"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              href="/login"
              className={`hidden sm:inline-flex ${buttonVariants({ variant: "outline", size: "sm" })}`}
            >
              Sign in
            </Link>
            <Link href="/" className={buttonVariants({ size: "sm" })}>
              Open studio
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Full-bleed Hero */}
        <section className="relative overflow-hidden border-b border-border bg-[#060b0a] text-white">
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden opacity-60">
            <ShortsWall variant="login" />
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-black/58" />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/75 via-black/45 to-[#060b0a]"
          />

          <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-col items-start px-4 py-20 md:px-8 md:py-28 lg:py-32">
            <div className="animate-rise inline-flex items-center gap-2 border border-white/20 bg-black/65 px-3 py-1.5 font-mono text-[10.5px] font-semibold tracking-[0.12em] text-[#2dd4bf] uppercase backdrop-blur-xs">
              <span className="size-1.5 animate-pulse-dot bg-[#2dd4bf]" aria-hidden />
              Local-first · Cloud-ready AI Shorts studio
            </div>

            <h1 className="animate-rise mt-6 max-w-3xl font-display text-4xl leading-[1.03] font-bold tracking-[-0.035em] text-white sm:text-5xl md:text-6xl lg:text-7xl">
              Turn long videos into{" "}
              <span className="bg-logo-gradient bg-clip-text text-transparent">
                Shorts
              </span>{" "}
              that hold attention.
            </h1>

            <p className="animate-rise mt-6 max-w-2xl text-base leading-relaxed text-white/80 sm:text-lg">
              {SITE_NAME} transcribes your gameplay, podcasts, commentary, reactions, and livestreams in English, Hindi, and Hinglish—ranks the strongest moments with explainable scores, renders 1080×1920 clips with burned-in captions in your own style, and queues them safely for YouTube Shorts.
            </p>

            <div className="animate-rise mt-8 flex flex-wrap items-center gap-3">
              <Link href="/login" className={buttonVariants({ size: "lg" })}>
                Make your first reel free
                <ArrowRight className="size-4" />
              </Link>
              <a
                href="#pipeline"
                className="inline-flex h-10 items-center gap-2 border border-white/30 bg-black/55 px-4 font-mono text-[11.5px] font-semibold tracking-[0.06em] text-white uppercase backdrop-blur-xs transition-colors hover:border-white hover:bg-white hover:text-black"
              >
                See how it works
              </a>
            </div>

            {/* Proof bar */}
            <div className="animate-rise mt-14 grid w-full grid-cols-2 gap-px border border-white/20 bg-white/15 md:grid-cols-4">
              {[
                { label: "Output format", value: "1080×1920 H.264" },
                { label: "Languages", value: "EN · HI · Hinglish" },
                { label: "Ranking model", value: "7 explainable signals" },
                { label: "Starter plan", value: "1 free reel · $0" },
              ].map((stat) => (
                <div key={stat.label} className="bg-black/75 px-4 py-4 backdrop-blur-xs">
                  <p className="font-mono text-[10px] tracking-[0.12em] text-white/60 uppercase">
                    {stat.label}
                  </p>
                  <p className="mt-1 font-display text-base font-semibold text-white tabular-nums sm:text-lg">
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Interactive Style & Score Showcase */}
        <InteractiveStudioShowcase />

        {/* 6-Step Pipeline */}
        <section id="pipeline" className="scroll-mt-16 border-b border-border bg-muted/35 py-20 md:py-24">
          <div className="mx-auto w-full max-w-6xl px-4 md:px-8">
            <div className="max-w-2xl">
              <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-brand-ink uppercase">
                How a clip is chosen
              </p>
              <h2 className="mt-2 font-display text-3xl font-bold md:text-4xl">
                Six predictable steps from raw VOD to Shorts.
              </h2>
              <p className="mt-3 text-base text-muted-foreground">
                No black-box magic. Every stage runs as an observable background job with retries, logs, and exact timing saved in Postgres.
              </p>
            </div>

            <div className="mt-10 grid gap-px border border-border bg-border md:grid-cols-2 lg:grid-cols-3">
              {PIPELINE_STEPS.map((step) => {
                const Icon = step.icon
                return (
                  <article key={step.num} className="flex flex-col bg-card p-6">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold tracking-[0.08em] text-brand-ink tabular-nums">
                        {step.num}
                      </span>
                      <span className="flex size-8 items-center justify-center border border-border bg-muted text-foreground">
                        <Icon className="size-4" strokeWidth={1.8} />
                      </span>
                    </div>
                    <h3 className="mt-5 font-display text-xl font-bold">{step.title}</h3>
                    <p className="mt-2 flex-1 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
                    <p className="mt-5 border-t border-border pt-3 font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase">
                      {step.meta}
                    </p>
                  </article>
                )
              })}
            </div>
          </div>
        </section>

        {/* Full Feature Grid */}
        <section id="features" className="scroll-mt-16 border-b border-border bg-background py-20 md:py-24">
          <div className="mx-auto w-full max-w-6xl px-4 md:px-8">
            <div className="max-w-2xl">
              <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-brand-ink uppercase">
                Everything inside {SITE_NAME}
              </p>
              <h2 className="mt-2 font-display text-3xl font-bold md:text-4xl">
                A complete creator studio—not just a clip splitter.
              </h2>
              <p className="mt-3 text-base text-muted-foreground">
                From style cloning and word-timed captions to encrypted YouTube OAuth, cloud storage, and multi-user billing.
              </p>
            </div>

            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {CAPABILITIES.map((cap) => {
                const Icon = cap.icon
                return (
                  <article key={cap.title} className="flex flex-col border border-border bg-card p-6 transition-colors hover:border-foreground/40">
                    <div className="flex items-center gap-2.5">
                      <span className="flex size-9 shrink-0 items-center justify-center bg-primary text-primary-foreground">
                        <Icon className="size-4" strokeWidth={2.1} />
                      </span>
                      <span className="font-mono text-[10.5px] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                        {cap.eyebrow}
                      </span>
                    </div>
                    <h3 className="mt-5 font-display text-xl font-bold">{cap.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{cap.description}</p>
                    <ul className="mt-5 space-y-2 border-t border-border pt-4">
                      {cap.bullets.map((bullet) => (
                        <li key={bullet} className="flex gap-2.5 text-xs leading-relaxed text-foreground/90">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-brand-ink" strokeWidth={2.5} />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                )
              })}
            </div>

            {/* AI Providers Strip */}
            <div className="mt-10 grid gap-px border border-border bg-border md:grid-cols-4">
              <div className="bg-foreground p-5 text-background">
                <p className="font-mono text-[10px] tracking-[0.12em] text-primary uppercase">
                  Pluggable AI
                </p>
                <p className="mt-1.5 font-display text-lg font-bold">
                  Swap ranking models via one env var.
                </p>
              </div>
              {[
                { name: "Ollama (Local)", detail: "Runs on your Mac with zero API bills. Auto-detected from the local daemon." },
                { name: "NVIDIA NIM", detail: "Uses moonshotai/kimi-k3.1-pro with automatic retry on 503 queue limits." },
                { name: "Anthropic Claude", detail: "Ranks transcripts and powers vision-based style analysis from sample Shorts." },
              ].map((provider) => (
                <div key={provider.name} className="bg-card p-5">
                  <p className="font-display text-base font-bold">{provider.name}</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{provider.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Interactive Local vs Cloud Architecture */}
        <RunModesSection />

        {/* Safety & Honesty Band */}
        <section className="border-b border-border bg-background py-14">
          <div className="mx-auto w-full max-w-6xl px-4 md:px-8">
            <div className="grid gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
              {[
                { icon: Upload, title: "Rights-checked imports", body: "Requires explicit confirmation that you own or have permission to reuse the source video." },
                { icon: Settings, title: "No DRM bypass", body: "Private or protected videos fail cleanly and prompt local upload instead of bypassing controls." },
                { icon: CalendarClock, title: "Private by default", body: "Manual review stays on and YouTube uploads default to private until you confirm public posting." },
                { icon: Download, title: "Own your outputs", body: "Encrypted OAuth tokens, direct MP4 downloads, and honest scores—not promises of viral views." },
              ].map((item) => {
                const Icon = item.icon
                return (
                  <div key={item.title} className="bg-card p-6">
                    <Icon className="size-4 text-brand-ink" strokeWidth={2.2} />
                    <h3 className="mt-3 font-display text-base font-bold">{item.title}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{item.body}</p>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-16 border-b border-border bg-muted/35 py-20 md:py-24">
          <div className="mx-auto w-full max-w-6xl px-4 md:px-8">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div className="max-w-2xl">
                <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-brand-ink uppercase">
                  Pricing
                </p>
                <h2 className="mt-2 font-display text-3xl font-bold md:text-4xl">
                  Start free. Upgrade when you post every week.
                </h2>
                <p className="mt-3 text-base text-muted-foreground">
                  Billing stays completely off when self-hosting locally. On hosted plans, pay globally with Stripe or in INR via PayU.
                </p>
              </div>
              <Link href="/pricing" className={buttonVariants({ variant: "outline", size: "sm" })}>
                Full pricing details
                <ExternalLink className="size-3.5" />
              </Link>
            </div>

            <div className="mt-10 grid gap-5 md:grid-cols-2">
              <div className="flex flex-col border border-border bg-card p-7">
                <h3 className="font-mono text-xs font-semibold tracking-[0.08em] uppercase">Free</h3>
                <p className="mt-1 text-sm text-muted-foreground">See what {SITE_NAME} finds in your footage.</p>
                <p className="mt-6 flex items-baseline gap-2">
                  <span className="font-display text-5xl font-bold tabular-nums">$0</span>
                  <span className="text-sm text-muted-foreground">forever</span>
                </p>
                <ul className="mt-6 flex-1 space-y-3">
                  {[
                    `${PRICING.freeVideos} free video (${PRICING.freeReels} vertical reel, on us)`,
                    `Up to ${PRICING.freeSourceMinutes} minutes of source video`,
                    "Paste a link to your own YouTube video, or upload a file",
                    "AI picks moments and shows the 7-signal score breakdown",
                    "1080×1920 with burned-in captions & MP4 download",
                  ].map((text) => (
                    <li key={text} className="flex gap-3 text-sm">
                      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center bg-primary text-primary-foreground">
                        <Check className="size-3" />
                      </span>
                      {text}
                    </li>
                  ))}
                </ul>
                <Link href="/create" className={`mt-8 w-full ${buttonVariants({ variant: "outline", size: "lg" })}`}>
                  Make your first reel
                </Link>
              </div>

              <div className="relative flex flex-col border border-foreground bg-card p-7">
                <span className="absolute -top-3 left-7 border border-foreground/20 bg-primary px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.08em] text-primary-foreground uppercase">
                  Most popular
                </span>
                <h3 className="font-mono text-xs font-semibold tracking-[0.08em] uppercase">Pro</h3>
                <p className="mt-1 text-sm text-muted-foreground">For creators who stream or upload every week.</p>
                <p className="mt-6 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-display text-5xl font-bold tabular-nums">${PRICING.proMonthlyUsd}</span>
                  <span className="text-sm text-muted-foreground">
                    / month · ₹{PRICING.proMonthlyInr.toLocaleString("en-IN")} via PayU India
                  </span>
                </p>
                <ul className="mt-6 flex-1 space-y-3">
                  {[
                    { text: `${PRICING.proSourceMinutes} source minutes every month (about 10 long sessions)` },
                    { text: "Unlimited vertical reels from those minutes" },
                    { text: "Direct posting & scheduling to YouTube Shorts" },
                    { text: "Custom brand styles, fonts, logos & PNG frames" },
                    { text: "Instagram & Facebook Reels: download now, direct posting soon", soon: true },
                    { text: "Cancel any time" },
                  ].map((item) => (
                    <li key={item.text} className="flex gap-3 text-sm">
                      <span
                        className={`mt-0.5 flex size-5 shrink-0 items-center justify-center ${
                          item.soon ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground"
                        }`}
                      >
                        {item.soon ? <Clock className="size-3" /> : <Check className="size-3" />}
                      </span>
                      {item.text}
                    </li>
                  ))}
                </ul>
                <Link href="/billing" className={`mt-8 w-full ${buttonVariants({ size: "lg" })}`}>
                  <CreditCard className="size-4" />
                  Go Pro
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-16 border-b border-border bg-background py-20 md:py-24">
          <div className="mx-auto w-full max-w-3xl px-4 md:px-8">
            <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-brand-ink uppercase">
              Questions
            </p>
            <h2 className="mt-2 font-display text-3xl font-bold md:text-4xl">
              Frequently asked questions
            </h2>
            <div className="mt-8 divide-y divide-border border-y border-border">
              {FAQS.map((item) => (
                <details key={item.q} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-display text-base font-semibold outline-none focus-visible:text-brand-ink [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
                  </summary>
                  <p className="mt-3 pr-8 text-sm leading-relaxed text-muted-foreground">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="bg-[#060b0a] py-20 text-white md:py-24">
          <div className="mx-auto flex w-full max-w-6xl flex-col items-start justify-between gap-8 px-4 md:flex-row md:items-center md:px-8">
            <div className="max-w-2xl">
              <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-[#2dd4bf] uppercase">
                Ready to clip?
              </p>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white md:text-5xl">
                Stop scrubbing 2-hour VODs by hand.
              </h2>
              <p className="mt-3 text-base text-white/75">
                Sign in with Google and cut your first 1080×1920 vertical reel free—or clone {SITE_NAME} and run the entire stack locally.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href="/login" className={buttonVariants({ size: "lg" })}>
                Start free
                <ArrowRight className="size-4" />
              </Link>
              <Link
                href="/pricing"
                className="inline-flex h-10 items-center gap-2 border border-white/30 px-4 font-mono text-[11.5px] font-semibold tracking-[0.06em] text-white uppercase transition-colors hover:border-white hover:bg-white hover:text-black"
              >
                Compare plans
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-border bg-background">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-7 text-sm text-muted-foreground md:px-8">
          <div className="flex items-center gap-2.5">
            <Image src="/logo.png" alt="" width={20} height={20} unoptimized className="size-5" />
            <span>
              © <CurrentYear /> {SITE_NAME}
            </span>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
            <Link href="/login" className="hover:text-foreground">Sign in</Link>
            <Link href="/pricing" className="hover:text-foreground">Pricing</Link>
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <Link href="/cookies" className="hover:text-foreground">Cookies</Link>
            <Link href="/dmca" className="hover:text-foreground">DMCA</Link>
            <Link href="/data-deletion" className="hover:text-foreground">Data Deletion</Link>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="hover:text-foreground">Contact</a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
