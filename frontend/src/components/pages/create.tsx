"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { api } from "@/components/format"
import { uploadSourceVideo } from "@/lib/client/upload-video"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

const PERMISSION = "I own this video or have permission to reuse it. Clipsy will not try to bypass DRM or access controls."

type Job = { id: string; status: string; progress: number; message: string; error: string; type: string; sourceVideoId?: string | null }

const SOURCE_JOBS = new Set(["import_youtube", "process_video"])
const ACTIVE = new Set(["pending", "running"])

export function CreatePage() {
  const [url, setUrl] = useState("")
  const [allowedUrl, setAllowedUrl] = useState(false)
  const [allowedFile, setAllowedFile] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [job, setJob] = useState<Job | null>(null)
  const [videoId, setVideoId] = useState("")
  const [busy, setBusy] = useState(false)
  const [clips, setClips] = useState(0)
  const [styles, setStyles] = useState<{ id: string; name: string; isDefault: boolean; summary: string }[]>([])
  const [styleId, setStyleId] = useState("")
  const [title, setTitle] = useState("")

  // Work runs on the server, so after a refresh, a new tab or signing in again,
  // pick up the video that is still downloading or being processed.
  useEffect(() => {
    let alive = true
    api<{ jobs: Job[] }>("/api/jobs")
      .then((body) => {
        const running = body.jobs.find((item) => SOURCE_JOBS.has(item.type) && ACTIVE.has(item.status) && item.sourceVideoId)
        if (!alive || !running?.sourceVideoId) return
        setJob((current) => current ?? running)
        setVideoId((current) => current || running.sourceVideoId || "")
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    api<{ styles: { id: string; name: string; isDefault: boolean; profile: { summary: string } }[] }>("/api/styles")
      .then((body) => {
        setStyles(body.styles.map((style) => ({ id: style.id, name: style.name, isDefault: style.isDefault, summary: style.profile.summary })))
        setStyleId(body.styles.find((style) => style.isDefault)?.id ?? "none")
      })
      .catch(() => setStyleId("none"))
  }, [])

  useEffect(() => {
    // A finished download hands over to processing, so keep watching the video until that starts.
    const handingOver = job?.type === "import_youtube" && job.status === "succeeded"
    if (!job || job.id === "uploading" || (!ACTIVE.has(job.status) && !handingOver)) return
    const timer = setInterval(() => {
      api<{ job: Job }>(`/api/jobs/${job.id}`)
        .then((body) => setJob(body.job))
        .catch((error: Error) => toast.error(error.message))
      if (videoId) {
        api<{ video: { title: string; clips: unknown[]; jobs: Job[] } }>(`/api/videos/${videoId}`)
          .then((body) => {
            setClips(body.video.clips.length)
            setTitle(body.video.title)
            const active = body.video.jobs.find((item) => ACTIVE.has(item.status))
            const processed = body.video.jobs.find((item) => item.type === "process_video")
            if (active && active.id !== job.id) setJob(active)
            else if (!active && handingOver && processed) setJob(processed)
          })
          .catch(() => undefined)
      }
    }, 1500)
    return () => clearInterval(timer)
  }, [job, videoId])

  async function importUrl() {
    setBusy(true)
    try {
      const body = await api<{ videoId: string; jobId: string }>("/api/videos/import", {
        method: "POST",
        body: JSON.stringify({ url, permissionConfirmed: allowedUrl, styleId: styleId || "none" }),
      })
      setVideoId(body.videoId)
      setJob({ id: body.jobId, status: "pending", progress: 0, message: "Queued", error: "", type: "import_youtube" })
      toast.success("Download queued")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import failed")
    } finally {
      setBusy(false)
    }
  }

  async function uploadFile() {
    if (!file) return
    setBusy(true)
    try {
      const data = await uploadSourceVideo(file, styleId || "none", (pct) => {
        setJob({
          id: "uploading",
          status: "running",
          progress: Math.round(pct * 100),
          message: `Uploading video (${Math.round(pct * 100)}%)`,
          error: "",
          type: "process_video",
        })
      })
      setVideoId(data.videoId)
      setJob({ id: data.jobId, status: "pending", progress: 0, message: "Queued", error: "", type: "process_video" })
      toast.success("File stored. Transcription is queued.")
    } catch (error) {
      setJob((current) => (current?.id === "uploading" ? null : current))
      toast.error(error instanceof Error ? error.message : "Upload failed")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="animate-rise space-y-6">
      <header className="border-b border-border pb-4">
        <p className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
          Create
        </p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight md:text-4xl">
          Create clips
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Upload a video directly from your device (recommended — works cleanly on cloud and local deployments), or paste a YouTube link when running a local worker.
        </p>
      </header>
      <section className="flex flex-wrap items-center gap-x-4 gap-y-2 border border-border bg-card px-4 py-3">
        <label htmlFor="style-pick" className="text-sm font-medium">
          Edit like
        </label>
        <select
          id="style-pick"
          value={styleId}
          onChange={(event) => setStyleId(event.target.value)}
          className="h-9 min-w-48 border border-border bg-background px-2.5 font-mono text-xs outline-none focus-visible:border-foreground"
        >
          <option value="none">No style (Settings defaults)</option>
          {styles.map((style) => (
            <option key={style.id} value={style.id}>
              {style.name}
              {style.isDefault ? " (default)" : ""}
            </option>
          ))}
        </select>
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {styles.find((style) => style.id === styleId)?.summary ||
            (styles.length === 0 ? "Teach Clipsy your look from Shorts you've made." : "Clip length, captions and branding come from the style.")}
        </p>
        <Link href="/styles" className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
          {styles.length === 0 ? "Create a style" : "Manage styles"}
        </Link>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="border-b border-border pb-3">
            <CardTitle>Direct file upload (recommended)</CardTitle>
            <CardDescription>Reliable on every deployment — connects straight to Google Drive when enabled for large files.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Input type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.mkv" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            <Label className="items-start gap-3 border border-border bg-muted/40 p-3">
              <Checkbox checked={allowedFile} onCheckedChange={(checked) => setAllowedFile(checked === true)} />
              <span className="text-xs leading-5 font-normal text-foreground/85">{PERMISSION}</span>
            </Label>
            <Button disabled={busy || !allowedFile || !file} onClick={uploadFile}>
              Upload and find moments
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="border-b border-border pb-3">
            <CardTitle>YouTube URL (local worker)</CardTitle>
            <CardDescription>Best when running your own local worker — cloud datacenter IPs are often blocked by YouTube.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://www.youtube.com/watch?v=..." />
            <Label className="items-start gap-3 border border-border bg-muted/40 p-3">
              <Checkbox checked={allowedUrl} onCheckedChange={(checked) => setAllowedUrl(checked === true)} />
              <span className="text-xs leading-5 font-normal text-foreground/85">{PERMISSION}</span>
            </Label>
            <Button variant="outline" disabled={busy || !allowedUrl || !url.trim()} onClick={importUrl}>
              Queue YouTube import
            </Button>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle>Job</CardTitle>
          <CardDescription>One source video is processed at a time. With a style, clip length, captions and branding come from it; otherwise from Settings.</CardDescription>
        </CardHeader>
        <CardContent>
          {!job && <p className="text-sm text-muted-foreground">No job yet.</p>}
          {job && (
            <div className="space-y-2.5">
              {title && title !== "Untitled" ? <p className="truncate text-sm font-medium">{title}</p> : null}
              {ACTIVE.has(job.status) ? (
                <p className="text-xs text-muted-foreground">
                  This runs on the server. You can refresh, close the tab or sign out, and it keeps going.
                </p>
              ) : null}
              <div className="flex justify-between font-mono text-xs">
                <span>{job.message || job.status}</span>
                <span className="tabular-nums text-muted-foreground">{job.progress}%</span>
              </div>
              <div className="h-2.5 overflow-hidden border border-border bg-muted">
                <div
                  className={`h-full bg-primary transition-all duration-500 ease-out ${job.status === "running" || job.status === "pending" ? "stripes animate-stripes" : ""}`}
                  style={{ width: `${job.progress}%` }}
                />
              </div>
              {job.error && <p className="border border-destructive bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive">{job.error}</p>}
              {clips > 0 && (
                <p className="font-mono text-xs text-foreground">
                  {clips} clips are in the{" "}
                  <Link href="/library" className="underline underline-offset-2">
                    library
                  </Link>
                  , including ones still rendering.
                </p>
              )}
              <p className="font-mono text-[11px] text-muted-foreground">
                Rankings explain the cut. They do not predict views.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
