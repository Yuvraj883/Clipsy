"use client"

import Link from "next/link"
import { ChartNoAxesColumn, X } from "lucide-react"
import { apiUrl } from "@/lib/api-client"
import { useCallback, useEffect, useRef, useState } from "react"

type Meter = { used: number; limit: number | null; remaining: number | null }

type Usage = {
  plan: "free" | "pro" | "unlimited"
  billingEnabled: boolean
  workerMode?: "inline" | "external" | "sandbox"
  workerState?: "online" | "standby" | "waking" | "offline"
  subscription: { status?: string; periodEnd: string | null }
  videos?: Meter
  sourceMinutes: Meter
  reels: Meter
  disk: { freeBytes: number | null; warn: boolean; blocked: boolean }
  youtube: { connected: boolean; unitsUsed: number; unitsLimit: number; uploadsLeft: number; uploadsLimit: number }
  freePlan: { videos?: Meter; sourceMinutes: Meter; reels: Meter }
  totals: {
    videos: number
    sourceMinutes: number
    clips: number
    rendered: number
    published: number
    scheduled: number
    activeJobs: number
  }
}

const PLAN_LABEL: Record<Usage["plan"], string> = { free: "Free", pro: "Pro", unlimited: "Unlimited" }

function gb(bytes: number | null, workerMode?: string, workerState?: string) {
  if (bytes === null) {
    if (workerMode === "sandbox" && workerState !== "offline") return "Cloud standby"
    return "Worker offline"
  }
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

function MeterRow({ label, unit, meter, value }: { label: string; unit: string; meter: Meter; value?: string }) {
  const pct = meter.limit ? Math.min(100, (meter.used / meter.limit) * 100) : 0
  const tone = pct >= 90 ? "bg-destructive" : pct >= 70 ? "bg-amber-500" : "bg-primary"
  const left = meter.remaining === null ? null : Math.floor(meter.remaining)
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums">
          {value ??
            (left === null ? (
              `${Math.round(meter.used)}${unit ? ` ${unit}` : ""} · unlimited`
            ) : (
              <>
                <span className={left === 0 ? "text-destructive" : ""}>{left}</span>
                <span className="text-muted-foreground"> / {meter.limit}{unit ? ` ${unit}` : ""} left</span>
              </>
            ))}
        </span>
      </div>
      {meter.limit !== null ? (
        <div className="mt-1.5 h-1 w-full bg-muted" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
          <div className={`h-full ${tone} transition-[width] duration-300`} style={{ width: `${pct}%` }} />
        </div>
      ) : null}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="border border-border/70 px-2.5 py-2">
      <p className="font-mono text-[15px] leading-none font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-[10.5px] text-muted-foreground">{label}</p>
    </div>
  )
}

/** Usage button for the sidebar profile row; opens a panel with plan limits and activity. */
export function UsageMenu() {
  const [open, setOpen] = useState(false)
  const [usage, setUsage] = useState<Usage | null>(null)
  const [error, setError] = useState("")
  const root = useRef<HTMLDivElement>(null)

  const load = useCallback(() => {
    setError("")
    fetch(apiUrl("/api/usage"), { credentials: "include" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Couldn't load usage.")
        setUsage((await response.json()) as Usage)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Couldn't load usage."))
  }, [])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false)
    document.addEventListener("pointerdown", onPointer)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", onPointer)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => {
          if (!open) load()
          setOpen(!open)
        }}
        aria-label="Usage"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Usage"
        className={`flex size-8 shrink-0 cursor-pointer items-center justify-center border outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring ${
          open
            ? "border-foreground bg-foreground text-background"
            : "border-border/70 bg-background text-muted-foreground hover:border-foreground/40 hover:text-foreground"
        }`}
      >
        <ChartNoAxesColumn className="size-3.5" />
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Usage"
          className="fixed bottom-[104px] left-3 z-50 w-[264px] border border-border bg-popover p-3.5 text-popover-foreground"
        >
          <div className="flex items-center justify-between">
            <p className="font-mono text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Usage</p>
            <div className="flex items-center gap-1.5">
              {usage ? (
                <span className="border border-border px-1.5 font-mono text-[10px] uppercase">{PLAN_LABEL[usage.plan]}</span>
              ) : null}
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="cursor-pointer text-muted-foreground hover:text-foreground">
                <X className="size-3.5" />
              </button>
            </div>
          </div>
          {error ? (
            <p className="mt-3 text-[12px] text-destructive">
              {error}{" "}
              <button type="button" onClick={load} className="cursor-pointer underline">
                Retry
              </button>
            </p>
          ) : !usage ? (
            <div className="mt-3 space-y-2">
              <div className="h-3 w-full animate-pulse bg-muted" />
              <div className="h-3 w-3/4 animate-pulse bg-muted" />
              <div className="h-14 w-full animate-pulse bg-muted" />
            </div>
          ) : (
            <>
              <div className="mt-3 space-y-3">
                {usage.videos ? (
                  <MeterRow label="Videos" unit="" meter={usage.videos} />
                ) : null}
                <MeterRow
                  label={usage.plan === "pro" ? "Minutes this period" : "Source minutes"}
                  unit="min"
                  meter={usage.sourceMinutes}
                />
                <MeterRow label="Reels" unit="" meter={usage.reels} />
                <MeterRow
                  label="Uploads today"
                  unit=""
                  meter={{
                    used: usage.youtube.uploadsLimit - usage.youtube.uploadsLeft,
                    limit: usage.youtube.uploadsLimit,
                    remaining: usage.youtube.uploadsLeft,
                  }}
                />
                <MeterRow
                  label="Disk free"
                  unit=""
                  meter={{ used: 0, limit: null, remaining: null }}
                  value={gb(usage.disk.freeBytes, usage.workerMode, usage.workerState)}
                />
              </div>
              {usage.disk.blocked ? (
                <p className="mt-2 text-[11px] text-destructive">Under 2 GB free: imports and renders are paused.</p>
              ) : usage.disk.warn ? (
                <p className="mt-2 text-[11px] text-amber-600">Disk is getting full.</p>
              ) : null}
              {usage.plan === "unlimited" ? (
                <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
                  {usage.subscription?.status === "unlimited"
                    ? "Unlimited access unlocked."
                    : usage.billingEnabled
                      ? "Admin account: source minutes and reels are unlimited."
                      : "Billing is off locally, so source minutes and reels are unlimited."}{" "}
                  YouTube allows {usage.youtube.uploadsLimit} uploads a day ({usage.youtube.unitsLimit.toLocaleString()} quota units).
                </p>
              ) : usage.plan === "pro" && usage.subscription.periodEnd ? (
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Resets {new Date(usage.subscription.periodEnd).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                </p>
              ) : null}
              <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-border/70 pt-3">
                <Stat label="Videos" value={usage.totals.videos} />
                <Stat label="Minutes processed" value={usage.totals.sourceMinutes} />
                <Stat label="Clips found" value={usage.totals.clips} />
                <Stat label="Reels rendered" value={usage.totals.rendered} />
                <Stat label="Published" value={usage.totals.published} />
                <Stat label="In progress" value={usage.totals.activeJobs + usage.totals.scheduled} />
              </div>
              {usage.plan === "free" || usage.billingEnabled ? (
                <Link
                  href="/billing"
                  onClick={() => setOpen(false)}
                  className="mt-3 flex h-8 items-center justify-center border border-border font-mono text-[10.5px] font-semibold tracking-[0.06em] uppercase hover:border-foreground/40"
                >
                  {usage.plan === "free" ? "Upgrade / Hack code" : "Manage billing"}
                </Link>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
