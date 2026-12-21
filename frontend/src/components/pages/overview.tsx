"use client"

import Image from "next/image"
import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { ArrowRight, Clapperboard } from "lucide-react"
import { toast } from "sonner"

import { apiUrl } from "@/lib/api-client"
import { api, formatClock } from "@/components/format"
import { ImportForm } from "@/components/import-form"
import { buttonVariants } from "@/components/ui/button"
import { Notice, PageHeader, Section, Skeleton, StatusDot } from "@/components/ui/page"

type RecentClip = {
  id: string
  title: string
  status: string
  startSec: number
  endSec: number
  confidence: number
  sourceTitle: string
  rendered: boolean
}

type Overview = {
  counts: { sources: number; clips: number; pendingApprovals: number; scheduled: number; published: number }
  /** Null until an external worker has reported in. */
  disk: { freeBytes: number; warnBytes: number; warn: boolean; blocked: boolean; path: string } | null
  activeJobs: { id: string; type: string; status: string; progress: number; message: string }[]
  recentClips: RecentClip[]
  youtube: { connected: boolean; channelTitle: string }
  guest?: boolean
  ai?: { provider: "groq" | "claude" | "nvidia" | "ollama"; model: string; configured: boolean }
  tools: Tools | null
  worker: {
    mode: "inline" | "external" | "sandbox"
    online: boolean
    lastSeenAt: string | null
    host: string | null
    state?: "online" | "standby" | "waking" | "offline"
    stale?: boolean
  }
}

type Tools = { ffmpeg: string | null; ytdlp: string | null; ai: string | null; whisperBinary: string | null; whisperModel: string | null }

type CountKey = keyof Overview["counts"]

const stats: { key: CountKey; label: string; href: string }[] = [
  { key: "sources", label: "Videos", href: "/library" },
  { key: "clips", label: "Clips", href: "/library" },
  { key: "pendingApprovals", label: "To review", href: "/library" },
  { key: "scheduled", label: "Scheduled", href: "/publishing" },
  { key: "published", label: "Published", href: "/publishing" },
]

const jobLabels: Record<string, string> = {
  import_youtube: "Downloading video",
  process_video: "Finding the best moments",
  render_clip: "Rendering a clip",
  upload_youtube: "Uploading to YouTube",
  analyze_style: "Learning a style",
}

