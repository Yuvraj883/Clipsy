"use client"

import { Popover } from "@base-ui/react/popover"
import { CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react"
import { useMemo, useState } from "react"

/**
 * Date and time picker in the app's own style (sharp, flat, emerald/teal), replacing
 * the browser's native datetime-local popup, which can't be themed.
 * value / onChange use the same "YYYY-MM-DDTHH:mm" local format as datetime-local.
 */

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"]
const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]
const pad = (n: number) => String(n).padStart(2, "0")

export function toLocalValue(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function parse(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return null
  const [, y, mo, d, h, mi] = match.map(Number)
  return new Date(y, mo - 1, d, h, mi)
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** Six weeks starting on the Sunday on or before the 1st. */
function monthGrid(year: number, month: number) {
  const first = new Date(year, month, 1)
  const start = new Date(year, month, 1 - first.getDay())
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
}

const cell =
  "flex h-8 items-center justify-center font-mono text-xs tabular-nums outline-none transition-colors focus-visible:outline-1 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-30"
const idle = "hover:bg-muted"
const chosen = "bg-primary font-semibold text-primary-foreground"
const label = "font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase"

export function DateTimePicker({
  value,
  onChange,
  placeholder = "Pick a date and time",
  allowPast = false,
  className = "",
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  allowPast?: boolean
  className?: string
}) {
  const selected = parse(value)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState(() => {
    const base = selected ?? new Date()
    return { year: base.getFullYear(), month: base.getMonth() }
  })
  // Re-evaluated whenever the popup opens, so "today" stays current.
  const today = useMemo(() => (open ? new Date() : new Date(0)), [open])
  const days = useMemo(() => monthGrid(view.year, view.month), [view])

  const hour24 = selected?.getHours() ?? 12
  const minute = selected?.getMinutes() ?? 0
  const pm = hour24 >= 12
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12

  function commit(next: Date) {
    onChange(toLocalValue(next))
  }

  function pickDay(day: Date) {
    const base = selected ?? new Date(day.getFullYear(), day.getMonth(), day.getDate(), 18, 0)
    commit(new Date(day.getFullYear(), day.getMonth(), day.getDate(), base.getHours(), base.getMinutes()))
    if (day.getMonth() !== view.month) setView({ year: day.getFullYear(), month: day.getMonth() })
  }

  function setTime(next: { hour12?: number; minute?: number; pm?: boolean }) {
    const base = selected ?? new Date(today.getFullYear(), today.getMonth(), today.getDate())
    const h12 = next.hour12 ?? hour12
    const isPm = next.pm ?? pm
    const h24 = (h12 % 12) + (isPm ? 12 : 0)
    commit(new Date(base.getFullYear(), base.getMonth(), base.getDate(), h24, next.minute ?? minute))
  }

  function shiftMonth(delta: number) {
    setView((current) => {
      const d = new Date(current.year, current.month + delta, 1)
      return { year: d.getFullYear(), month: d.getMonth() }
    })
  }

  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const display = selected
    ? selected.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
    : placeholder

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          const base = selected ?? new Date()
          setView({ year: base.getFullYear(), month: base.getMonth() })
        }
      }}
    >
      <Popover.Trigger
        className={`flex h-9 w-full cursor-pointer items-center justify-between gap-2 border border-border bg-background px-2.5 text-left font-mono text-xs outline-none transition-colors hover:border-foreground/50 focus-visible:border-foreground data-[popup-open]:border-foreground ${
          selected ? "text-foreground" : "text-muted-foreground"
        } ${className}`}
      >
        <span className="truncate">{display}</span>
        <CalendarIcon className="size-4 shrink-0 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start" className="isolate z-50">
          <Popover.Popup className="w-[min(36rem,calc(100vw-2rem))] border border-foreground bg-popover text-popover-foreground outline-none">
            <div className="grid sm:grid-cols-[1fr_auto]">
              {/* Calendar */}
              <div className="p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="font-mono text-xs font-semibold tracking-[0.08em] uppercase">
                    {new Date(view.year, view.month, 1).toLocaleString(undefined, { month: "long", year: "numeric" })}
                  </p>
                  <div className="flex">
                    <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className={`${cell} ${idle} w-8 border border-border`}>
                      <ChevronLeft className="size-4" />
                    </button>
                    <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className={`${cell} ${idle} -ml-px w-8 border border-border`}>
                      <ChevronRight className="size-4" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-7">
                  {WEEKDAYS.map((day, i) => (
                    <span key={i} className={`${label} flex h-7 items-center justify-center`}>
                      {day}
                    </span>
                  ))}
                  {days.map((day) => {
                    const isSelected = selected ? sameDay(day, selected) : false
                    const isToday = sameDay(day, today)
                    const outside = day.getMonth() !== view.month
                    const past = !allowPast && day < startOfToday
                    return (
                      <button
                        key={day.toISOString()}
                        type="button"
                        disabled={past}
                        aria-pressed={isSelected}
                        aria-label={day.toDateString()}
                        onClick={() => pickDay(day)}
                        className={`${cell} ${isSelected ? chosen : idle} ${outside && !isSelected ? "text-muted-foreground/60" : ""} ${
                          isToday && !isSelected ? "outline-1 -outline-offset-1 outline-foreground/60" : ""
                        }`}
                      >
                        {day.getDate()}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Time */}
              <div className="border-t border-border p-3 sm:w-52 sm:border-t-0 sm:border-l">
                <p className={`${label} mb-1.5`}>Hour</p>
                <div className="grid grid-cols-4 gap-px border border-border bg-border">
                  {HOURS.map((h) => (
                    <button key={h} type="button" onClick={() => setTime({ hour12: h })} className={`${cell} ${selected && h === hour12 ? chosen : `bg-popover ${idle}`}`}>
                      {pad(h)}
                    </button>
                  ))}
                </div>
                <p className={`${label} mt-3 mb-1.5`}>Minute</p>
                <div className="grid grid-cols-4 gap-px border border-border bg-border">
                  {MINUTES.map((m) => (
                    <button key={m} type="button" onClick={() => setTime({ minute: m })} className={`${cell} ${selected && m === minute ? chosen : `bg-popover ${idle}`}`}>
                      {pad(m)}
                    </button>
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-px border border-border bg-border">
                  {[false, true].map((isPm) => (
                    <button key={String(isPm)} type="button" onClick={() => setTime({ pm: isPm })} className={`${cell} ${selected && pm === isPm ? chosen : `bg-popover ${idle}`}`}>
                      {isPm ? "PM" : "AM"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
              <button
                type="button"
                onClick={() => onChange("")}
                className="font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase hover:text-foreground"
              >
                Clear
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date()
                    const rounded = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), Math.ceil((now.getMinutes() + 1) / 5) * 5)
                    commit(rounded)
                    setView({ year: rounded.getFullYear(), month: rounded.getMonth() })
                  }}
                  className="border border-border px-2.5 py-1.5 font-mono text-[11px] tracking-[0.08em] uppercase hover:border-foreground"
                >
                  Now
                </button>
                <Popover.Close className="cursor-pointer bg-primary px-3 py-1.5 font-mono text-[11px] font-semibold tracking-[0.08em] text-primary-foreground uppercase">
                  Done
                </Popover.Close>
              </div>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
