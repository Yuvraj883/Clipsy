"use client"

import Image from "next/image"
import { useEffect, useRef, useState } from "react"

type Tile = {
  id: string
  image: string
  pos?: string
  tag: string
  duration: string
}

// 87 unique thumbnails: 72 rendered on /login (12 cols × 6 rows), 36 on overview (12 × 3),
// leaving 15+ unseen reserve covers for two-at-a-time swaps with zero duplicates.
const POOL: Tile[] = [
  { id: "yt-17", image: "/yt-17.jpg", pos: "object-top", tag: "ISHAN AI", duration: "0:41" },
  { id: "viral-1", image: "/viral-1.jpg", pos: "object-top", tag: "SHORTS", duration: "0:21" },
  { id: "yt-29", image: "/yt-29.jpg", pos: "object-top", tag: "MRBEAST", duration: "0:39" },
  { id: "yt-23", image: "/yt-23.jpg", pos: "object-center", tag: "CLAUDE CODE", duration: "0:48" },
  { id: "yt-32", image: "/yt-32.jpg", pos: "object-top", tag: "ISHOWSPEED", duration: "0:26" },
  { id: "yt-20", image: "/yt-20.jpg", pos: "object-top", tag: "VARUN AI", duration: "0:31" },
  { id: "viral-7", image: "/viral-7.jpg", pos: "object-center", tag: "GTA VI", duration: "0:47" },
  { id: "yt-35", image: "/yt-35.jpg", pos: "object-top", tag: "KAI CENAT", duration: "0:34" },
  { id: "yt-41", image: "/yt-41.jpg", pos: "object-top", tag: "ELON MUSK", duration: "0:52" },
  { id: "yt-26", image: "/yt-26.jpg", pos: "object-center", tag: "SORA AI", duration: "0:28" },
  { id: "viral-5", image: "/viral-5.jpg", pos: "object-top", tag: "COMEDY", duration: "0:35" },
  { id: "yt-38", image: "/yt-38.jpg", pos: "object-center", tag: "MKBHD", duration: "0:45" },

  { id: "yt-18", image: "/yt-18.jpg", pos: "object-top", tag: "ISHAN SHARMA", duration: "0:42" },
  { id: "yt-44", image: "/yt-44.jpg", pos: "object-center", tag: "SAM ALTMAN", duration: "0:37" },
  { id: "yt-30", image: "/yt-30.jpg", pos: "object-top", tag: "BEAST CLIPS", duration: "0:29" },
  { id: "yt-21", image: "/yt-21.jpg", pos: "object-top", tag: "AI VIDEO", duration: "0:33" },
  { id: "viral-4", image: "/viral-4.jpg", pos: "object-top", tag: "SPEED LIVE", duration: "0:24" },
  { id: "yt-47", image: "/yt-47.jpg", pos: "object-center", tag: "KARPATHY", duration: "0:56" },
  { id: "yt-54", image: "/yt-54.jpg", pos: "object-top", tag: "EDITING", duration: "0:22" },
  { id: "yt-1", image: "/yt-1.jpg", pos: "object-center", tag: "CREATOR AI", duration: "0:43" },
  { id: "yt-36", image: "/yt-36.jpg", pos: "object-top", tag: "TWITCH", duration: "0:38" },
  { id: "yt-24", image: "/yt-24.jpg", pos: "object-center", tag: "CLAUDE AI", duration: "0:49" },
  { id: "viral-11", image: "/viral-11.jpg", pos: "object-top", tag: "VIRAL HOOK", duration: "0:40" },
  { id: "yt-56", image: "/yt-56.jpg", pos: "object-top", tag: "DEV REELS", duration: "0:36" },

  { id: "yt-19", image: "/yt-19.jpg", pos: "object-top", tag: "AI WORKFLOW", duration: "0:46" },
  { id: "yt-33", image: "/yt-33.jpg", pos: "object-top", tag: "IRL STREAM", duration: "0:25" },
  { id: "yt-50", image: "/yt-50.jpg", pos: "object-center", tag: "VICE CITY", duration: "0:58" },
  { id: "yt-27", image: "/yt-27.jpg", pos: "object-center", tag: "OPENAI REEL", duration: "0:30" },
  { id: "viral-2", image: "/viral-2.jpg", pos: "object-top", tag: "CHALLENGE", duration: "0:44" },
  { id: "yt-39", image: "/yt-39.jpg", pos: "object-top", tag: "STUDIO RIG", duration: "0:27" },
  { id: "yt-42", image: "/yt-42.jpg", pos: "object-top", tag: "PODCAST AI", duration: "0:51" },
  { id: "yt-3", image: "/yt-3.jpg", pos: "object-[68%_center]", tag: "AGENTS", duration: "0:48" },
  { id: "yt-55", image: "/yt-55.jpg", pos: "object-top", tag: "CREATOR", duration: "0:32" },
  { id: "yt-22", image: "/yt-22.jpg", pos: "object-top", tag: "REELS TECH", duration: "0:35" },
  { id: "viral-3", image: "/viral-3.jpg", pos: "object-top", tag: "PODCAST", duration: "0:43" },
  { id: "yt-53", image: "/yt-53.jpg", pos: "object-center", tag: "ALI ABDAAL", duration: "0:50" },

  { id: "yt-31", image: "/yt-31.jpg", pos: "object-top", tag: "STUNT CLIP", duration: "0:23" },
  { id: "yt-25", image: "/yt-25.jpg", pos: "object-center", tag: "AI AGENTS", duration: "0:47" },
  { id: "yt-37", image: "/yt-37.jpg", pos: "object-top", tag: "STREAMER", duration: "0:39" },
  { id: "yt-45", image: "/yt-45.jpg", pos: "object-center", tag: "OPENAI", duration: "0:41" },
  { id: "yt-28", image: "/yt-28.jpg", pos: "object-center", tag: "GEN VIDEO", duration: "0:29" },
  { id: "yt-40", image: "/yt-40.jpg", pos: "object-top", tag: "TECH REVIEW", duration: "0:34" },
  { id: "yt-43", image: "/yt-43.jpg", pos: "object-top", tag: "XAI CLIP", duration: "0:31" },
  { id: "yt-52", image: "/yt-52.jpg", pos: "object-center", tag: "GAMING", duration: "0:26" },
  { id: "yt-8", image: "/yt-8.jpg", pos: "object-[32%_center]", tag: "FACELESS AI", duration: "0:38" },
  { id: "yt-34", image: "/yt-34.jpg", pos: "object-top", tag: "LIVE CLIPS", duration: "0:24" },
  { id: "yt-48", image: "/yt-48.jpg", pos: "object-center", tag: "LLM 101", duration: "0:54" },
  { id: "viral-6", image: "/viral-6.jpg", pos: "object-top", tag: "HIGHLIGHT", duration: "0:33" },

  { id: "yt-57", image: "/yt-57.jpg", pos: "object-top", tag: "MCKINNON", duration: "0:37" },
  { id: "yt-59", image: "/yt-59.jpg", pos: "object-top", tag: "COLIN SAMIR", duration: "0:44" },
  { id: "yt-61", image: "/yt-61.jpg", pos: "object-top", tag: "GROWTH", duration: "0:29" },
  { id: "yt-63", image: "/yt-63.jpg", pos: "object-top", tag: "WTF PODCAST", duration: "0:52" },
  { id: "yt-65", image: "/yt-65.jpg", pos: "object-top", tag: "FIGURING OUT", duration: "0:41" },
  { id: "yt-67", image: "/yt-67.jpg", pos: "object-top", tag: "REACTION", duration: "0:33" },
  { id: "yt-69", image: "/yt-69.jpg", pos: "object-top", tag: "TRS CLIPS", duration: "0:49" },
  { id: "yt-71", image: "/yt-71.jpg", pos: "object-center", tag: "VALORANT", duration: "0:22" },
  { id: "yt-73", image: "/yt-73.jpg", pos: "object-center", tag: "F1 CLIPS", duration: "0:27" },
  { id: "yt-75", image: "/yt-75.jpg", pos: "object-top", tag: "DESK SETUP", duration: "0:36" },
  { id: "yt-2", image: "/yt-2.jpg", pos: "object-[22%_center]", tag: "10X EDITING", duration: "0:34" },
  { id: "yt-4", image: "/yt-4.jpg", pos: "object-[76%_center]", tag: "PREMIERE", duration: "0:51" },

  // Reserve pool used for incremental two-box swaps
  { id: "yt-5", image: "/yt-5.jpg", pos: "object-center", tag: "MINI VLOG", duration: "0:29" },
  { id: "yt-6", image: "/yt-6.jpg", pos: "object-[82%_center]", tag: "REEL COVERS", duration: "0:37" },
  { id: "yt-7", image: "/yt-7.jpg", pos: "object-[78%_center]", tag: "CHATGPT", duration: "0:44" },
  { id: "yt-9", image: "/yt-9.jpg", pos: "object-center", tag: "VARUN MAYYA", duration: "0:31" },
  { id: "yt-10", image: "/yt-10.jpg", pos: "object-[42%_center]", tag: "AUTOMATION", duration: "0:46" },
  { id: "yt-11", image: "/yt-11.jpg", pos: "object-center", tag: "STORYBOARD", duration: "0:33" },
  { id: "yt-12", image: "/yt-12.jpg", pos: "object-center", tag: "TIMELINES", duration: "0:55" },
  { id: "yt-13", image: "/yt-13.jpg", pos: "object-[80%_center]", tag: "100M+ VIEWS", duration: "0:27" },
  { id: "yt-14", image: "/yt-14.jpg", pos: "object-[72%_center]", tag: "REEL CUTS", duration: "0:24" },
  { id: "yt-15", image: "/yt-15.jpg", pos: "object-center", tag: "SPEED CLIPS", duration: "0:36" },
  { id: "yt-16", image: "/yt-16.jpg", pos: "object-center", tag: "LOS SANTOS", duration: "0:59" },
  { id: "yt-46", image: "/yt-46.jpg", pos: "object-center", tag: "AGI TALK", duration: "0:53" },
  { id: "yt-49", image: "/yt-49.jpg", pos: "object-center", tag: "NEURAL NET", duration: "0:42" },
  { id: "yt-51", image: "/yt-51.jpg", pos: "object-center", tag: "TRAILER", duration: "0:48" },
  { id: "yt-58", image: "/yt-58.jpg", pos: "object-top", tag: "B-ROLL", duration: "0:30" },
  { id: "yt-60", image: "/yt-60.jpg", pos: "object-top", tag: "CREATOR LAB", duration: "0:45" },
  { id: "yt-62", image: "/yt-62.jpg", pos: "object-top", tag: "AGENCY", duration: "0:38" },
  { id: "yt-64", image: "/yt-64.jpg", pos: "object-top", tag: "FOUNDERS", duration: "0:57" },
  { id: "yt-66", image: "/yt-66.jpg", pos: "object-top", tag: "CLIPS", duration: "0:26" },
  { id: "yt-68", image: "/yt-68.jpg", pos: "object-top", tag: "COMEDY CLIP", duration: "0:32" },
  { id: "yt-70", image: "/yt-70.jpg", pos: "object-top", tag: "STORYTELL", duration: "0:43" },
  { id: "yt-72", image: "/yt-72.jpg", pos: "object-center", tag: "CLUTCH", duration: "0:21" },
  { id: "yt-74", image: "/yt-74.jpg", pos: "object-center", tag: "APEX LAP", duration: "0:25" },
  { id: "yt-76", image: "/yt-76.jpg", pos: "object-top", tag: "CLEAN SETUP", duration: "0:39" },
  { id: "viral-8", image: "/viral-8.jpg", pos: "object-top", tag: "TRENDING", duration: "0:28" },
  { id: "viral-9", image: "/viral-9.jpg", pos: "object-top", tag: "REACTION", duration: "0:19" },
  { id: "viral-10", image: "/viral-10.jpg", pos: "object-top", tag: "CLIP CUT", duration: "0:31" },
]

