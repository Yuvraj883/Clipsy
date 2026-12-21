"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeft, Film, ImageIcon, Loader2, ScanSearch, Trash2, Type, Upload } from "lucide-react"
import { toast } from "sonner"

import { apiUrl } from "@/lib/api-client"
import { api, redirectToLogin } from "@/components/format"
import { STYLE_STATUS } from "@/components/pages/styles"
import { StylePreview } from "@/components/styles/preview"
import type { AssetKind, StyleAssetView, StyleView } from "@/components/styles/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PageSkeleton } from "@/components/ui/page"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { CREATOR_STYLE_PRESETS } from "@/lib/styles/presets"
import type { Corner, StyleProfile } from "@/lib/styles/profile"

const ACCEPT: Record<AssetKind, string> = {
  sample: "video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.mkv,.m4v",
  reference: "image/png,image/jpeg,image/webp",
  logo: "image/png,image/webp,image/jpeg",
  overlay: "image/png,image/webp",
  font: ".ttf,.otf,font/ttf,font/otf",
}

const panel = "border border-border bg-card"

function Panel({ title, hint, action, children }: { title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={panel}>
      <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {action}
      </div>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  )
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="grid gap-1.5 sm:grid-cols-[9rem_1fr] sm:items-center sm:gap-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="min-w-0">
        {children}
        {hint ? <span className="mt-1 block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  )
}

function ColorInput({ value, onChange, allowNone = false }: { value: string; onChange: (value: string) => void; allowNone?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <input
        type="color"
        value={value || "#FFFFFF"}
        onChange={(event) => onChange(event.target.value.toUpperCase())}
        className="h-9 w-11 cursor-pointer border border-border bg-background p-0.5"
      />
      <Input value={value} onChange={(event) => onChange(event.target.value)} placeholder={allowNone ? "None" : "#FFFFFF"} className="w-28 uppercase" />
      {allowNone && value ? (
        <button type="button" onClick={() => onChange("")} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
          None
        </button>
      ) : null}
    </span>
  )
}

function Range({ value, min, max, step = 1, onChange, unit = "" }: { value: number; min: number; max: number; step?: number; onChange: (value: number) => void; unit?: string }) {
  return (
    <span className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-[var(--primary)]"
      />
      <span className="w-14 shrink-0 text-right text-sm tabular-nums">
        {value}
        {unit}
      </span>
    </span>
  )
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <span className="inline-flex flex-wrap border border-border">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={`h-8 px-3 text-xs transition-colors ${value === option.value ? "bg-foreground text-background" : "hover:bg-muted"}`}
        >
          {option.label}
        </button>
      ))}
    </span>
  )
}