const toolList: { key: keyof Tools; label: string }[] = [
  { key: "ffmpeg", label: "FFmpeg" },
  { key: "ytdlp", label: "yt-dlp" },
  { key: "whisperBinary", label: "whisper.cpp" },
  { key: "whisperModel", label: "Whisper model" },
  { key: "ai", label: "AI ranking" },
]

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`

function summary(data: Overview) {
  const running = data.activeJobs.find((job) => job.status === "running")
  if (running) return `${jobLabels[running.type] ?? "Working"} · ${running.progress}%`
  const review = data.counts.pendingApprovals
  if (review > 0) return `${review} ${review === 1 ? "clip is" : "clips are"} ready for your review.`
  if (data.counts.sources === 0) return "Start with a video you own. Clipsy does the cutting."
  return "You're all caught up."
}

function clipBadge(status: string) {
  switch (status) {
    case "ready":
      return { label: "Review", className: "bg-primary text-primary-foreground" }
    case "failed":
      return { label: "Failed", className: "bg-destructive text-white" }
    case "approved":
      return { label: "Approved", className: "bg-background/90 text-foreground" }
    case "published":
    case "uploaded":
      return { label: "Posted", className: "bg-foreground text-background" }
    default:
      return null
  }
}

/** A flat drawing of what Clipsy does: a long video's waveform, three moments picked, three vertical clips. */
function HowItLooks() {
  const bars = Array.from({ length: 48 }, (_, index) => 22 + Math.round(Math.abs(Math.sin(index * 0.9) * 46 + Math.sin(index * 2.3) * 24)))
  const hot = (index: number) => (index >= 6 && index <= 10) || (index >= 22 && index <= 26) || (index >= 38 && index <= 42)
  const clips = [
    { length: "0:38", image: "/yt-1.jpg", words: ["FACELESS", "AI", "REEL"] },
    { length: "0:24", image: "/viral-7.jpg", words: ["VICE", "CITY", "HYPE"] },
    { length: "0:51", image: "/yt-13.jpg", words: ["ONE", "SECRET", "HOOK"] },
  ]
  return (
    <div aria-hidden className="hidden flex-col justify-center gap-0 border-l border-border bg-background px-8 py-10 lg:flex">
      <div className="mb-2 flex items-center justify-between font-mono text-[10.5px] tracking-[0.04em] text-muted-foreground uppercase">
        <span>Your video · 2:14:08</span>
        <span className="text-brand-ink">3 moments</span>
      </div>
      <div className="flex h-16 items-center gap-[3px] border border-border bg-card px-2">
        {bars.map((height, index) => (
          <span
            key={index}
            className={`flex-1 origin-bottom ${hot(index) ? "animate-wave bg-primary" : "bg-foreground/15"}`}
            style={{
              height: `${Math.min(92, height)}%`,
              animationDelay: hot(index) ? `${(index % 5) * 140}ms` : undefined,
            }}
          />
        ))}
      </div>
      <div className="grid grid-cols-3">
        {clips.map((clip, index) => (
          <div key={clip.length} className="group flex flex-col items-center">
            <span
              className="h-7 w-px origin-top animate-flow bg-primary"
              style={{ animationDelay: `${index * 240}ms` }}
            />
            <div
              className="relative aspect-[9/16] w-[88px] overflow-hidden border-2 border-foreground bg-[#0b1412] transition-transform duration-300 group-hover:-translate-y-1"
              style={{ animationDelay: `${index * 120}ms` }}
            >
              <Image src={clip.image} alt="" fill sizes="120px" unoptimized className="object-cover object-top" />
              <span className="absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-black/80" />
              <span className="absolute bottom-6 left-1/2 flex -translate-x-1/2 gap-0.5">
                {clip.words.map((word, wIdx) => (
                  <span
                    key={`${clip.length}-${wIdx}`}
                    className={`px-1 py-0.5 font-mono text-[7px] font-bold uppercase ${
                      wIdx === (index === 1 ? 2 : 1) ? "bg-primary text-primary-foreground" : "bg-black/75 text-white"
                    }`}
                  >
                    {word}
                  </span>
                ))}
              </span>
              <span className="absolute right-1 bottom-1 bg-black/80 px-1 font-mono text-[8.5px] text-white tabular-nums">{clip.length}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function FirstRun({ onStarted }: { onStarted: () => void }) {
  const steps = [
    ["Paste a link", "Any long video you own: a stream, a VOD, a gameplay session."],
    ["Get the best moments", "Clipsy transcribes it and picks the strongest 20–60 second beats."],
    ["Review and post", "Each one is a captioned 1080×1920 Short. Nothing posts until you approve it."],
  ]
  return (
    <div className="space-y-10">
      <section className="animate-rise grid overflow-hidden border border-border bg-card lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="p-6 sm:p-8 lg:p-10">
          <h2 className="max-w-md font-display text-[26px] leading-[1.15] font-semibold sm:text-[30px]">Turn one long video into a week of Shorts.</h2>
          <p className="mt-2 max-w-lg text-[15px] text-muted-foreground">
            Upload a recording directly (or via Google Drive), and you&apos;ll have vertical, captioned clips to review in a few minutes.
          </p>
          <div className="mt-7">
            <ImportForm size="hero" onStarted={onStarted} />
          </div>
        </div>
        <HowItLooks />
      </section>
      <ol className="grid gap-6 sm:grid-cols-3">
        {steps.map(([title, body], index) => (
          <li
            key={title}
            className="animate-rise border-t border-foreground pt-4"
            style={{ animationDelay: `${100 + index * 90}ms` }}
          >
            <p className="font-mono text-xs text-brand-ink tabular-nums">0{index + 1}</p>
            <p className="mt-2 font-medium">{title}</p>
            <p className="mt-1 text-sm text-muted-foreground">{body}</p>
          </li>
        ))}
      </ol>
    </div>
  )
}

function ClipTile({ clip }: { clip: RecentClip }) {
  const video = useRef<HTMLVideoElement>(null)
  const badge = clipBadge(clip.status)
  return (
    <Link
      href={`/library#clip-${clip.id}`}
      className="group block outline-none"
      onMouseEnter={() => void video.current?.play().catch(() => undefined)}
      onMouseLeave={() => {
        if (video.current) {
          video.current.pause()
          video.current.currentTime = 1
        }
      }}
    >
      <div className="relative aspect-[9/16] overflow-hidden border border-border bg-muted transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-foreground group-focus-visible:border-foreground">
        {clip.rendered ? (
          <video
            ref={video}
            src={apiUrl(`/api/media/clips/${clip.id}#t=1`)}
            preload="metadata"
            muted
            loop
            playsInline
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-3 text-center">
            <span className={`h-1 w-12 ${clip.status === "failed" ? "bg-destructive" : "stripes animate-stripes bg-primary"}`} />
            <span className="text-xs text-muted-foreground">{clip.status === "failed" ? "Render failed" : "Rendering…"}</span>
          </div>
        )}
        {badge ? <span className={`absolute top-2 left-2 px-1.5 py-0.5 text-[11px] font-medium ${badge.className}`}>{badge.label}</span> : null}
        <span className="absolute right-2 bottom-2 bg-black/75 px-1.5 py-0.5 font-mono text-[11px] text-white tabular-nums">
          {formatClock(clip.endSec - clip.startSec)}
        </span>
      </div>
      <p className="mt-2 line-clamp-2 text-sm leading-snug font-medium">{clip.title || "Untitled clip"}</p>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">{clip.sourceTitle}</p>
    </Link>
  )
}