// Irregular vertical top offsets per column inside `-mt-14` so rows never align like a grid
// while keeping every column above y=0 with zero top or bottom gaps.
const COLUMN_OFFSETS = [
  "mt-0",
  "mt-8",
  "mt-2",
  "mt-11",
  "mt-4",
  "mt-10",
  "mt-1",
  "mt-12",
  "mt-3",
  "mt-7",
  "mt-5",
  "mt-9",
] as const

// Every box uses a strict vertical ratio (height > width) varied organically by slot.
const VERTICAL_RATIOS = [
  "aspect-[9/16]",
  "aspect-[4/5]",
  "aspect-[2/3]",
  "aspect-[3/4]",
  "aspect-[5/8]",
] as const

function ratioForCell(colIndex: number, rowIndex: number): string {
  const index = (colIndex * 3 + rowIndex * 2 + (colIndex % 2)) % VERTICAL_RATIOS.length
  return VERTICAL_RATIOS[index]
}

function pickTwoDistinct(limit: number): [number, number] {
  const first = Math.floor(Math.random() * limit)
  let second = Math.floor(Math.random() * (limit - 1))
  if (second >= first) second += 1
  return [first, second]
}

function ReelCard({
  tile,
  ratioClass,
  fading,
}: {
  tile: Tile
  ratioClass: string
  fading: boolean
}) {
  return (
    <div
      className={`relative ${ratioClass} overflow-hidden border border-white/15 bg-[#121410] shadow-sm transition-all duration-300 ease-out select-none ${
        fading ? "scale-90 opacity-0 blur-[2px]" : "scale-100 opacity-100 blur-0"
      }`}
    >
      <Image
        src={tile.image}
        alt=""
        fill
        sizes="150px"
        unoptimized
        className={`object-cover ${tile.pos ?? "object-center"}`}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/55"
      />
      <div className="relative z-10 flex items-center justify-between gap-1 p-1.5">
        <span className="truncate bg-black/75 px-1 py-0.5 font-mono text-[7.5px] font-bold tracking-[0.05em] text-[#a6f805] uppercase backdrop-blur-xs">
          {tile.tag}
        </span>
        <span className="shrink-0 bg-black/75 px-1 py-0.5 font-mono text-[7.5px] text-white tabular-nums">
          {tile.duration}
        </span>
      </div>
    </div>
  )
}

