"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"

import { api } from "@/components/format"
import { UpgradePanel } from "@/components/upgrade-panel"
import { Button } from "@/components/ui/button"
import { PageSkeleton } from "@/components/ui/page"
import { PRICING } from "@/lib/site"

type Billing = {
  plan: "free" | "pro" | "unlimited"
  billingEnabled: boolean
  paymentProvider?: "payu" | "stripe" | null
  proAmountInr?: number
  subscription: { status: string; periodStart: string | null; periodEnd: string | null }
  videos?: { used: number; limit: number | null; remaining: number | null }
  sourceMinutes: { used: number; limit: number | null; remaining: number | null }
  reels: { used: number; limit: number | null; remaining: number | null }
  canManage: boolean
  cancelAtPeriodEnd: boolean
}

const label = "text-[13px] font-medium text-muted-foreground"
const panel = "border border-border bg-card"

function day(value: string | null) {
  return value ? new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : ""
}

export function BillingPage() {
  const [data, setData] = useState<Billing | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState<"" | "checkout" | "portal">("")
  const [notice, setNotice] = useState("")

  const load = useCallback(async () => {
    try {
      const body = await api<Billing>("/api/billing")
      setData(body)
      setError("")
      return body
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load billing")
      return null
    }
  }, [])

  useEffect(() => {
    const checkout = new URLSearchParams(window.location.search).get("checkout")
    let polls = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    // Stripe confirms through a webhook, which can land a few seconds after the redirect.
    const poll = async () => {
      const body = await load()
      polls += 1
      if (checkout === "success" && body?.plan !== "pro" && polls < 10) timer = setTimeout(poll, 2000)
      else if (checkout === "success") setNotice(body?.plan === "pro" ? "You're on Pro. Thanks!" : "Payment received. Pro turns on as soon as Stripe confirms it; refresh in a minute.")
    }
    timer = setTimeout(() => {
      if (checkout === "success") setNotice("Confirming your payment…")
      if (checkout === "cancelled") setNotice("Checkout was cancelled. You weren't charged.")
      if (checkout === "pending") setNotice("Payment is still pending confirmation. Refresh in a moment once PayU confirms it.")
      void poll()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  async function go(kind: "checkout" | "portal") {
    setBusy(kind)
    try {
      const body = await api<{ url: string }>(`/api/billing/${kind}`, { method: "POST" })
      window.location.assign(body.url)
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Billing is unavailable")
      setBusy("")
    }
  }

  if (error && !data) return <p className="border border-destructive bg-destructive/10 px-4 py-3 font-mono text-xs text-destructive">{error}</p>
  if (!data) return <PageSkeleton cards={2} />

  const planName = data.plan === "pro" ? "Pro" : data.plan === "free" ? "Free" : "Unlimited"

  return (
    <div className="animate-rise space-y-5">
      <header className="border-b border-border pb-4">
        <p className={label}>Billing</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight md:text-4xl">Plan and usage</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Minutes count the length of each source video you process, however many reels come out of it.
        </p>
      </header>

      {notice ? <p className="border border-border bg-muted/50 px-4 py-3 font-mono text-xs">{notice}</p> : null}

      <section className={panel}>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div>
            <p className={label}>Current plan</p>
            <p className="mt-1 font-display text-2xl font-bold">{planName}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {data.plan === "pro"
                ? data.cancelAtPeriodEnd
                  ? `Cancelled. Pro stays on until ${day(data.subscription.periodEnd)}.`
                  : data.paymentProvider === "payu"
                    ? `₹${(data.proAmountInr ?? PRICING.proMonthlyInr).toLocaleString("en-IN")}/month via PayU. Active until ${day(data.subscription.periodEnd)}.`
                    : `$${PRICING.proMonthlyUsd}/month. Renews ${day(data.subscription.periodEnd)}.`
                : data.plan === "free"
                  ? `${PRICING.freeVideos} free video, ${PRICING.freeReels} reel, and up to ${PRICING.freeSourceMinutes} minutes of source video.`
                  : data.subscription.status === "unlimited"
                    ? "Unlimited access unlocked."
                    : data.billingEnabled
                      ? "Admin account: no limits."
                      : "Billing is off on this server, so there are no limits."}
            </p>
            {data.subscription.status === "past_due" ? (
              <p className="mt-2 border border-destructive bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive">
                Your last payment failed. Update your card to keep Pro.
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {data.plan === "free" && data.billingEnabled ? (
              <Button onClick={() => go("checkout")} disabled={busy !== ""} className="font-mono tracking-[0.08em] uppercase">
                {busy === "checkout"
                  ? data.paymentProvider === "payu"
                    ? "Opening PayU…"
                    : "Opening Stripe…"
                  : data.paymentProvider === "payu"
                    ? `Go Pro · ₹${(data.proAmountInr ?? PRICING.proMonthlyInr).toLocaleString("en-IN")}/mo`
                    : `Go Pro · $${PRICING.proMonthlyUsd}/mo`}
              </Button>
            ) : null}
            {data.canManage && data.billingEnabled ? (
              <Button variant="outline" onClick={() => go("portal")} disabled={busy !== ""} className="font-mono tracking-[0.08em] uppercase">
                {busy === "portal" ? "Opening Stripe…" : "Manage billing"}
              </Button>
            ) : null}
          </div>
        </div>
        <div className="grid gap-px bg-border sm:grid-cols-3">
          {data.videos ? (
            <Meter
              title="Videos"
              used={data.videos.used}
              limit={data.videos.limit}
              unit="videos"
              hint={data.plan === "free" ? "Lifetime free allowance." : "Unlimited."}
            />
          ) : null}
          <Meter
            title={data.plan === "pro" ? "Source minutes this period" : "Source minutes"}
            used={data.sourceMinutes.used}
            limit={data.sourceMinutes.limit}
            unit="min"
            hint={data.plan === "pro" ? `Resets ${day(data.subscription.periodEnd)}. Unused minutes don't roll over.` : data.plan === "free" ? "Lifetime allowance." : ""}
          />
          <Meter
            title="Reels"
            used={data.reels.used}
            limit={data.reels.limit}
            unit="reels"
            hint={data.plan === "free" ? "Pro makes as many reels as your minutes allow." : "Unlimited."}
          />
        </div>
      </section>

      {data.plan === "free" ? (
        <UpgradePanel
          title="Upgrade to Pro or apply a hack code"
          description={`Free accounts include ${PRICING.freeVideos} video (${PRICING.freeReels} reel, up to ${PRICING.freeSourceMinutes} minutes). Upgrade to Pro for ${
            data.paymentProvider === "payu"
              ? `₹${(data.proAmountInr ?? PRICING.proMonthlyInr).toLocaleString("en-IN")}/month`
              : `$${PRICING.proMonthlyUsd}/month`
          } or enter a hack code for unlimited access.`}
          billingEnabled={data.billingEnabled}
          paymentProvider={data.paymentProvider ?? null}
          proAmountInr={data.proAmountInr ?? PRICING.proMonthlyInr}
          onUnlocked={async () => {
            await load()
          }}
        />
      ) : null}

      <p className="text-xs text-muted-foreground">
        Payments are handled by {data.paymentProvider === "payu" ? "PayU" : "Stripe"}; Cleepsy never sees your card. See the{" "}
        <a className="underline underline-offset-2" href="/terms">Terms</a> for cancellation and refunds.
      </p>
    </div>
  )
}

function Meter({ title, used, limit, unit, hint }: { title: string; used: number; limit: number | null; unit: string; hint: string }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0
  const full = limit !== null && used >= limit
  return (
    <div className="bg-card px-5 py-4">
      <p className={label}>{title}</p>
      <p className={`mt-1 font-display text-xl font-bold tabular-nums ${full ? "text-destructive" : ""}`}>
        {Math.round(used)}
        <span className="text-sm font-normal text-muted-foreground">{limit === null ? ` ${unit} used` : ` / ${limit} ${unit}`}</span>
      </p>
      {limit !== null ? (
        <div className="mt-2 h-2 bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.round(used)}>
          <div className={`h-full ${full ? "bg-destructive" : "bg-primary"}`} style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      {hint ? <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}
