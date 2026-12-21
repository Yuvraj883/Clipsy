"use client"

import { CalendarClock, Check, Copy, Download, ExternalLink, Loader2, Pencil, Send } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { apiUrl } from "@/lib/api-client"
import { api } from "@/components/format"
import { QUOTA_COSTS } from "@/lib/constants"
import { formatStudioDescription, youtubeStudioUploadUrl } from "@/lib/youtube/studio"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DateTimePicker } from "@/components/ui/date-time-picker"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageSkeleton } from "@/components/ui/page"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"

type Status = {
  connected: boolean
  channelId?: string
  channelTitle: string
  quota: { used: number; limit: number; remaining: number }
  uploads: {
    id: string
    platform?: string
    status: string
    privacy: string
    title: string
    error: string
    youtubeVideoId: string
    createdAt: string
  }[]
  settings: { hasConfirmedFirstPublic: boolean; allowUnattendedPublic: boolean; defaultPrivacy: string }
}

type Clip = {
  id: string
  title: string
  description: string
  hashtags: string[]
  status: string
  outputKey: string
  uploads?: { id: string; status: string; youtubeVideoId: string }[]
  jobs?: { id: string; type: string; status: string; progress: number; message: string }[]
}

const PRIVACY_LABEL: Record<string, string> = {
  private: "Private",
  unlisted: "Unlisted",
  public: "Public",
}

