"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { ChevronRight, Plus } from "lucide-react"
import { toast } from "sonner"

import { api } from "@/components/format"
import { StylePreview } from "@/components/styles/preview"
import type { StyleView } from "@/components/styles/types"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/page"
import { CREATOR_STYLE_PRESETS } from "@/lib/styles/presets"

export const STYLE_STATUS: Record<StyleView["status"], string> = {
  draft: "Not analyzed yet",
  analyzing: "Analyzing…",
  ready: "Ready",
  failed: "Analysis failed",
}

export function StylesPage() {
  const router = useRouter()
  const [styles, setStyles] = useState<StyleView[] | null>(null)
  const [error, setError] = useState("")
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    api<{ styles: StyleView[] }>("/api/styles")
      .then((body) => setStyles(body.styles))
      .catch((reason: Error) => setError(reason.message))
  }, [])

  async function create(presetId = "podcast-pop", presetName = "") {
    setCreating(true)
    try {
      const body = await api<{ style: StyleView }>("/api/styles", {
        method: "POST",
        body: JSON.stringify({ name: presetName, presetId }),
      })
      router.push(`/styles/edit?id=${body.style.id}`)
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Couldn't create a style")
      setCreating(false)
    }
  }

  const presetView = (id: string, profile: StyleView["profile"]): StyleView => ({
    id,
    name: "",
    isDefault: false,
    status: "ready",
    error: "",
    notes: "",
    analyzedAt: null,
    createdAt: "",
    updatedAt: "",
    profile,
    assets: [],
  })

  return (
    <div className="animate-rise space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div>
          <p className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">Studio</p>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight md:text-4xl">Styles</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            How your clips are cut and captioned. New videos use your default unless you pick another on{" "}
            <Link className="underline underline-offset-2 hover:text-foreground" href="/create">
              Create
            </Link>
            .
          </p>
        </div>
        <Button onClick={() => void create()} disabled={creating}>
          <Plus />
          New style
        </Button>
      </header>

      {error ? <p className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p> : null}

      <section aria-labelledby="your-styles">
        <h2 id="your-styles" className="text-sm font-semibold">
          Your styles {styles ? <span className="font-normal text-muted-foreground">{styles.length}</span> : null}
        </h2>
        <div className="mt-3 border border-border bg-card">
          {!styles && !error ? (
            <div aria-busy="true" aria-label="Loading styles">
              {Array.from({ length: 2 }, (_, index) => (
                <div key={index} className="flex items-center gap-4 border-b border-border p-3 last:border-b-0">
                  <Skeleton className="aspect-[9/16] w-[54px] shrink-0" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-48" />
                    <Skeleton className="h-3 w-72" />
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {styles && styles.length === 0 ? (
            <div className="p-5 text-sm text-muted-foreground">
              No styles yet. Start from a template below, or{" "}
              <button type="button" onClick={() => void create()} disabled={creating} className="cursor-pointer text-foreground underline underline-offset-2">
                make a blank one
              </button>{" "}
              and teach it from Shorts you&apos;ve already made.
            </div>
          ) : null}
          {styles?.map((style) => {
            const samples = style.assets.filter((asset) => asset.kind === "sample").length
            return (
              <Link
                key={style.id}
                href={`/styles/edit?id=${style.id}`}
                className="group flex items-center gap-4 border-b border-border p-3 transition-colors last:border-b-0 hover:bg-muted/50"
              >
                <StylePreview style={style} width={54} still title={style.name} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-[14px] font-medium">
                    <span className="truncate">{style.name.replace(/\s*\(Default\)$/, "")}</span>
                    {style.isDefault ? (
                      <span className="shrink-0 font-mono text-[10px] tracking-[0.08em] text-muted-foreground uppercase">· Default</span>
                    ) : null}
                  </p>
                  <p className="mt-1 truncate text-[12.5px] text-muted-foreground">{specLine(style.profile)}</p>
                </div>
                <div className="hidden shrink-0 text-right text-[12px] text-muted-foreground sm:block">
                  <p className={style.status === "failed" ? "text-destructive" : ""}>{STYLE_STATUS[style.status]}</p>
                  <p className="mt-0.5">
                    {samples} sample{samples === 1 ? "" : "s"}
                  </p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </Link>
            )
          })}
        </div>
      </section>

      <section aria-labelledby="templates">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="templates" className="text-sm font-semibold">
            Start from a template
          </h2>
          <p className="text-[12px] text-muted-foreground">Makes a copy you can change.</p>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4">
          {CREATOR_STYLE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={creating}
              onClick={() => void create(preset.id, preset.name)}
              className="group cursor-pointer text-left outline-none disabled:cursor-wait disabled:opacity-60"
            >
              <div className="relative w-full border border-transparent transition-colors group-hover:border-foreground group-focus-visible:border-foreground">
                <ScaledPreview style={presetView(preset.id, preset.profile)} title={TEMPLATE_TITLES[preset.id] ?? preset.name} />
                <span className="absolute inset-x-0 bottom-0 flex h-9 translate-y-full items-center justify-center bg-foreground font-mono text-[10.5px] font-semibold tracking-[0.08em] text-background uppercase opacity-0 transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
                  Use template
                </span>
              </div>
              <p className="mt-2.5 text-[14px] font-medium">{preset.name}</p>
              <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{specLine(preset.profile)}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}

/** Hook titles that fit each template's typical use, shown in its preview. */
const TEMPLATE_TITLES: Record<string, string> = {
  "podcast-pop": "Why most startups die in year two",
  "punch-caps": "Stop doing this with your money",
  "clean-editorial": "The 3 rules I use to plan a week",
  "high-energy": "He did not see that coming",
}

const POSITION: Record<StyleView["profile"]["captions"]["position"], string> = { top: "top", middle: "centre", bottom: "lower third" }
const LAYOUT: Record<StyleView["profile"]["layout"], string> = { fill: "full frame", blur: "blurred fill", smart: "speaker crop" }

/** "Montserrat · 3 words · lower third · 25–55s" from the settings themselves. */
function specLine(profile: StyleView["profile"]) {
  const c = profile.captions
  const parts = [
    c.enabled ? `${c.font}, ${c.wordsPerLine} word${c.wordsPerLine === 1 ? "" : "s"}, ${POSITION[c.position]}` : "No captions",
    LAYOUT[profile.layout],
    `${profile.clip.minSec}–${profile.clip.maxSec}s`,
  ]
  return parts.join(" · ")
}

/** The 9:16 preview sized to its grid column. */
function ScaledPreview({ style, title }: { style: StyleView; title: string }) {
  const [width, setWidth] = useState(0)
  return (
    <div
      ref={(node) => {
        if (!node) return
        const measure = () => setWidth(Math.floor(node.getBoundingClientRect().width))
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(node)
        return () => observer.disconnect()
      }}
      className="aspect-[9/16] w-full"
    >
      {width > 0 ? <StylePreview style={style} width={width} still title={title} /> : null}
    </div>
  )
}
