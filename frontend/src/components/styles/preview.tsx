"use client"

import { useEffect, useState } from "react"

import type { StyleProfile } from "@/lib/styles/profile"

import type { StyleView } from "./types"

const SAMPLE_WORDS = ["THIS", "AI", "WORKFLOW", "SAVED", "ME", "TEN", "HOURS", "THIS", "WEEK"]

/** Loads an uploaded font into the page so the preview can use it. */
function useUploadedFont(assetId: string | null, url: string | undefined) {
  const family = assetId ? `cleepsy-font-${assetId}` : ""
  const [ready, setReady] = useState("")
  useEffect(() => {
    if (!assetId || !url || typeof FontFace === "undefined") return
    let alive = true
    const face = new FontFace(`cleepsy-font-${assetId}`, `url(${url})`)
    face
      .load()
      .then((loaded) => {
        document.fonts.add(loaded)
        if (alive) setReady(assetId)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [assetId, url])
  return ready === assetId ? family : ""
}

function outline(width: number, color: string) {
  if (width <= 0) return "none"
  const shadows: string[] = []
  for (let angle = 0; angle < 360; angle += 30) {
    const rad = (angle * Math.PI) / 180
    shadows.push(`${(Math.cos(rad) * width).toFixed(2)}px ${(Math.sin(rad) * width).toFixed(2)}px 0 ${color}`)
  }
  return shadows.join(",")
}

function captionTop(profile: StyleProfile) {
  if (profile.captions.position === "bottom") return undefined
  if (profile.captions.position === "middle") return "50%"
  return `${((profile.hook.enabled ? 560 : 300) / 1920) * 100}%`
}

/**
 * A 9:16 mock of a finished Short in this style: the first sample plays behind
 * the captions, hook title, frame and logo.
 */
export function StylePreview({
  style,
  profile: override,
  width = 270,
  still = false,
  title = "How top creators cut podcast reels",
}: {
  style: StyleView
  profile?: StyleProfile
  width?: number
  still?: boolean
  title?: string
}) {
  const profile = override ?? style.profile
  const scale = width / 1080
  const height = Math.round(width * (16 / 9))
  const asset = (id: string | null) => (id ? style.assets.find((item) => item.id === id) : undefined)
  const sample = style.assets.find((item) => item.kind === "sample")
  const logo = asset(profile.logoAssetId)
  const overlay = asset(profile.overlayAssetId)
  const font = asset(profile.fontAssetId)
  const loadedFamily = useUploadedFont(font?.id ?? null, font?.url)
  const family = [loadedFamily && `"${loadedFamily}"`, `"${profile.captions.font}"`, "Arial", "sans-serif"].filter(Boolean).join(", ")
  const c = profile.captions
  const words = SAMPLE_WORDS.slice(0, c.wordsPerLine).map((word) => (c.uppercase ? word : word.toLowerCase()))
  const active = Math.min(words.length - 1, 1)
  const videoSrc = sample ? `${sample.url}${still ? "#t=1" : ""}` : ""
  const blur = profile.layout === "blur"

  return (
    <div
      className="relative shrink-0 overflow-hidden border border-border bg-[#1b1d1f]"
      style={{ width, height }}
      aria-label="Preview of a Short in this style"
    >
      {sample ? (
        <>
          {blur ? (
            <video
              key={`bg-${videoSrc}`}
              src={videoSrc}
              muted
              playsInline
              loop
              autoPlay={!still}
              preload="metadata"
              className="absolute inset-0 h-full w-full scale-110 object-cover blur-md"
            />
          ) : null}
          <video
            key={videoSrc}
            src={videoSrc}
            muted
            playsInline
            loop
            autoPlay={!still}
            preload="metadata"
            className={`absolute inset-0 h-full w-full ${blur ? "object-contain" : "object-cover"}`}
          />
        </>
      ) : (
        <div className="absolute inset-0 bg-[linear-gradient(160deg,#3a4a3f_0%,#1f2a33_55%,#121417_100%)]" />
      )}

      {overlay ? (
        // eslint-disable-next-line @next/next/no-img-element -- user upload served by the app
        <img src={overlay.url} alt="" className="absolute inset-0 h-full w-full object-fill" />
      ) : null}

      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element -- user upload served by the app
        <img
          src={logo.url}
          alt=""
          className="absolute"
          style={{
            width: `${profile.logo.widthPct}%`,
            opacity: profile.logo.opacity,
            ...(profile.logo.position.startsWith("top") ? { top: (48 + 72) * scale } : { bottom: (48 + 120) * scale }),
            ...(profile.logo.position.endsWith("left") ? { left: 48 * scale } : { right: 48 * scale }),
          }}
        />
      ) : null}

      {profile.hook.enabled ? (
        <div className="absolute inset-x-0 flex justify-center" style={{ top: 220 * scale, paddingInline: 90 * scale }}>
          <span
            className="text-center leading-tight font-bold"
            style={{
              fontFamily: family,
              fontSize: profile.hook.sizePx * scale,
              color: profile.hook.color,
              background: profile.hook.boxColor,
              padding: `${10 * scale}px ${18 * scale}px`,
            }}
          >
            {title}
          </span>
        </div>
      ) : null}

      {c.enabled ? (
        <div
          className="absolute inset-x-0 flex justify-center text-center"
          style={{
            paddingInline: 72 * scale,
            ...(c.position === "bottom" ? { bottom: 280 * scale } : { top: captionTop(profile) }),
            ...(c.position === "middle" ? { transform: "translateY(-50%)" } : {}),
          }}
        >
          <span
            className="leading-tight"
            style={{
              fontFamily: family,
              fontWeight: c.bold ? 800 : 400,
              fontSize: c.sizePx * scale,
              color: c.color,
              textShadow: c.box ? "none" : outline(c.outlineWidth * scale, c.outlineColor),
              background: c.box ? c.boxColor : "transparent",
              padding: c.box ? `${6 * scale}px ${14 * scale}px` : 0,
            }}
          >
            {words.map((word, index) => (
              <span key={index} style={c.highlightColor && index === active ? { color: c.highlightColor } : undefined}>
                {word}
                {index < words.length - 1 ? " " : ""}
              </span>
            ))}
          </span>
        </div>
      ) : null}

      {!sample && !still ? (
        <p className="absolute inset-x-0 top-1/2 -translate-y-1/2 px-4 text-center text-[11px] text-white/50">
          Add a sample Short to preview over real footage
        </p>
      ) : null}
    </div>
  )
}