export function PublishingPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [clips, setClips] = useState<Clip[]>([])
  const [error, setError] = useState("")
  const [connectError, setConnectError] = useState("")
  const [privacy, setPrivacy] = useState("private")
  const [uploadMode, setUploadMode] = useState<"now" | "schedule">("now")
  const [scheduleAt, setScheduleAt] = useState("")
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [pendingClip, setPendingClip] = useState<string | null>(null)
  const [editingClip, setEditingClip] = useState<Clip | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [uploadingClipId, setUploadingClipId] = useState<string | null>(null)
  const [manualClip, setManualClip] = useState<Clip | null>(null)
  const [manualYoutubeUrl, setManualYoutubeUrl] = useState("")
  const [savingManual, setSavingManual] = useState(false)

  async function load() {
    try {
      const [next, library] = await Promise.all([
        api<Status>("/api/youtube/status"),
        api<{ clips: Clip[] }>("/api/clips?status=approved"),
      ])
      setStatus(next)
      setPrivacy(next.settings.defaultPrivacy || "private")
      setClips(
        library.clips.filter((clip) => {
          if (!clip.outputKey) return false
          const latest = clip.uploads?.[0]
          if (latest?.youtubeVideoId || latest?.status === "uploaded" || latest?.status === "scheduled") return false
          return true
        }),
      )
      setError("")
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load publishing")
    }
  }

  useEffect(() => {
    const kick = setTimeout(() => {
      void load()
      // Result of the YouTube connect round trip; shown once, then removed from the address.
      const url = new URL(window.location.href)
      const failed = url.searchParams.get("youtube_error")
      if (failed) setConnectError(failed)
      if (url.searchParams.get("connected") === "1") toast.success("YouTube connected")
      if (failed || url.searchParams.has("connected")) {
        url.searchParams.delete("youtube_error")
        url.searchParams.delete("connected")
        window.history.replaceState(null, "", url.pathname + url.search)
      }
    }, 0)
    const timer = setInterval(() => void load(), 3000)
    return () => {
      clearTimeout(kick)
      clearInterval(timer)
    }
  }, [])

  async function connect() {
    try {
      const body = await api<{ url: string }>("/api/youtube/auth")
      window.location.href = body.url
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not start YouTube sign-in")
    }
  }

  async function upload(clipId: string, confirmPublic: boolean) {
    setUploadingClipId(clipId)
    try {
      const when = uploadMode === "schedule" ? scheduleAt : ""
      if (uploadMode === "schedule" && !when) {
        toast.error("Pick a date and time to schedule, or switch to Upload now.")
        return
      }
      await api("/api/youtube/upload", {
        method: "POST",
        body: JSON.stringify({
          clipId,
          privacy,
          scheduleAt: when ? new Date(when).toISOString() : null,
          confirmPublic,
        }),
      })
      toast.success(when ? "Upload scheduled" : "Upload queued")
      setConfirmOpen(false)
      await load()
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Upload failed")
    } finally {
      setUploadingClipId(null)
    }
  }

  async function saveClipMetadata() {
    if (!editingClip) return
    setSavingEdit(true)
    try {
      await api(`/api/clips/${editingClip.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: editingClip.title,
          description: editingClip.description,
          hashtags: editingClip.hashtags,
        }),
      })
      toast.success("Title and description saved")
      setEditingClip(null)
      await load()
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Save failed")
    } finally {
      setSavingEdit(false)
    }
  }

  async function changePrivacy(next: string) {
    setPrivacy(next)
    try {
      await api("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ defaultPrivacy: next }),
      })
    } catch {
      /* keep local choice even if background settings sync fails */
    }
  }

  function askUpload(clipId: string) {
    if (privacy === "public" && !status?.settings.hasConfirmedFirstPublic) {
      setPendingClip(clipId)
      setConfirmOpen(true)
      return
    }
    void upload(clipId, privacy === "public")
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copied`)
    } catch {
      toast.error(`Could not copy ${label.toLowerCase()}`)
    }
  }

  async function markManualUpload() {
    if (!manualClip) return
    setSavingManual(true)
    try {
      await api(`/api/clips/${manualClip.id}/manual-publish`, {
        method: "POST",
        body: JSON.stringify({
          youtubeUrl: manualYoutubeUrl.trim(),
          privacy,
        }),
      })
      toast.success("Marked as uploaded via YouTube Studio")
      setManualClip(null)
      setManualYoutubeUrl("")
      await load()
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Could not mark uploaded")
    } finally {
      setSavingManual(false)
    }
  }

  if (error && !status) return <p className="border border-destructive bg-destructive/10 px-4 py-3 font-mono text-xs text-destructive">{error}</p>
  if (!status) return <PageSkeleton cards={3} />

  const quotaWidth = Math.min(100, (status.quota.used / Math.max(1, status.quota.limit)) * 100)
  const uploadsLeftToday = Math.floor(status.quota.remaining / QUOTA_COSTS.videosInsert)
  const studioUrl = youtubeStudioUploadUrl(status.channelId)

  return (
    <div className="animate-rise space-y-5">
      <header className="border-b border-border pb-4">
        <p className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
          Publishing
        </p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight md:text-4xl">
          Publishing
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Uploads use your own Google Cloud project. An unverified app can be limited to private videos until Google reviews it. Default privacy stays private.
        </p>
      </header>
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle>{status.connected ? status.channelTitle || "Connected channel" : "YouTube is not connected"}</CardTitle>
          <CardDescription>
            API quota today: {status.quota.used.toLocaleString()} / {status.quota.limit.toLocaleString()} units ({uploadsLeftToday} API upload{uploadsLeftToday === 1 ? "" : "s"} left · 1,600 units each).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {connectError && !status.connected ? (
            <p role="alert" className="border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {connectError}
            </p>
          ) : null}
          <div className="h-2.5 overflow-hidden border border-border bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: `${quotaWidth}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">
            {uploadsLeftToday === 0
              ? "Today's free YouTube Data API quota is full. Upload extra clips free in YouTube Studio (uses 0 API quota), or schedule API uploads for tomorrow."
              : "Want to save API quota or upload more than 6 clips a day? Download the MP4 and upload directly in YouTube Studio for free (0 API units)."}
          </p>
          <div className="flex flex-wrap gap-2">
            {!status.connected && <Button onClick={connect}>Connect YouTube</Button>}
            {status.connected && (
              <Button
                variant="outline"
                onClick={async () => {
                  await api("/api/youtube/disconnect", { method: "POST" })
                  toast.success("Disconnected")
                  await load()
                }}
              >
                Disconnect
              </Button>
            )}
            <a
              href={studioUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-1.5 border border-border px-3 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase hover:border-foreground/50"
            >
              Open YouTube Studio
              <ExternalLink className="size-3.5" />
            </a>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle>Approved clips</CardTitle>
          <CardDescription>Public uploads ask the first time, even if you came here on purpose.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-[200px_1fr]">
            <div className="space-y-1.5">
              <Label className="font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase">
                Visibility
              </Label>
              <Select value={privacy} onValueChange={(value) => void changePrivacy(value || "private")}>
                <SelectTrigger className="w-full">
                  <SelectValue>{PRIVACY_LABEL[privacy] ?? privacy}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="private">Private</SelectItem>
                  <SelectItem value="unlisted">Unlisted</SelectItem>
                  <SelectItem value="public">Public</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono text-[10.5px] tracking-[0.08em] text-muted-foreground uppercase">
                Timing
              </Label>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-grid grid-cols-2 border border-border bg-muted/40 p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setUploadMode("now")
                      setScheduleAt("")
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase transition-colors ${
                      uploadMode === "now" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Send className="size-3" />
                    Upload now
                  </button>
                  <button
                    type="button"
                    onClick={() => setUploadMode("schedule")}
                    className={`flex items-center gap-1.5 px-3 py-1.5 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase transition-colors ${
                      uploadMode === "schedule" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <CalendarClock className="size-3" />
                    Scheduled
                  </button>
                </div>
                {uploadMode === "schedule" ? (
                  <div className="min-w-[240px] flex-1">
                    <DateTimePicker value={scheduleAt} onChange={setScheduleAt} placeholder="Pick publish date & time" />
                  </div>
                ) : (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    Queues immediately when you click Upload now
                  </span>
                )}
              </div>
            </div>
          </div>
          {clips.length === 0 && <p className="text-sm text-muted-foreground">Approve a rendered clip in the library first.</p>}
          {clips.map((clip) => {
            const uploadJob = clip.jobs?.find((j) => j.type === "upload_youtube")
            const isUploading =
              uploadingClipId === clip.id ||
              clip.uploads?.[0]?.status === "pending" ||
              clip.uploads?.[0]?.status === "uploading" ||
              Boolean(uploadJob)
            return (
              <div key={clip.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{clip.title}</p>
                  {clip.description ? (
                    <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{clip.description}</p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" disabled={isUploading} onClick={() => setEditingClip({ ...clip })}>
                    <Pencil className="size-3.5" />
                    Edit
                  </Button>
                  <a
                    href={apiUrl(`/api/media/clips/${clip.id}?download=1`)}
                    download
                    className="inline-flex h-8 items-center gap-1.5 border border-border px-2.5 font-mono text-[11px] font-semibold tracking-[0.06em] uppercase hover:border-foreground/50"
                  >
                    <Download className="size-3.5" />
                    MP4
                  </a>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void copyText(clip.title, "Title")}
                  >
                    <Copy className="size-3.5" />
                    Title
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void copyText(formatStudioDescription(clip.description, clip.hashtags), "Description")}
                  >
                    <Copy className="size-3.5" />
                    Description
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isUploading}
                    onClick={() => {
                      setManualYoutubeUrl("")
                      setManualClip(clip)
                    }}
                  >
                    <Check className="size-3.5" />
                    Mark uploaded
                  </Button>
                  <Button
                    size="sm"
                    disabled={
                      isUploading ||
                      (uploadMode === "schedule" && !scheduleAt) ||
                      (uploadMode === "now" && uploadsLeftToday === 0)
                    }
                    title={
                      uploadMode === "now" && uploadsLeftToday === 0
                        ? "Daily YouTube API quota reached. Download MP4 to upload free in YouTube Studio, or schedule for tomorrow."
                        : undefined
                    }
                    onClick={() => askUpload(clip.id)}
                  >
                    {isUploading ? (
                      <>
                        <Loader2 className="size-3.5 animate-spin" />
                        {uploadJob?.progress ? `Uploading (${uploadJob.progress}%)…` : "Uploading…"}
                      </>
                    ) : uploadMode === "schedule" ? (
                      "Schedule upload"
                    ) : uploadsLeftToday === 0 ? (
                      "API quota full"
                    ) : (
                      "Upload now"
                    )}
                  </Button>
                </div>
              </div>
            )
          })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle>History</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {status.uploads.length === 0 && <p className="text-sm text-muted-foreground">No uploads yet.</p>}
          {status.uploads.map((upload) => (
            <div key={upload.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-border/60 pt-3 first:border-t-0 first:pt-0">
              <div>
                <p className="font-medium">{upload.title}</p>
                <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {upload.platform === "youtube_studio" ? "YouTube Studio · " : ""}
                  {upload.privacy}
                  {upload.youtubeVideoId ? ` · ${upload.youtubeVideoId}` : ""}
                  {upload.error ? ` · ${upload.error}` : ""}
                </p>
              </div>
              <Badge variant="outline">{upload.status}</Badge>
            </div>
          ))}
        </CardContent>
      </Card>
      <Dialog open={editingClip !== null} onOpenChange={(open) => !open && setEditingClip(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit clip details</DialogTitle>
            <DialogDescription>
              Update the YouTube Short title, description, and hashtags before uploading.
            </DialogDescription>
          </DialogHeader>
          {editingClip ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="edit-clip-title">Title</Label>
                <Input
                  id="edit-clip-title"
                  value={editingClip.title}
                  onChange={(event) => setEditingClip({ ...editingClip, title: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-clip-description">Description</Label>
                <Textarea
                  id="edit-clip-description"
                  rows={4}
                  value={editingClip.description}
                  onChange={(event) => setEditingClip({ ...editingClip, description: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-clip-hashtags">Hashtags</Label>
                <Input
                  id="edit-clip-hashtags"
                  value={editingClip.hashtags.join(" ")}
                  onChange={(event) =>
                    setEditingClip({ ...editingClip, hashtags: event.target.value.split(/\s+/).filter(Boolean) })
                  }
                />
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={savingEdit} onClick={() => setEditingClip(null)}>Cancel</Button>
            <Button disabled={savingEdit} onClick={() => void saveClipMetadata()}>
              {savingEdit ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={manualClip !== null} onOpenChange={(open) => !open && setManualClip(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark uploaded via YouTube Studio</DialogTitle>
            <DialogDescription>
              Uploading in YouTube Studio uses 0 API quota. Record it here so this clip moves out of your upload queue.
            </DialogDescription>
          </DialogHeader>
          {manualClip ? (
            <div className="space-y-3">
              <p className="text-sm font-medium">{manualClip.title}</p>
              <div className="space-y-1.5">
                <Label htmlFor="manual-youtube-url">YouTube Short URL or video ID (optional)</Label>
                <Input
                  id="manual-youtube-url"
                  placeholder="https://youtube.com/shorts/... or leave blank"
                  value={manualYoutubeUrl}
                  onChange={(event) => setManualYoutubeUrl(event.target.value)}
                />
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={savingManual} onClick={() => setManualClip(null)}>Cancel</Button>
            <Button disabled={savingManual} onClick={() => void markManualUpload()}>
              {savingManual ? "Saving…" : "Confirm uploaded"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publish this Short publicly?</DialogTitle>
            <DialogDescription>
              This is the first public upload from Cleepsy. It will be visible to anyone if YouTube accepts a public privacy status. Unverified apps are often forced to stay private.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button
              onClick={() => {
                setConfirmOpen(false)
                if (pendingClip) void upload(pendingClip, true)
              }}
            >
              Confirm public upload
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
