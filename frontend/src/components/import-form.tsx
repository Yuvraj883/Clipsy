"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { ArrowRight, FileVideo, HardDrive, Link2, Loader2, Upload, X } from "lucide-react"
import { toast } from "sonner"

import { ApiError, api } from "@/components/format"
import { uploadSourceVideo } from "@/lib/client/upload-video"
import { UpgradePanel } from "@/components/upgrade-panel"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"

type StyleOption = { id: string; name: string; isDefault: boolean }
export type Started = { videoId: string; jobId: string; type: "import_youtube" | "process_video" }

const ACCEPT = "video/mp4,video/quicktime,video/webm,.mp4,.mov,.mkv,.webm"

function fileSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`
}

function looksLikeUrl(value: string) {
  return /^https?:\/\/\S+\.\S+/i.test(value.trim())
}

export function ImportForm({ onStarted, size = "default" }: { onStarted: (started: Started) => void; size?: "default" | "hero" }) {
  const [mode, setMode] = useState<"link" | "file">("file")
  const [url, setUrl] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [allowed, setAllowed] = useState(false)
  const [styles, setStyles] = useState<StyleOption[]>([])
  const [styleId, setStyleId] = useState("none")
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [limitReached, setLimitReached] = useState(false)
  const [billingEnabled, setBillingEnabled] = useState(true)
  const [paymentProvider, setPaymentProvider] = useState<"payu" | "stripe" | null>(null)
  const [proAmountInr, setProAmountInr] = useState<number>(1799)
  const [driveStatus, setDriveStatus] = useState<{ connected: boolean; accountName: string; oauthReady: boolean } | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  const refreshPlan = () => {
    api<{
      plan: string
      billingEnabled: boolean
      paymentProvider?: "payu" | "stripe" | null
      proAmountInr?: number
      videos?: { remaining: number | null }
    }>("/api/usage")
      .then((usage) => {
        setBillingEnabled(Boolean(usage.billingEnabled))
        setPaymentProvider(usage.paymentProvider ?? null)
        if (usage.proAmountInr) setProAmountInr(usage.proAmountInr)
        setLimitReached(usage.plan === "free" && usage.videos?.remaining !== null && (usage.videos?.remaining ?? 1) <= 0)
      })
      .catch(() => undefined)
  }

  useEffect(() => {
    api<{
      plan: string
      billingEnabled: boolean
      paymentProvider?: "payu" | "stripe" | null
      proAmountInr?: number
      videos?: { remaining: number | null }
    }>("/api/usage")
      .then((usage) => {
        setBillingEnabled(Boolean(usage.billingEnabled))
        setPaymentProvider(usage.paymentProvider ?? null)
        if (usage.proAmountInr) setProAmountInr(usage.proAmountInr)
        setLimitReached(usage.plan === "free" && usage.videos?.remaining !== null && (usage.videos?.remaining ?? 1) <= 0)
      })
      .catch(() => undefined)
    api<{ styles: StyleOption[] }>("/api/styles")
      .then((body) => {
        setStyles(body.styles)
        const preferred = body.styles.find((style) => style.isDefault)
        if (preferred) setStyleId(preferred.id)
      })
      .catch(() => undefined)
    api<{ connected: boolean; accountName: string; oauthReady: boolean }>("/api/storage/drive")
      .then((drive) => setDriveStatus(drive))
      .catch(() => undefined)
    const params = new URLSearchParams(window.location.search)
    if (params.get("drive_connected") === "1") {
      toast.success("Google Drive connected for direct video uploads")
      params.delete("drive_connected")
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`
      window.history.replaceState(null, "", nextUrl)
    }
    const driveError = params.get("drive_error")
    if (driveError) {
      toast.error(driveError)
      params.delete("drive_error")
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`
      window.history.replaceState(null, "", nextUrl)
    }
  }, [])

  const ready = allowed && !busy && (mode === "link" ? looksLikeUrl(url) : Boolean(file))

  async function start() {
    if (!ready) return
    setBusy(true)
    try {
      if (mode === "link") {
        const body = await api<{ videoId: string; jobId: string }>("/api/videos/import", {
          method: "POST",
          body: JSON.stringify({ url: url.trim(), permissionConfirmed: true, styleId }),
        })
        onStarted({ ...body, type: "import_youtube" })
        setUrl("")
      } else if (file) {
        setProgress(0)
        const body = await uploadSourceVideo(file, styleId, setProgress)
        onStarted({ ...body, type: "process_video" })
        setFile(null)
      }
      setAllowed(false)
      void refreshPlan()
    } catch (error) {
      if (error instanceof ApiError && error.status === 402) {
        setLimitReached(true)
      }
      toast.error(error instanceof Error ? error.message : "Couldn't start")
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  function pickFile(next: File | undefined | null) {
    if (!next) return
    if (!/\.(mp4|mov|mkv|webm|m4v)$/i.test(next.name)) {
      toast.error("Use an MP4, MOV, MKV or WebM file.")
      return
    }
    setFile(next)
  }

  async function connectDrive() {
    try {
      const next = window.location.pathname || "/create"
      const body = await api<{ url: string }>(`/api/youtube/auth?scope=drive&next=${encodeURIComponent(next)}`)
      window.location.assign(body.url)
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not connect Google Drive")
    }
  }

  const hero = size === "hero"
  const tab = (value: "link" | "file", label: string, Icon: typeof Link2) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === value}
      onClick={() => setMode(value)}
      className={`flex h-9 cursor-pointer items-center gap-2 border-b-2 px-1 text-sm transition-colors ${
        mode === value ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      <Icon className="size-4" />
      {label}
    </button>
  )

  if (limitReached) {
    return (
      <UpgradePanel
        billingEnabled={billingEnabled}
        paymentProvider={paymentProvider}
        proAmountInr={proAmountInr}
        onUnlocked={async () => {
          await refreshPlan()
        }}
      />
    )
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        void start()
      }}
    >
      <div role="tablist" className="flex gap-5 border-b border-border">
        {tab("file", "Upload a file", Upload)}
        {tab("link", "YouTube link (local worker)", Link2)}
      </div>

      {mode === "link" ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">YouTube link</span>
            <Link2 className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              onPaste={(event) => {
                const text = event.clipboardData.getData("text")
                if (looksLikeUrl(text)) {
                  event.preventDefault()
                  setUrl(text.trim())
                }
              }}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://www.youtube.com/watch?v=…"
              className={`w-full border border-input bg-card pr-3 pl-10 text-foreground transition-colors outline-none placeholder:text-muted-foreground/60 hover:border-foreground/30 focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-primary/40 ${
                hero ? "h-12 text-base" : "h-11 text-sm"
              }`}
            />
          </label>
          <Button type="submit" disabled={!ready} className={hero ? "h-12 px-6" : "h-11 px-5"}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            Find moments
            {!busy ? <ArrowRight /> : null}
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <div
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              pickFile(event.dataTransfer.files?.[0])
            }}
            onClick={() => !file && picker.current?.click()}
            className={`flex items-center gap-4 border border-dashed px-4 transition-colors ${hero ? "min-h-28" : "min-h-24"} ${
              dragging ? "border-foreground bg-accent" : "border-input bg-card hover:border-foreground/40"
            } ${file ? "" : "cursor-pointer"}`}
          >
            <span className="flex size-10 shrink-0 items-center justify-center border border-border bg-background text-muted-foreground">
              <FileVideo className="size-5" />
            </span>
            {file ? (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{file.name}</p>
                <p className="text-xs text-muted-foreground">{fileSize(file.size)}</p>
                {progress !== null ? (
                  <div className="mt-2 h-1 bg-muted">
                    <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">Drop a video here, or click to choose</p>
                <p className="text-xs text-muted-foreground">MP4, MOV, MKV or WebM. Recordings and VODs work best.</p>
              </div>
            )}
            {file && !busy ? (
              <button type="button" onClick={() => setFile(null)} aria-label="Remove file" className="cursor-pointer p-1 text-muted-foreground hover:text-foreground">
                <X className="size-4" />
              </button>
            ) : null}
            <input ref={picker} type="file" hidden accept={ACCEPT} onChange={(event) => pickFile(event.target.files?.[0])} />
          </div>
          <Button type="submit" disabled={!ready} className={hero ? "h-12 w-full px-6 sm:w-auto" : "h-11 w-full px-5 sm:w-auto"}>
            {busy ? <Loader2 className="animate-spin" /> : <Upload />}
            {progress !== null ? `Uploading ${Math.round(progress * 100)}%` : "Upload and find moments"}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-sm">
        <label className="flex cursor-pointer items-center gap-2.5 text-muted-foreground">
          <Checkbox checked={allowed} onCheckedChange={(checked) => setAllowed(checked === true)} />
          <span>I own this video or have permission to use it.</span>
        </label>
        <label className="flex items-center gap-2 text-muted-foreground">
          Style
          <select
            value={styleId}
            onChange={(event) => setStyleId(event.target.value)}
            className="h-8 max-w-48 cursor-pointer border border-input bg-card px-2 text-sm text-foreground outline-none hover:border-foreground/30 focus-visible:border-foreground"
          >
            <option value="none">Default look</option>
            {styles.map((style) => (
              <option key={style.id} value={style.id}>
                {style.name}
              </option>
            ))}
          </select>
          {styles.length === 0 ? (
            <Link href="/styles" className="text-xs whitespace-nowrap underline underline-offset-2 hover:text-foreground">
              Make one
            </Link>
          ) : null}
        </label>
      </div>
      {driveStatus && (driveStatus.connected || driveStatus.oauthReady) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <HardDrive className="size-3.5 shrink-0" />
            {driveStatus.connected
              ? `Direct uploads save straight to your Google Drive${driveStatus.accountName ? ` (${driveStatus.accountName})` : ""}.`
              : "Connect Google Drive to upload large videos directly from your browser."}
          </span>
          {!driveStatus.connected ? (
            <button
              type="button"
              onClick={() => void connectDrive()}
              className="cursor-pointer font-mono text-[11px] font-semibold tracking-[0.06em] text-foreground uppercase underline underline-offset-2 hover:text-primary"
            >
              Connect Google Drive
            </button>
          ) : null}
        </div>
      ) : null}
    </form>
  )
}
