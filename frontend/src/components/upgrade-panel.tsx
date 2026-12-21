"use client"

import { KeyRound, Sparkles } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { api } from "@/components/format"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PRICING } from "@/lib/site"

export function UpgradePanel({
  title = "Free limit reached",
  description,
  billingEnabled = true,
  paymentProvider = null,
  proAmountInr = PRICING.proMonthlyInr,
  onUnlocked,
}: {
  title?: string
  description?: string
  billingEnabled?: boolean
  paymentProvider?: "payu" | "stripe" | null
  proAmountInr?: number
  onUnlocked?: () => void | Promise<void>
}) {
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState<"" | "checkout" | "hack">("")
  const priceLabel =
    paymentProvider === "payu"
      ? `₹${proAmountInr.toLocaleString("en-IN")}/mo`
      : `$${PRICING.proMonthlyUsd}/mo`
  const resolvedDescription =
    description ??
    `You've used your ${PRICING.freeVideos} free video. Upgrade to Pro for ${priceLabel}, or apply a hack code for unlimited access.`

  async function goCheckout() {
    setBusy("checkout")
    try {
      const body = await api<{ url: string }>("/api/billing/checkout", { method: "POST" })
      window.location.assign(body.url)
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Payment checkout is unavailable right now.")
      setBusy("")
    }
  }

  async function applyHackCode(event: React.FormEvent) {
    event.preventDefault()
    if (!code.trim()) return
    setBusy("hack")
    try {
      await api<{ ok: boolean; plan: string }>("/api/billing/hack-code", {
        method: "POST",
        body: JSON.stringify({ code: code.trim() }),
      })
      setCode("")
      toast.success("Unlimited access unlocked!")
      await onUnlocked?.()
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "Invalid hack code.")
    } finally {
      setBusy("")
    }
  }

  return (
    <div className="space-y-4 border border-border bg-card p-5">
      <div>
        <p className="font-mono text-[10.5px] font-semibold tracking-[0.1em] text-primary uppercase">Plan upgrade</p>
        <h3 className="mt-1 font-display text-lg font-bold tracking-tight">{title}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{resolvedDescription}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          onClick={() => void goCheckout()}
          disabled={busy !== ""}
          className="font-mono tracking-[0.06em] uppercase"
        >
          <Sparkles className="size-4" />
          {busy === "checkout"
            ? paymentProvider === "payu"
              ? "Opening PayU…"
              : "Opening Stripe…"
            : `Upgrade to Pro · ${priceLabel}`}
        </Button>
        {!billingEnabled ? (
          <span className="text-xs text-muted-foreground">Payment gateway isn&apos;t configured yet — use a hack code below.</span>
        ) : null}
      </div>

      <form onSubmit={(event) => void applyHackCode(event)} className="border-t border-border pt-4">
        <label htmlFor="hack-code-input" className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <KeyRound className="size-3.5" />
          Or apply a hack code for unlimited access
        </label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <Input
            id="hack-code-input"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="Enter hack code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            disabled={busy !== ""}
            className="font-mono tracking-[0.12em] uppercase sm:max-w-xs"
          />
          <Button type="submit" variant="outline" disabled={busy !== "" || !code.trim()} className="font-mono tracking-[0.06em] uppercase">
            {busy === "hack" ? "Applying…" : "Apply hack code"}
          </Button>
        </div>
      </form>
    </div>
  )
}