function StatusLine({ data }: { data: Overview }) {
  const tools = data.tools
  const missing = tools ? toolList.filter((tool) => !tools[tool.key]) : []
  return (
    <footer className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
      <span className="flex items-center gap-2">
        <StatusDot tone={data.youtube.connected ? "live" : "muted"} />
        {data.youtube.connected ? (
          <>
            YouTube: <span className="text-foreground">{data.youtube.channelTitle || "connected"}</span>
          </>
        ) : (
          <>
            YouTube not connected.{" "}
            <Link href="/publishing" className="text-foreground underline underline-offset-2">
              Connect
            </Link>
          </>
        )}
      </span>
      {data.disk && data.worker.mode !== "external" ? (
        <span className="flex items-center gap-2">
          <StatusDot tone={data.disk.warn ? "bad" : "ok"} />
          {gb(data.disk.freeBytes)} free
        </span>
      ) : null}
      {tools ? (
        <span className="flex items-center gap-2" title={toolList.map((tool) => `${tool.label}: ${tools[tool.key] ? "ready" : "missing"}`).join("\n")}>
          <StatusDot tone={missing.length ? "bad" : "ok"} />
          {missing.length ? `Missing: ${missing.map((tool) => tool.label).join(", ")}` : `Tools ready · ranking with ${tools.ai}`}
        </span>
      ) : data.ai ? (
        <span className="flex items-center gap-2">
          <StatusDot tone={data.ai.configured ? "ok" : "bad"} />
          AI: {data.ai.provider}
          {data.ai.model ? ` · ${data.ai.model}` : ""}
          {!data.ai.configured ? " (missing key)" : ""}
        </span>
      ) : null}
      {data.worker.mode === "sandbox" ? (
        <span className="flex items-center gap-2">
          <StatusDot tone={data.worker.stale ? "bad" : data.worker.state === "waking" ? "live" : "ok"} />
          {data.worker.online
            ? `Cloud worker (${data.worker.host || "vercel-sandbox"})`
            : data.worker.state === "waking"
              ? "Cloud worker starting…"
              : data.worker.stale
                ? "Cloud worker offline"
                : "Cloud worker ready"}
        </span>
      ) : data.worker.mode === "external" ? (
        <span className="flex items-center gap-2">
          <StatusDot tone={data.worker.online ? "ok" : "bad"} />
          Worker {data.worker.online ? data.worker.host || "online" : "offline"}
        </span>
      ) : null}
    </footer>
  )
}

