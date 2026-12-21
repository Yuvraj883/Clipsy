"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"

import { api } from "@/components/format"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageSkeleton } from "@/components/ui/page"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"

type Settings = Record<string, string | number | boolean | null>
type AiInfo = { provider: "groq" | "claude" | "nvidia" | "ollama"; model: string; configured: boolean }

export function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [aiInfo, setAiInfo] = useState<AiInfo | null>(null)
  const [models, setModels] = useState<string[]>([])
  const [modelNote, setModelNote] = useState("")
  const [secret, setSecret] = useState("")
  const [confirmPublic, setConfirmPublic] = useState(false)
  const [error, setError] = useState("")
  const [isAdmin, setIsAdmin] = useState(false)

  async function load() {
    try {
      const body = await api<{ settings: Settings; isAdmin?: boolean; ai?: AiInfo }>("/api/settings")
      setSettings(body.settings)
      setAiInfo(body.ai ?? null)
      setIsAdmin(Boolean(body.isAdmin))
      if (!body.isAdmin) {
        setError("")
        return
      }
      if (!body.ai || body.ai.provider === "ollama") {
        const listed = await api<{ models: string[]; error?: string }>("/api/ollama/models")
        setModels(listed.models)
        setModelNote(listed.error || "")
      } else {
        setModels([])
        setModelNote("")
      }
      setError("")
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load settings")
    }
  }

  useEffect(() => {
    const kick = setTimeout(() => void load(), 0)
    return () => clearTimeout(kick)
  }, [])

  function set<K extends string>(key: K, value: Settings[K]) {
    setSettings((current) => (current ? { ...current, [key]: value } : current))
  }

  async function setAndSave<K extends string>(key: K, value: Settings[K]) {
    set(key, value)
    try {
      const body = await api<{ settings: Settings }>("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ [key]: value }),
      })
      setSettings(body.settings)
      toast.success("Settings saved")
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Save failed")
    }
  }

  async function save(extra?: Record<string, unknown>) {
    if (!settings) return
    try {
      const body = await api<{ settings: Settings }>("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ ...settings, googleClientSecret: secret, ...extra }),
      })
      setSettings(body.settings)
      setSecret("")
      toast.success("Settings saved")
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Save failed")
    }
  }

  if (error && !settings) return <p className="border border-destructive bg-destructive/10 px-4 py-3 font-mono text-xs text-destructive">{error}</p>
  if (!settings) return <PageSkeleton cards={3} />

  return (
    <div className="animate-rise space-y-5">
      <header className="border-b border-border pb-4">
        <p className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
          Settings
        </p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight md:text-4xl">
          Settings
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Defaults keep review on and privacy private. Unattended public posting stays off until you confirm it here.
        </p>
      </header>
      {isAdmin ? <AdminNote /> : null}
      {isAdmin ? (
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle>Models</CardTitle>
          <CardDescription>
            {aiInfo?.provider === "nvidia"
              ? `Using NVIDIA NIM (${aiInfo.model}) on the server — local Ollama is not needed.`
              : aiInfo?.provider === "claude"
                ? `Using Claude (${aiInfo.model}) on the server — local Ollama is not needed.`
                : modelNote || "Ollama models reported by the local daemon."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {!aiInfo || aiInfo.provider === "ollama" ? (
            <>
              <label className="space-y-1.5 text-[13px] font-medium text-muted-foreground">
                Ollama model
                <Select value={String(settings.ollamaModel)} onValueChange={(value) => set("ollamaModel", value || "")}>
                  <SelectTrigger className="w-full text-foreground"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[String(settings.ollamaModel), ...models.filter((model) => model !== settings.ollamaModel)].map((model) => (
                      <SelectItem key={model} value={model}>{model}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <Field label="Ollama URL" value={String(settings.ollamaBaseUrl)} onChange={(value) => set("ollamaBaseUrl", value)} />
            </>
          ) : (
            <div className="sm:col-span-2 border border-border bg-muted/35 px-3 py-2.5 text-xs text-muted-foreground">
              Server AI: <span className="font-mono text-foreground">{aiInfo.provider} · {aiInfo.model}</span>{" "}
              {aiInfo.configured ? "(API key set)" : "(missing API key in server env)"}
            </div>
          )}
          <Field label="Whisper binary" value={String(settings.whisperBinaryPath)} onChange={(value) => set("whisperBinaryPath", value)} />
          <Field label="Whisper model file" value={String(settings.whisperModelPath)} onChange={(value) => set("whisperModelPath", value)} />
          <Field label="Whisper threads" type="number" value={String(settings.whisperThreads)} onChange={(value) => set("whisperThreads", Number(value))} />
        </CardContent>
      </Card>
      ) : null}
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle>Picture and length</CardTitle>
          <CardDescription>Blurred background is the default for horizontal gameplay. FFmpeg runs one encode at a time.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <Choice label="Crop" value={String(settings.cropMode)} options={["blur", "center", "smart"]} onChange={(value) => set("cropMode", value)} />
          {isAdmin ? (
            <>
              <Choice label="Encoder" value={String(settings.videoEncoder)} options={["auto", "libx264", "h264_videotoolbox"]} onChange={(value) => set("videoEncoder", value)} />
              <Field label="CRF" type="number" value={String(settings.ffmpegCrf)} onChange={(value) => set("ffmpegCrf", Number(value))} />
              <Choice label="x264 preset" value={String(settings.ffmpegPreset)} options={["ultrafast", "superfast", "veryfast", "faster", "fast", "medium"]} onChange={(value) => set("ffmpegPreset", value)} />
            </>
          ) : null}
          <Field label="Clips per video" type="number" value={String(settings.clipsPerVideo)} onChange={(value) => set("clipsPerVideo", Number(value))} />
          <Field label="Min seconds" type="number" value={String(settings.minDurationSec)} onChange={(value) => set("minDurationSec", Number(value))} />
          <Field label="Max seconds" type="number" value={String(settings.maxDurationSec)} onChange={(value) => set("maxDurationSec", Number(value))} />
          <Toggle label="Burned-in captions" checked={Boolean(settings.subtitlesEnabled)} onChange={(value) => set("subtitlesEnabled", value)} />
          <Toggle label="Auto title, description, hashtags" checked={Boolean(settings.autoMetadata)} onChange={(value) => set("autoMetadata", value)} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle>Storage</CardTitle>
          <CardDescription>
            {isAdmin
              ? "Leave the directory blank to use data/library in this project. Sources stay until you opt in to deletion."
              : "Free up space by removing the rendered files of clips that are already published."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {isAdmin ? (
            <>
              <Field label="Storage directory" value={String(settings.storageDir)} onChange={(value) => set("storageDir", value)} />
              <Field label="Warn below (GB)" type="number" value={String(settings.diskWarnThresholdGb)} onChange={(value) => set("diskWarnThresholdGb", Number(value))} />
              <Toggle label="Delete source files after a successful render" checked={Boolean(settings.deleteSourcesAfterSuccess)} onChange={(value) => set("deleteSourcesAfterSuccess", value)} />
            </>
          ) : null}
          <div className="flex flex-wrap gap-2 self-end">
            {isAdmin ? (
              <Button variant="outline" onClick={async () => {
                const body = await api<{ tempRemoved: number }>("/api/storage/cleanup", { method: "POST", body: JSON.stringify({}) })
                toast.success(`Removed ${body.tempRemoved} temp items`)
              }}>Clean temp files</Button>
            ) : null}
            <Button variant="outline" onClick={async () => {
              const body = await api<{ rendersRemoved: number }>("/api/storage/cleanup", { method: "POST", body: JSON.stringify({ publishedRenders: true }) })
              toast.success(`Removed ${body.rendersRemoved} published renders`)
            }}>Delete published renders</Button>
          </div>
        </CardContent>
      </Card>
      {isAdmin ? (
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle>YouTube OAuth</CardTitle>
          <CardDescription>Client secret is encrypted at rest. Env values win when they are set. Clipsy never asks for your Google password.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <Field label="Client ID" value={String(settings.googleClientId)} onChange={(value) => set("googleClientId", value)} />
          <label className="space-y-1.5 text-[13px] font-medium text-muted-foreground">
            Client secret {settings.googleClientSecretSet ? "(already stored)" : ""}
            <Input type="password" value={secret} placeholder={settings.googleClientSecretSet ? "Leave blank to keep" : "Paste secret"} onChange={(event) => setSecret(event.target.value)} autoComplete="off" />
          </label>
          <Field
            label="Daily YouTube API quota (units)"
            type="number"
            value={String(settings.quotaLimit ?? 10000)}
            onChange={(value) => set("quotaLimit", Number(value))}
          />
          <p className="self-end text-xs text-muted-foreground">
            Google&apos;s free default is 10,000 (~6 API uploads/day). Only raise this after Google approves a free quota extension; otherwise upload extra clips free in YouTube Studio from Publishing.
          </p>
        </CardContent>
      </Card>
      ) : null}
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle>Automation</CardTitle>
          <CardDescription>Manual review and private privacy are the defaults. A daily run uses the machine clock.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <Toggle label="Manual review" checked={Boolean(settings.manualReview)} onChange={(value) => void setAndSave("manualReview", value)} />
          <Choice label="Frequency" value={String(settings.publishFrequency)} options={["manual", "daily", "after_approval"]} onChange={(value) => void setAndSave("publishFrequency", value)} />
          <Field label="Schedule time" value={String(settings.scheduleTime)} onChange={(value) => set("scheduleTime", value)} />
          <Choice label="Default privacy" value={String(settings.defaultPrivacy)} options={["private", "unlisted", "public"]} onChange={(value) => void setAndSave("defaultPrivacy", value)} />
          <Toggle
            label="Allow unattended public publishing"
            checked={Boolean(settings.allowUnattendedPublic)}
            onChange={(value) => {
              if (value) setConfirmPublic(true)
              else set("allowUnattendedPublic", false)
            }}
          />
        </CardContent>
      </Card>
      <Button onClick={() => save()}>Save settings</Button>
      <Dialog open={confirmPublic} onOpenChange={setConfirmPublic}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Allow unattended public uploads?</DialogTitle>
            <DialogDescription>
              After the first public upload is confirmed by hand, Clipsy may publish later clips as public without asking again. YouTube can still force them private if the Google app is unverified.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmPublic(false)}>Keep it off</Button>
            <Button onClick={() => { set("allowUnattendedPublic", true); setConfirmPublic(false); void save({ allowUnattendedPublic: true, confirmUnattendedPublic: true }) }}>
              Enable it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function AdminNote() {
  return (
    <p className="border border-dashed border-border px-4 py-3 font-mono text-xs text-muted-foreground">
      You are an admin. Models, encoding, storage and Google OAuth apply to every user on this server.
    </p>
  )
}

function Field({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (value: string) => void; type?: string }) {
  return (
    <label className="space-y-1.5 text-[13px] font-medium text-muted-foreground">
      {label}
      <Input type={type} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}

function Choice({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <label className="space-y-1.5 text-[13px] font-medium text-muted-foreground">
      {label}
      <Select value={value} onValueChange={(next) => onChange(next || value)}>
        <SelectTrigger className="w-full text-foreground"><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}
        </SelectContent>
      </Select>
    </label>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <Label className="justify-between border border-border bg-muted/35 px-3 py-2.5 text-xs">
      {label}
      <Switch checked={checked} onCheckedChange={onChange} />
    </Label>
  )
}
