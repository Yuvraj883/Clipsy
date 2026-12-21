"use client"

import { Copy, Download, ExternalLink, Loader2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { apiUrl } from "@/lib/api-client"
import { ApiError, api, formatClock, redirectToLogin } from "@/components/format"
import { UpgradePanel } from "@/components/upgrade-panel"
import { formatStudioDescription } from "@/lib/youtube/studio"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/page"
import { Textarea } from "@/components/ui/textarea"

type Scores = {
  hook?: number
  payoff?: number
  commentary?: number
  energy?: number
  scene?: number
  fit?: number
  boundary?: number
  total?: number
  energyMeasured?: boolean
  sceneMeasured?: boolean
}

type ClipUpload = {
  id: string
  status: string
  youtubeVideoId: string
  privacy: string
  error: string
  scheduledAt: string | null
  publishAt: string | null
}

type ClipJob = {
  id: string
  type: string
  status: string
  progress: number
  message: string
}

type Clip = {
  id: string
  title: string
  description: string
  hashtags: string[]
  startSec: number
  endSec: number
  status: string
  confidence: number
  scores: Scores
  reason: string
  engine: string
  outputKey: string
  error: string
  sourceTitle: string
  uploads?: ClipUpload[]
  jobs?: ClipJob[]
}

const SCORE_LABELS: { key: keyof Scores; label: string }[] = [
  { key: "hook", label: "Hook" },
  { key: "payoff", label: "Payoff" },
  { key: "commentary", label: "Speech" },
  { key: "energy", label: "Energy" },
  { key: "scene", label: "Scene" },
  { key: "fit", label: "Length" },
  { key: "boundary", label: "Edges" },
]

export function LibraryPage() {
  const [clips, setClips] = useState<Clip[]>([])
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [queuedUploadIds, setQueuedUploadIds] = useState<Record<string, boolean>>({})
  const [confirmUploadClipId, setConfirmUploadClipId] = useState<string | null>(null)
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  const dirtyIdsRef = useRef<Set<string>>(new Set())

  async function load() {
    try {
      const body = await api<{ clips: Clip[] }>("/api/clips")
      setClips((previous) =>
        body.clips.map((serverClip) => {
          if (!dirtyIdsRef.current.has(serverClip.id)) return serverClip
          const local = previous.find((c) => c.id === serverClip.id)
          if (!local) return serverClip
          return {
            ...serverClip,
            title: local.title,
            description: local.description,
            hashtags: local.hashtags,
            startSec: local.startSec,
            endSec: local.endSec,
          }
        }),
      )
      setQueuedUploadIds((prev) => {
        const next = { ...prev }
        let changed = false
        for (const id of Object.keys(next)) {
          const clip = body.clips.find((c) => c.id === id)
          const latestUpload = clip?.uploads?.[0]
          const hasUploadJob = clip?.jobs?.some((j) => j.type === "upload_youtube")
          if (
            !clip ||
            clip.status === "published" ||
            clip.status === "uploaded" ||
            latestUpload?.status === "uploaded" ||
            latestUpload?.status === "scheduled" ||
            latestUpload?.status === "failed" ||
            Boolean(latestUpload?.youtubeVideoId)
          ) {
            delete next[id]
            changed = true
          } else if (hasUploadJob || latestUpload?.status === "uploading") {
            delete next[id]
            changed = true
          }
        }
        return changed ? next : prev
      })
      setError("")
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load clips")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const kick = setTimeout(() => void load(), 0)
    const timer = setInterval(() => void load(), 2500)
    return () => {
      clearTimeout(kick)
      clearInterval(timer)
    }
  }, [])

  async function save(clip: Clip) {
    try {
      await api(`/api/clips/${clip.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: clip.title,
          description: clip.description,
          hashtags: clip.hashtags,
          startSec: clip.startSec,
          endSec: clip.endSec,
        }),
      })
      dirtyIdsRef.current.delete(clip.id)
      toast.success("Clip saved")
      await load()
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Save failed")
    }
  }

  async function saveMetadata(clip: Clip) {
    await api(`/api/clips/${clip.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: clip.title,
        description: clip.description,
        hashtags: clip.hashtags,
      }),
    })
    dirtyIdsRef.current.delete(clip.id)
  }

  async function uploadNow(clip: Clip, confirmPublic = false) {
    setBusyId(clip.id)
    try {
      await saveMetadata(clip)
      const response = await fetch(apiUrl("/api/youtube/upload"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clipId: clip.id, confirmPublic }),
      })
      const body = (await response.json().catch(() => ({}))) as { error?: string; created?: boolean }
      if (response.status === 409 && /confirm/i.test(body.error || "")) {
        setConfirmUploadClipId(clip.id)
        return
      }
      if (response.status === 401) {
        redirectToLogin()
        return
      }
      if (!response.ok) throw new Error(body.error || "Upload failed")
      setConfirmUploadClipId(null)
      setQueuedUploadIds((prev) => ({ ...prev, [clip.id]: true }))
      toast.success(body.created === false ? "Upload already queued" : "Upload queued — uploading to YouTube…")
      await load()
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Upload failed")
    } finally {
      setBusyId(null)
    }
  }

  function update(id: string, patch: Partial<Clip>) {
    dirtyIdsRef.current.add(id)
    setClips((current) => current.map((clip) => (clip.id === id ? { ...clip, ...patch } : clip)))
  }

  if (loading) {
    return (
      <div className="animate-rise space-y-5" aria-busy="true" aria-label="Loading library">
        <div className="space-y-2 border-b border-border pb-4">
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-4 w-full max-w-xl" />
        </div>
        {Array.from({ length: 2 }, (_, index) => (
          <div key={index} className="grid gap-5 border border-border bg-card p-5 lg:grid-cols-[260px_1fr]">
            <Skeleton className="aspect-[9/16] w-full" />
            <div className="space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-10 w-2/3" />
              <div className="grid grid-cols-4 gap-3 pt-2">
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-full" />
              </div>
            </div>
          </div>
        ))}
      </div>
    )
  }
  if (error) return <p className="border border-destructive bg-destructive/10 px-4 py-3 font-mono text-xs text-destructive">{error}</p>

  return (
    <div className="animate-rise space-y-5">
      <header className="border-b border-border pb-4">
        <p className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
          Library
        </p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight md:text-4xl">
          Clip library
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Review the cut, the wording, and the score breakdown. Nothing here is a guarantee that a Short will travel. Approve a clip when you would actually post it.
        </p>
      </header>
      {clips.length === 0 && (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            No clips yet. Generate some from a video you have permission to reuse.
          </CardContent>
        </Card>
      )}
      <div className="grid gap-5">
        {clips.map((clip) => {
          const latestUpload = clip.uploads?.[0]
          const activeUploadJob = clip.jobs?.find((j) => j.type === "upload_youtube")
          const activeRenderJob = clip.jobs?.find((j) => j.type === "render_clip")
          const isPublished =
            clip.status === "published" ||
            clip.status === "uploaded" ||
            latestUpload?.status === "uploaded" ||
            latestUpload?.status === "scheduled" ||
            Boolean(latestUpload?.youtubeVideoId)
          const isUploading =
            !isPublished &&
            (latestUpload?.status === "pending" ||
              latestUpload?.status === "uploading" ||
              Boolean(activeUploadJob) ||
              Boolean(queuedUploadIds[clip.id]))
          const isRendering = !isPublished && (clip.status === "rendering" || Boolean(activeRenderJob))
          const isLocked = isPublished || isUploading
          const isApproved = clip.status === "approved"
          return (
          <Card key={clip.id}>
            <CardHeader className="border-b border-border pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>{clip.sourceTitle}</CardTitle>
                <div className="flex gap-2">
                  <Badge variant="outline">{clip.status}</Badge>
                  <Badge variant="secondary">{clip.engine}</Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="grid gap-5 lg:grid-cols-[260px_1fr]">
              <div className="border border-border bg-black p-1">
                {clip.outputKey ? (
                  <video className="aspect-[9/16] w-full bg-black" controls playsInline src={apiUrl(`/api/media/clips/${clip.id}`)} />
                ) : (
                  <div className="flex aspect-[9/16] items-center justify-center bg-muted px-3 text-center font-mono text-xs text-muted-foreground">
                    {clip.status === "failed" ? clip.error || "Render failed" : "Render in progress or not started"}
                  </div>
                )}
              </div>
              <div className="space-y-3">
                <Input
                  value={clip.title}
                  disabled={isLocked}
                  onChange={(event) => update(clip.id, { title: event.target.value })}
                />
                <Textarea
                  value={clip.description}
                  disabled={isLocked}
                  onChange={(event) => update(clip.id, { description: event.target.value })}
                />
                <Input
                  value={clip.hashtags.join(" ")}
                  disabled={isLocked}
                  onChange={(event) => update(clip.id, { hashtags: event.target.value.split(/\s+/).filter(Boolean) })}
                />
                <div className="grid grid-cols-2 gap-2">
                  <LabelledNumber
                    label="Start (sec)"
                    value={clip.startSec}
                    disabled={isLocked}
                    onChange={(startSec) => update(clip.id, { startSec })}
                  />
                  <LabelledNumber
                    label="End (sec)"
                    value={clip.endSec}
                    disabled={isLocked}
                    onChange={(endSec) => update(clip.id, { endSec })}
                  />
                </div>
                <p className="border-l-2 border-primary pl-2.5 font-mono text-[11px] text-muted-foreground">
                  {formatClock(clip.startSec)}–{formatClock(clip.endSec)} · confidence {Math.round(clip.confidence * 100)}% · {clip.reason}
                </p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 border border-border bg-muted/35 p-3 sm:grid-cols-4">
                  {SCORE_LABELS.map((item) => (
                    <div key={item.key}>
                      <div className="mb-1 flex justify-between font-mono text-[10px] tracking-[0.06em] text-muted-foreground uppercase">
                        <span>{item.label}</span>
                        <span className="tabular-nums text-foreground">{clip.scores[item.key] ?? "–"}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden border border-border bg-background">
                        <div className="h-full bg-primary" style={{ width: `${Number(clip.scores[item.key] ?? 0)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
                {!clip.scores.energyMeasured && <p className="font-mono text-[11px] text-muted-foreground">Energy was not measured, so that bar stays neutral at 50.</p>}
                {!isPublished && !isUploading && latestUpload?.status === "failed" && latestUpload.error ? (
                  <p className="border border-destructive/50 bg-destructive/10 px-3 py-2 font-mono text-[11px] text-destructive">
                    Last upload failed: {latestUpload.error}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {isPublished ? (
                    <>
                      <span className="border border-primary/40 bg-primary/10 px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[0.06em] text-primary uppercase">
                        {latestUpload?.status === "scheduled" ? "Scheduled on YouTube" : "Published on YouTube"}
                      </span>
                      {latestUpload?.youtubeVideoId ? (
                        <a
                          href={`https://youtube.com/shorts/${latestUpload.youtubeVideoId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-8 items-center gap-1.5 border border-border px-2.5 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase hover:border-foreground/50"
                        >
                          View Short
                          <ExternalLink className="size-3" />
                        </a>
                      ) : null}
                    </>
                  ) : isUploading ? (
                    <span className="inline-flex h-8 items-center gap-2 border border-primary/40 bg-primary/10 px-3 font-mono text-[11px] font-semibold tracking-[0.06em] text-primary uppercase">
                      <Loader2 className="size-3.5 animate-spin" />
                      {activeUploadJob?.progress ? `Uploading (${activeUploadJob.progress}%)…` : "Uploading to YouTube…"}
                    </span>
                  ) : (
                    <>
                      <Button size="sm" disabled={busyId === clip.id || isRendering} onClick={() => save(clip)}>Save</Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busyId === clip.id || isRendering}
                        onClick={async () => {
                          setBusyId(clip.id)
                          try {
                            await save(clip)
                            await api(`/api/clips/${clip.id}/render`, { method: "POST" })
                            toast.success("Render queued")
                            await load()
                          } catch (reason) {
                            if (reason instanceof ApiError && reason.status === 402) {
                              setUpgradeOpen(true)
                            }
                            toast.error(reason instanceof Error ? reason.message : "Regenerate failed")
                          } finally {
                            setBusyId(null)
                          }
                        }}
                      >
                        {isRendering ? "Rendering…" : "Regenerate"}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!clip.outputKey || isApproved || isRendering || busyId === clip.id}
                        onClick={async () => {
                          setBusyId(clip.id)
                          try {
                            await api(`/api/clips/${clip.id}/approve`, { method: "POST" })
                            toast.success("Approved")
                            await load()
                          } catch (reason) {
                            toast.error(reason instanceof Error ? reason.message : "Approve failed")
                          } finally {
                            setBusyId(null)
                          }
                        }}
                      >
                        {isApproved ? "Approved" : "Approve"}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!clip.outputKey || isRendering || busyId === clip.id}
                        onClick={() => void uploadNow(clip, false)}
                      >
                        {busyId === clip.id ? (
                          <>
                            <Loader2 className="size-3.5 animate-spin" />
                            Uploading…
                          </>
                        ) : (
                          "Upload now"
                        )}
                      </Button>
                    </>
                  )}
                  {clip.outputKey ? (
                    <>
                      <a
                        href={apiUrl(`/api/media/clips/${clip.id}?download=1`)}
                        download
                        className="inline-flex h-8 items-center gap-1.5 border border-border px-2.5 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase hover:border-foreground/50"
                      >
                        <Download className="size-3" />
                        Download MP4
                      </a>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const desc = formatStudioDescription(clip.description, clip.hashtags)
                          const full = desc ? `${clip.title}\n\n${desc}` : clip.title
                          try {
                            await navigator.clipboard.writeText(full)
                            toast.success("Title and description copied")
                          } catch {
                            toast.error("Could not copy clip details")
                          }
                        }}
                      >
                        <Copy className="size-3" />
                        Copy details
                      </Button>
                    </>
                  ) : null}
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busyId === clip.id}
                    onClick={async () => {
                      setBusyId(clip.id)
                      try {
                        await api(`/api/clips/${clip.id}`, { method: "DELETE" })
                        toast.success("Deleted locally")
                        await load()
                      } catch (reason) {
                        toast.error(reason instanceof Error ? reason.message : "Delete failed")
                      } finally {
                        setBusyId(null)
                      }
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
          )
        })}
      </div>
      <Dialog open={upgradeOpen} onOpenChange={setUpgradeOpen}>
        <DialogContent className="sm:max-w-lg">
          <UpgradePanel
            title="Free reel limit reached"
            description="Your free plan includes 1 rendered reel. Upgrade to Pro or apply a hack code for unlimited reels."
            onUnlocked={async () => {
              setUpgradeOpen(false)
              await load()
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={confirmUploadClipId !== null} onOpenChange={(open) => !open && setConfirmUploadClipId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm first public upload</DialogTitle>
            <DialogDescription>
              Your default YouTube privacy is public. This queues the Short directly to your connected channel.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmUploadClipId(null)}>Cancel</Button>
            <Button
              onClick={() => {
                const clip = clips.find((c) => c.id === confirmUploadClipId)
                setConfirmUploadClipId(null)
                if (clip) void uploadNow(clip, true)
              }}
            >
              Upload public Short
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function LabelledNumber({ label, value, disabled, onChange }: { label: string; value: number; disabled?: boolean; onChange: (value: number) => void }) {
  return (
    <label className="space-y-1.5 text-[13px] font-medium text-muted-foreground">
      {label}
      <Input type="number" step="0.1" disabled={disabled} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  )
}