export function ShortsWall({ variant = "login" }: { variant?: "login" | "overview" }) {
  const isLogin = variant === "login"
  const colCount = 12
  const rowsPerCol = isLogin ? 6 : 3
  const visibleCount = colCount * rowsPerCol

  const [tiles, setTiles] = useState<Tile[]>(() => POOL)
  const [fadingSlots, setFadingSlots] = useState<Set<number>>(() => new Set())
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    if (reduceMotion) return

    const triggerTwoBoxSwap = () => {
      const [slotA, slotB] = pickTwoDistinct(visibleCount)
      setFadingSlots(new Set([slotA, slotB]))

      swapTimerRef.current = setTimeout(() => {
        setTiles((current) => {
          const next = [...current]
          const reserveCount = next.length - visibleCount
          if (reserveCount >= 2) {
            const [offA, offB] = pickTwoDistinct(reserveCount)
            const resA = visibleCount + offA
            const resB = visibleCount + offB
            ;[next[slotA], next[resA]] = [next[resA], next[slotA]]
            ;[next[slotB], next[resB]] = [next[resB], next[slotB]]
          } else {
            ;[next[slotA], next[slotB]] = [next[slotB], next[slotA]]
          }
          return next
        })
        setFadingSlots(new Set())
      }, 300)
    }

    const initialKick = setTimeout(triggerTwoBoxSwap, 1200)
    const interval = setInterval(triggerTwoBoxSwap, 2400)

    return () => {
      clearTimeout(initialKick)
      clearInterval(interval)
      if (swapTimerRef.current) clearTimeout(swapTimerRef.current)
    }
  }, [visibleCount])

  const columns = Array.from({ length: colCount }, (_, colIndex) =>
    Array.from({ length: rowsPerCol }, (_, rowIndex) => {
      const slot = rowIndex * colCount + colIndex
      return {
        slot,
        tile: tiles[slot],
        ratioClass: ratioForCell(colIndex, rowIndex),
      }
    }),
  )

  return (
    <div
      aria-hidden
      className={`pointer-events-none grid grid-cols-4 items-start gap-2 sm:grid-cols-6 lg:grid-cols-12 ${
        isLogin ? "-mx-6 -mt-14 pb-6" : "-mx-4 -mt-10"
      }`}
    >
      {columns.map((column, colIndex) => (
        <div
          key={colIndex}
          className={`flex flex-col gap-2 ${COLUMN_OFFSETS[colIndex % COLUMN_OFFSETS.length]}`}
        >
          {column.map(({ slot, tile, ratioClass }) => (
            <ReelCard
              key={slot}
              tile={tile}
              ratioClass={ratioClass}
              fading={fadingSlots.has(slot)}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