export function OverviewPage() {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState("")
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let stop = false
    let timer: ReturnType<typeof setInterval> | undefined
    const load = () => {
      api<Overview>("/api/overview")
        .then((next) => {
          if (!stop) {
            setData(next)
            setError("")
            if (next.guest && timer) {
              clearInterval(timer)
              timer = undefined
            }
          }
        })
        .catch((reason: Error) => {
          if (!stop) setError(reason.message)
        })
    }
    load()
    timer = setInterval(load, 2500)
    return () => {
      stop = true
      if (timer) clearInterval(timer)
    }
  }, [tick])

  const started = () => {
    toast.success("Got it. Progress shows up below.")
    setTick((value) => value + 1)
  }

  if (error && !data) {
    return <Notice tone="error">Couldn&apos;t load the overview: {error}</Notice>
  }
  if (!data) {
    return (
      <div className="animate-rise space-y-8" aria-busy="true" aria-label="Loading overview">
        <Skeleton className="h-16 w-72" />
        <Skeleton className="h-24" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="aspect-[9/16]" />
          ))}
        </div>
      </div>
    )
  }

  const review = data.counts.pendingApprovals
  const empty = data.counts.sources === 0 && data.activeJobs.length === 0
  const workerDown =
    !data.guest &&
    ((data.worker.mode === "external" && !data.worker.online) ||
      (data.worker.mode === "sandbox" && Boolean(data.worker.stale)))

  const showDiskWarn = Boolean(data.disk?.warn) && !data.guest && data.worker.mode !== "external"

  return (
    <div className="animate-rise space-y-10">
      <div className="space-y-10">
        <PageHeader
          title="Overview"
          description={
            <>
              {summary(data)}
              {error ? <span className="text-destructive"> Reconnecting…</span> : null}
            </>
          }
          actions={
            review > 0 ? (
              <Link href="/library" className={buttonVariants()}>
                Review {review} {review === 1 ? "clip" : "clips"}
                <ArrowRight />
              </Link>
            ) : data.guest ? (
              <div className="flex flex-wrap gap-2">
                <Link href="/welcome" className={buttonVariants({ variant: "outline", size: "sm" })}>
                  How it works
                </Link>
                <Link href="/login" className={buttonVariants({ size: "sm" })}>
                  Sign in to clip
                  <ArrowRight />
                </Link>
              </div>
            ) : null
          }
        />

      {workerDown || showDiskWarn ? (
        <div className="space-y-2">
          {workerDown ? (
            <Notice tone="error">
              {data.worker.lastSeenAt ? "The worker stopped responding." : "No worker has checked in yet."} New videos wait in the queue until it&apos;s
              back.
            </Notice>
          ) : null}
          {showDiskWarn && data.disk ? (
            <Notice tone="error">
              Low disk space: {gb(data.disk.freeBytes)} left. Free some room or move storage in{" "}
              <Link href="/settings" className="underline underline-offset-2">
                Settings
              </Link>
              .
            </Notice>
          ) : null}
        </div>
      ) : null}

      {empty ? (
        <FirstRun onStarted={started} />
      ) : (
        <>
          <section className="grid grid-cols-2 border-y border-border sm:grid-cols-5">
            {stats.map((stat, index) => {
              const hot = stat.key === "pendingApprovals" && review > 0
              return (
                <Link
                  key={stat.key}
                  href={stat.href}
                  className={`group px-1 py-5 transition-colors sm:px-5 ${index > 0 ? "sm:border-l sm:border-border" : ""} ${
                    index % 2 === 1 ? "border-l border-border sm:border-l" : ""
                  } ${index >= 2 ? "border-t border-border sm:border-t-0" : ""} hover:bg-card`}
                >
                  <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                    {hot ? <StatusDot tone="live" /> : null}
                    {stat.label}
                  </p>
                  <p className={`mt-1 font-display text-[34px] leading-none font-semibold ${hot ? "text-brand-ink" : ""}`}>{data.counts[stat.key]}</p>
                </Link>
              )
            })}
          </section>

          {data.activeJobs.length > 0 ? (
            <Section title="In progress" boxed>
              <ul className="divide-y divide-border">
                {data.activeJobs.map((job) => {
                  const running = job.status === "running"
                  return (
                    <li key={job.id} className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-medium">
                          <StatusDot tone={running ? "live" : "muted"} />
                          {jobLabels[job.type] ?? job.type}
                        </p>
                        <p className="mt-0.5 truncate pl-3.5 text-xs text-muted-foreground">
                          {running ? job.message || "Working…" : "Queued, starts when the current job finishes"}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="h-1.5 flex-1 bg-muted">
                          <div
                            className={`h-full bg-primary transition-[width] duration-700 ${running ? "stripes animate-stripes" : "opacity-40"}`}
                            style={{ width: `${Math.max(job.progress, running ? 3 : 0)}%` }}
                          />
                        </div>
                        <span className="w-9 text-right font-mono text-xs text-muted-foreground tabular-nums">{running ? `${job.progress}%` : "–"}</span>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </Section>
          ) : null}

          <Section
            title="Recent clips"
            action={
              data.recentClips.length ? (
                <Link href="/library" className="flex items-center gap-1 text-muted-foreground hover:text-foreground">
                  Open library <ArrowRight className="size-3.5" />
                </Link>
              ) : null
            }
          >
            {data.recentClips.length === 0 ? (
              <div className="flex items-center gap-4 border border-dashed border-input px-5 py-8 text-sm text-muted-foreground">
                <Clapperboard className="size-5 shrink-0" />
                Clips appear here as soon as the first one renders.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                {data.recentClips.map((clip) => (
                  <ClipTile key={clip.id} clip={clip} />
                ))}
              </div>
            )}
          </Section>

          <Section title="Add another video" boxed>
            <div className="p-5 sm:p-6">
              <ImportForm onStarted={started} />
            </div>
          </Section>
        </>
      )}

        <StatusLine data={data} />
      </div>
    </div>
  )
}