export function StyleEditorPage() {
  const id = useSearchParams().get("id") ?? ""
  const router = useRouter()
  const [style, setStyle] = useState<StyleView | null>(null)
  const [profile, setProfile] = useState<StyleProfile | null>(null)
  const [name, setName] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState<"" | "saving" | "saved">("")
  const [uploading, setUploading] = useState<AssetKind | "">("")
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pickers = useRef<Partial<Record<AssetKind, HTMLInputElement | null>>>({})

  const apply = useCallback((next: StyleView) => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    setStyle(next)
    setProfile(next.profile)
    setName(next.name)
  }, [])

  useEffect(() => {
    if (!id) {
      const timer = setTimeout(() => setError("No style was picked."), 0)
      return () => clearTimeout(timer)
    }
    api<{ style: StyleView }>(`/api/styles/${id}`)
      .then((body) => apply(body.style))
      .catch((reason: Error) => setError(reason.message))
  }, [id, apply])

  // While analysis runs, check back until it finishes.
  useEffect(() => {
    if (style?.status !== "analyzing") return
    const timer = setInterval(() => {
      api<{ style: StyleView }>(`/api/styles/${id}`)
        .then((body) => {
          if (body.style.status !== "analyzing") {
            apply(body.style)
            if (body.style.status === "ready") toast.success("Style analyzed")
            if (body.style.status === "failed") toast.error(body.style.error || "Analysis failed")
          }
        })
        .catch(() => undefined)
    }, 2500)
    return () => clearInterval(timer)
  }, [style?.status, id, apply])

  function update(change: (current: StyleProfile) => StyleProfile) {
    setProfile((current) => {
      if (!current) return current
      const next = change(current)
      if (saveTimer.current) clearTimeout(saveTimer.current)
      setSaving("saving")
      saveTimer.current = setTimeout(async () => {
        try {
          const body = await api<{ style: StyleView }>(`/api/styles/${id}`, { method: "PATCH", body: JSON.stringify({ profile: next }) })
          setStyle(body.style)
          setSaving("saved")
        } catch (reason) {
          setSaving("")
          toast.error(reason instanceof Error ? reason.message : "Couldn't save")
        }
      }, 600)
      return next
    })
  }

  const captions = (patch: Partial<StyleProfile["captions"]>) => update((p) => ({ ...p, captions: { ...p.captions, ...patch } }))
  const hook = (patch: Partial<StyleProfile["hook"]>) => update((p) => ({ ...p, hook: { ...p.hook, ...patch } }))
  const edit = (patch: Partial<StyleProfile["edit"]>) => update((p) => ({ ...p, edit: { ...p.edit, ...patch } }))
  const logo = (patch: Partial<StyleProfile["logo"]>) => update((p) => ({ ...p, logo: { ...p.logo, ...patch } }))

  async function saveMeta(patch: { name?: string; isDefault?: boolean }) {
    try {
      const body = await api<{ style: StyleView }>(`/api/styles/${id}`, { method: "PATCH", body: JSON.stringify(patch) })
      setStyle(body.style)
      setName(body.style.name)
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Couldn't save")
    }
  }

  async function upload(kind: AssetKind, files: FileList | null) {
    const list = Array.from(files ?? [])
    if (list.length === 0) return
    setUploading(kind)
    try {
      for (const file of list) {
        const response = await fetch(apiUrl(`/api/styles/${id}/assets`), {
          method: "POST",
          credentials: "include",
          headers: {
            "x-asset-kind": kind,
            "x-filename": encodeURIComponent(file.name),
            "content-type": file.type || "application/octet-stream",
          },
          body: file,
        })
        const body = await response.json().catch(() => ({}))
        if (response.status === 401) {
          redirectToLogin()
          return
        }
        if (!response.ok) throw new Error(body.error || `Upload failed (${response.status})`)
        apply(body.style)
      }
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Upload failed")
    } finally {
      setUploading("")
      const input = pickers.current[kind]
      if (input) input.value = ""
    }
  }

  async function removeAsset(asset: StyleAssetView) {
    try {
      const body = await api<{ style: StyleView }>(`/api/styles/${id}/assets/${asset.id}`, { method: "DELETE" })
      apply(body.style)
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Couldn't remove the file")
    }
  }

  async function analyze() {
    try {
      const body = await api<{ style: StyleView }>(`/api/styles/${id}/analyze`, { method: "POST" })
      setStyle(body.style)
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Couldn't start the analysis")
    }
  }

  async function removeStyle() {
    if (!window.confirm(`Delete “${style?.name}” and its files? Videos that used it keep their clips.`)) return
    try {
      await api(`/api/styles/${id}`, { method: "DELETE" })
      router.push("/styles")
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Couldn't delete the style")
    }
  }

  if (error) {
    return (
      <div className="space-y-4">
        <Link href="/styles" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Styles
        </Link>
        <p className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
      </div>
    )
  }
  if (!style || !profile) return <PageSkeleton cards={3} />

  const of = (kind: AssetKind) => style.assets.filter((asset) => asset.kind === kind)
  const samples = of("sample")
  const references = of("reference")
  const logoAsset = of("logo")[0]
  const overlayAsset = of("overlay")[0]
  const fontAsset = of("font")[0]
  const analyzing = style.status === "analyzing"
  const canAnalyze = samples.length + references.length > 0

  const picker = (kind: AssetKind, multiple = false) => (
    <input
      ref={(node) => {
        pickers.current[kind] = node
      }}
      type="file"
      hidden
      multiple={multiple}
      accept={ACCEPT[kind]}
      onChange={(event) => void upload(kind, event.target.files)}
    />
  )
  const uploadButton = (kind: AssetKind, label: string) => (
    <Button variant="outline" size="sm" disabled={uploading !== ""} onClick={() => pickers.current[kind]?.click()}>
      {uploading === kind ? <Loader2 className="animate-spin" /> : <Upload />}
      {uploading === kind ? "Uploading…" : label}
    </Button>
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/styles" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Styles
        </Link>
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {saving === "saving" ? "Saving…" : saving === "saved" ? "All changes saved" : ""}
        </span>
      </div>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => name.trim() && name.trim() !== style.name && void saveMeta({ name })}
            onKeyDown={(event) => event.key === "Enter" && (event.target as HTMLInputElement).blur()}
            aria-label="Style name"
            className="w-full max-w-lg border-b border-transparent bg-transparent font-display text-2xl font-semibold outline-none hover:border-border focus:border-foreground"
          />
          <p className={`mt-1 text-sm ${style.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
            {STYLE_STATUS[style.status]}
            {style.status === "failed" && style.error ? `: ${style.error}` : ""}
            {profile.summary ? ` · ${profile.summary}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={style.isDefault} onCheckedChange={(checked) => void saveMeta({ isDefault: checked })} />
            Default style
          </label>
          <Button variant="ghost" size="sm" onClick={removeStyle} aria-label="Delete style">
            <Trash2 />
            Delete
          </Button>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_288px]">
        <div className="min-w-0 space-y-6">
          <Panel
            title="Creator defaults"
            hint="Load proven Instagram Reels & podcast caption, hook, and cut settings for Reels, Shorts and podcast clips."
          >
            <div className="flex flex-wrap gap-2">
              {CREATOR_STYLE_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    update((current) => ({
                      ...preset.profile,
                      logoAssetId: current.logoAssetId,
                      overlayAssetId: current.overlayAssetId,
                      fontAssetId: current.fontAssetId,
                    }))
                    toast.success(`Loaded ${preset.name} defaults`)
                  }}
                >
                  {preset.name}
                </Button>
              ))}
            </div>
          </Panel>

          <Panel
            title="Learn from your Shorts"
            hint="Upload 1–3 Shorts you've made (up to 3 minutes each) and screenshots of the caption look you want."
            action={
              <Button size="sm" onClick={analyze} disabled={!canAnalyze || analyzing}>
                {analyzing ? <Loader2 className="animate-spin" /> : <ScanSearch />}
                {analyzing ? "Analyzing…" : style.analyzedAt ? "Analyze again" : "Analyze"}
              </Button>
            }
          >
            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-sm font-medium">
                  Sample Shorts <span className="font-normal text-muted-foreground">{samples.length}/3</span>
                </p>
                {samples.length < 3 ? uploadButton("sample", "Add video") : null}
                {picker("sample", true)}
              </div>
              {samples.length === 0 ? (
                <p className="border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                  <Film className="mx-auto mb-2 size-5" />
                  Your own finished Shorts work best: they show the pacing, length and caption look.
                </p>
              ) : (
                <ul className="grid grid-cols-3 gap-3">
                  {samples.map((asset) => (
                    <li key={asset.id} className="group relative border border-border bg-background">
                      <video src={`${apiUrl(asset.url)}#t=1`} muted playsInline preload="metadata" className="aspect-[9/16] w-full bg-muted object-cover" />
                      <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                        <span className="truncate text-xs" title={asset.filename}>
                          {asset.durationSec ? `${Math.round(asset.durationSec)}s · ` : ""}
                          {asset.filename}
                        </span>
                        <button type="button" onClick={() => void removeAsset(asset)} aria-label={`Remove ${asset.filename}`} className="text-muted-foreground hover:text-destructive">
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-sm font-medium">
                  Reference images <span className="font-normal text-muted-foreground">{references.length}/6 · optional</span>
                </p>
                {references.length < 6 ? uploadButton("reference", "Add images") : null}
                {picker("reference", true)}
              </div>
              {references.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {references.map((asset) => (
                    <li key={asset.id} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element -- user upload served by the app */}
                      <img src={apiUrl(asset.url)} alt={asset.filename} className="size-20 border border-border object-cover" />
                      <button
                        type="button"
                        onClick={() => void removeAsset(asset)}
                        aria-label={`Remove ${asset.filename}`}
                        className="absolute top-1 right-1 flex size-6 items-center justify-center bg-background/90 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">Screenshots of captions or thumbnails you like. The server AI reads them alongside the samples.</p>
              )}
            </div>

            {style.notes ? (
              <div className="border-l-2 border-primary bg-muted/50 px-3 py-2 text-sm">
                {style.notes.split("\n").map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            ) : null}
          </Panel>

          <Panel title="Brand" hint="Added to every clip in this style.">
            <Field label="Logo" hint="PNG with a transparent background works best.">
              <span className="flex flex-wrap items-center gap-3">
                {logoAsset ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element -- user upload served by the app */}
                    <img src={logoAsset.url} alt="" className="h-9 max-w-24 border border-border bg-muted object-contain" />
                    <button type="button" onClick={() => void removeAsset(logoAsset)} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-destructive">
                      Remove
                    </button>
                  </>
                ) : null}
                {uploadButton("logo", logoAsset ? "Replace" : "Upload logo")}
                {picker("logo")}
              </span>
            </Field>
            {logoAsset ? (
              <>
                <Field label="Logo position">
                  <Segmented<Corner>
                    value={profile.logo.position}
                    onChange={(position) => logo({ position })}
                    options={[
                      { value: "top-left", label: "Top left" },
                      { value: "top-right", label: "Top right" },
                      { value: "bottom-left", label: "Bottom left" },
                      { value: "bottom-right", label: "Bottom right" },
                    ]}
                  />
                </Field>
                <Field label="Logo size">
                  <Range value={profile.logo.widthPct} min={5} max={60} unit="%" onChange={(widthPct) => logo({ widthPct })} />
                </Field>
                <Field label="Logo opacity">
                  <Range value={Math.round(profile.logo.opacity * 100)} min={10} max={100} unit="%" onChange={(value) => logo({ opacity: value / 100 })} />
                </Field>
              </>
            ) : null}
            <Field label="Frame overlay" hint="A 1080×1920 transparent PNG drawn over the whole clip (border, frame, subscribe bar).">
              <span className="flex flex-wrap items-center gap-3">
                {overlayAsset ? (
                  <>
                    <span className="flex items-center gap-1.5 text-sm">
                      <ImageIcon className="size-4 text-muted-foreground" />
                      {overlayAsset.filename}
                    </span>
                    <button type="button" onClick={() => void removeAsset(overlayAsset)} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-destructive">
                      Remove
                    </button>
                  </>
                ) : null}
                {uploadButton("overlay", overlayAsset ? "Replace" : "Upload overlay")}
                {picker("overlay")}
              </span>
            </Field>
            <Field label="Caption font" hint="TTF or OTF. Use a font you're licensed to use in videos.">
              <span className="flex flex-wrap items-center gap-3">
                {fontAsset ? (
                  <>
                    <span className="flex items-center gap-1.5 text-sm">
                      <Type className="size-4 text-muted-foreground" />
                      {fontAsset.fontFamily || fontAsset.filename}
                    </span>
                    <button type="button" onClick={() => void removeAsset(fontAsset)} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-destructive">
                      Remove
                    </button>
                  </>
                ) : null}
                {uploadButton("font", fontAsset ? "Replace" : "Upload font")}
                {picker("font")}
              </span>
            </Field>
          </Panel>

          <Panel
            title="Captions"
            action={<Switch checked={profile.captions.enabled} onCheckedChange={(enabled) => captions({ enabled })} aria-label="Captions on" />}
          >
            {profile.captions.enabled ? (
              <>
                {!fontAsset ? (
                  <Field label="Font" hint="Must be installed where clips render. Upload a font above to be sure.">
                    <Input value={profile.captions.font} onChange={(event) => captions({ font: event.target.value })} className="max-w-xs" />
                  </Field>
                ) : null}
                <Field label="Size">
                  <Range value={profile.captions.sizePx} min={28} max={140} unit="px" onChange={(sizePx) => captions({ sizePx })} />
                </Field>
                <Field label="Words at once">
                  <Range value={profile.captions.wordsPerLine} min={1} max={8} onChange={(wordsPerLine) => captions({ wordsPerLine })} />
                </Field>
                <Field label="Position">
                  <Segmented
                    value={profile.captions.position}
                    onChange={(position) => captions({ position })}
                    options={[
                      { value: "top", label: "Top" },
                      { value: "middle", label: "Middle" },
                      { value: "bottom", label: "Bottom" },
                    ]}
                  />
                </Field>
                <Field label="Text colour">
                  <ColorInput value={profile.captions.color} onChange={(color) => captions({ color })} />
                </Field>
                <Field label="Spoken word" hint="Colours the word being said. Leave empty for plain captions.">
                  <ColorInput allowNone value={profile.captions.highlightColor} onChange={(highlightColor) => captions({ highlightColor })} />
                </Field>
                <Field label="Background">
                  <Segmented
                    value={profile.captions.box ? "box" : "outline"}
                    onChange={(value) => captions({ box: value === "box" })}
                    options={[
                      { value: "outline", label: "Outline" },
                      { value: "box", label: "Solid box" },
                    ]}
                  />
                </Field>
                {profile.captions.box ? (
                  <Field label="Box colour">
                    <ColorInput value={profile.captions.boxColor} onChange={(boxColor) => captions({ boxColor })} />
                  </Field>
                ) : (
                  <>
                    <Field label="Outline colour">
                      <ColorInput value={profile.captions.outlineColor} onChange={(outlineColor) => captions({ outlineColor })} />
                    </Field>
                    <Field label="Outline width">
                      <Range value={profile.captions.outlineWidth} min={0} max={14} unit="px" onChange={(outlineWidth) => captions({ outlineWidth })} />
                    </Field>
                  </>
                )}
                <Field label="Text">
                  <span className="flex flex-wrap gap-5 text-sm">
                    <label className="flex items-center gap-2">
                      <Switch checked={profile.captions.bold} onCheckedChange={(bold) => captions({ bold })} />
                      Bold
                    </label>
                    <label className="flex items-center gap-2">
                      <Switch checked={profile.captions.uppercase} onCheckedChange={(uppercase) => captions({ uppercase })} />
                      ALL CAPS
                    </label>
                  </span>
                </Field>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Clips in this style have no captions.</p>
            )}
          </Panel>

          <Panel
            title="Hook title"
            hint="Shows the clip's title at the top for the first seconds."
            action={<Switch checked={profile.hook.enabled} onCheckedChange={(enabled) => hook({ enabled })} aria-label="Hook title on" />}
          >
            {profile.hook.enabled ? (
              <>
                <Field label="Shown for">
                  <Range value={profile.hook.seconds} min={1} max={10} step={0.5} unit="s" onChange={(seconds) => hook({ seconds })} />
                </Field>
                <Field label="Size">
                  <Range value={profile.hook.sizePx} min={32} max={120} unit="px" onChange={(sizePx) => hook({ sizePx })} />
                </Field>
                <Field label="Text colour">
                  <ColorInput value={profile.hook.color} onChange={(color) => hook({ color })} />
                </Field>
                <Field label="Box colour">
                  <ColorInput value={profile.hook.boxColor} onChange={(boxColor) => hook({ boxColor })} />
                </Field>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Off.</p>
            )}
          </Panel>

          <Panel title="Editing" hint="The pass an editor does by hand on each clip. Captions follow every cut.">
            <Field label="Pace" hint="Shortens pauses over half a second and drops a lone um or uh.">
              <span className="flex flex-wrap gap-5 text-sm">
                <label className="flex items-center gap-2">
                  <Switch checked={profile.edit.tightenPauses} onCheckedChange={(tightenPauses) => edit({ tightenPauses })} />
                  Tighten pauses
                </label>
                <label className="flex items-center gap-2">
                  <Switch checked={profile.edit.removeFillers} onCheckedChange={(removeFillers) => edit({ removeFillers })} />
                  Remove um / uh
                </label>
              </span>
            </Field>
            <Field label="Zoom cuts" hint="Punches in on every other sentence, so a talking head keeps moving.">
              <span className="flex items-center gap-2 text-sm">
                <Switch checked={profile.edit.zoomCuts} onCheckedChange={(zoomCuts) => edit({ zoomCuts })} aria-label="Zoom cuts on" />
                {profile.edit.zoomCuts ? "On" : "Off"}
              </span>
            </Field>
            {profile.edit.zoomCuts ? (
              <Field label="Zoom">
                <Range value={profile.edit.zoomPct} min={102} max={135} unit="%" onChange={(zoomPct) => edit({ zoomPct })} />
              </Field>
            ) : null}
            <Field label="Sound" hint="Evens out volume at -14 LUFS, the level Reels and Shorts play at.">
              <span className="flex items-center gap-2 text-sm">
                <Switch checked={profile.edit.normalizeAudio} onCheckedChange={(normalizeAudio) => edit({ normalizeAudio })} aria-label="Even loudness" />
                Even loudness
              </span>
            </Field>
          </Panel>

          <Panel title="Cutting" hint="How Clipsy picks and frames moments from a long video.">
            <Field label="Framing">
              <Segmented
                value={profile.layout}
                onChange={(layout) => update((p) => ({ ...p, layout }))}
                options={[
                  { value: "fill", label: "Fill the frame" },
                  { value: "blur", label: "Blurred background" },
                  { value: "smart", label: "Follow the action" },
                ]}
              />
            </Field>
            <Field label="Clip length">
              <span className="flex items-center gap-2 text-sm">
                <Input
                  type="number"
                  min={5}
                  max={170}
                  value={profile.clip.minSec}
                  onChange={(event) => update((p) => ({ ...p, clip: { ...p.clip, minSec: Number(event.target.value) } }))}
                  className="w-20"
                />
                to
                <Input
                  type="number"
                  min={10}
                  max={180}
                  value={profile.clip.maxSec}
                  onChange={(event) => update((p) => ({ ...p, clip: { ...p.clip, maxSec: Number(event.target.value) } }))}
                  className="w-20"
                />
                seconds
              </span>
            </Field>
            <Field label="What to look for" hint="Guides the AI when it picks moments. Analysis fills this in from your samples.">
              <Textarea
                rows={4}
                value={profile.brief}
                maxLength={800}
                placeholder="e.g. Select self-contained podcast, AI, or startup insights with a bold hook in the first 3s and a complete closing payoff. Never cut mid-sentence."
                onChange={(event) => update((p) => ({ ...p, brief: event.target.value }))}
              />
            </Field>
            <Field label="Title style">
              <Input
                value={profile.titleStyle}
                maxLength={200}
                placeholder="e.g. Punchy 4–7 word hook or takeaway, title case, clear value"
                onChange={(event) => update((p) => ({ ...p, titleStyle: event.target.value }))}
              />
            </Field>
          </Panel>
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <div className="flex flex-col items-center gap-3">
            <StylePreview style={style} profile={profile} width={270} />
            <p className="max-w-[270px] text-center text-xs text-muted-foreground">
              A preview. The rendered clip uses your real footage, transcript and title.
            </p>
          </div>
        </aside>
      </div>
    </div>
  )
}
