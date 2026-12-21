"use client"

import Image from "next/image"
import Link from "next/link"
import { useEffect, useState } from "react"

import { apiUrl } from "@/lib/api-client"
import { ThemeToggle } from "@/components/shell"
import { ShortsWall } from "@/components/shorts-wall"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

const ERRORS: Record<string, string> = {
  "google-not-configured": "Google sign-in isn't set up on this server yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
  "google-cancelled": "Sign-in was cancelled.",
  "state-mismatch": "That sign-in link expired. Try again.",
  "no-code": "Google didn't finish the sign-in. Try again.",
  "google-failed": "Google sign-in failed. Try again.",
}

function readQuery() {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get("next") || "/"
  const next = !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\") ? "/" : raw
  return { next, error: ERRORS[params.get("error") || ""] || "" }
}

const label = "text-[13px] font-medium text-muted-foreground"

export function LoginPage() {
  const [next, setNext] = useState("/")
  const [error, setError] = useState("")
  const [sessionReady, setSessionReady] = useState(false)
  const [devLogin, setDevLogin] = useState(false)
  const [email, setEmail] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const query = readQuery()
    const kick = setTimeout(() => {
      setNext(query.next)
      setError(query.error)
      // Show an error once; a reload or a fixed server shouldn't keep showing it.
      const url = new URL(window.location.href)
      if (url.searchParams.has("error")) {
        url.searchParams.delete("error")
        window.history.replaceState(null, "", url.pathname + url.search)
      }
    }, 0)
    fetch(apiUrl("/api/auth/session"), { credentials: "include" })
      .then((response) => response.json())
      .then((body: { authenticated?: boolean; devLogin?: boolean }) => {
        if (body.authenticated) window.location.replace(query.next)
        setDevLogin(Boolean(body.devLogin))
      })
      .catch(() => undefined)
      .finally(() => setSessionReady(true))
    return () => clearTimeout(kick)
  }, [])

  async function devSubmit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const response = await fetch(apiUrl("/api/auth/dev-login"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      })
      if (response.ok) {
        window.location.assign(next)
        return
      }
      const body = (await response.json().catch(() => ({}))) as { error?: string }
      setError(body.error || "Sign-in failed.")
    } catch {
      setError("Could not reach Cleepsy.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col justify-between overflow-hidden bg-[#0b0d09]">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <ShortsWall variant="login" />
      </div>
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-black/38" />
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/65" />

      <header className="relative z-10 bg-gradient-to-b from-black/55 via-black/20 to-transparent pb-4">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4 md:px-8">
          <Link href="/welcome" className="group flex items-center gap-2.5 text-white outline-none">
            <Image
              src="/logo.png"
              alt=""
              width={28}
              height={28}
              unoptimized
              priority
              className="size-7 transition-transform duration-200 group-hover:scale-105 group-hover:-rotate-3"
            />
            <span className="font-display text-[17px] font-semibold tracking-tight">Cleepsy</span>
          </Link>
          <div className="flex items-center gap-4">
            <nav className="hidden items-center gap-5 font-mono text-xs tracking-[0.06em] text-white/85 uppercase sm:flex">
              <Link href="/welcome" className="transition-colors hover:text-white">Features</Link>
              <Link href="/pricing" className="transition-colors hover:text-white">Pricing</Link>
              <Link href="/terms" className="transition-colors hover:text-white">Terms</Link>
              <Link href="/privacy" className="transition-colors hover:text-white">Privacy</Link>
            </nav>
            <ThemeToggle variant="overlay" />
          </div>
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-8">
        <section className="animate-rise w-full max-w-[390px] border border-border bg-card shadow-[0_24px_64px_-12px_rgba(0,0,0,0.65)]">
          <header className="border-b border-border px-6 py-5">
            <p className="flex items-center gap-2">
              <Image src="/logo.png" alt="" width={26} height={26} unoptimized priority className="size-[26px]" />
              <span className="font-display text-[16px] font-semibold tracking-tight">Cleepsy</span>
            </p>
            <h1 className="mt-3 font-display text-2xl leading-tight font-bold tracking-tight">
              Log in or sign up in seconds
            </h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Your first reel is free. Turn long videos into Shorts automatically.
            </p>
          </header>
          <div className="flex flex-col gap-3.5 px-6 py-5">
            {error ? (
              <p role="alert" className="border border-destructive bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive">
                {error}
              </p>
            ) : null}
            {!sessionReady ? (
              <div className="h-10 w-full animate-pulse border border-border bg-muted/40" />
            ) : (
              <>
                <a
                  href={apiUrl(`/api/auth/google?next=${encodeURIComponent(next)}`)}
                  className={buttonVariants({ className: "w-full font-mono tracking-[0.08em] uppercase" })}
                >
                  <GoogleMark />
                  Continue with Google
                </a>
                {devLogin ? (
                  <form onSubmit={devSubmit} className="flex flex-col gap-2.5 border border-dashed border-border p-3.5">
                    <Label htmlFor="dev-email" className={label}>
                      Dev sign-in (local only)
                    </Label>
                    <Input
                      id="dev-email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      required
                    />
                    <Button type="submit" variant="outline" disabled={busy || !email} className="font-mono tracking-[0.08em] uppercase">
                      {busy ? "Signing in…" : "Sign in with email"}
                    </Button>
                  </form>
                ) : null}
              </>
            )}
            <p className="pt-1 text-xs leading-relaxed text-muted-foreground">
              By continuing, you agree to Cleepsy&apos;s{" "}
              <Link href="/terms" className="underline underline-offset-2 hover:text-foreground">
                Terms
              </Link>
              ,{" "}
              <Link href="/privacy" className="underline underline-offset-2 hover:text-foreground">
                Privacy Policy
              </Link>
              ,{" "}
              <Link href="/cookies" className="underline underline-offset-2 hover:text-foreground">
                Cookies
              </Link>
              , and{" "}
              <Link href="/dmca" className="underline underline-offset-2 hover:text-foreground">
                DMCA
              </Link>
              .
            </p>
          </div>
        </section>
      </main>

      <footer className="relative z-10 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 font-mono text-[11px] text-white/75 md:px-8">
        <span>Cleepsy · Creator Studio</span>
        <nav className="flex flex-wrap gap-x-4 gap-y-1">
          <Link href="/pricing" className="hover:text-white">Pricing</Link>
          <Link href="/terms" className="hover:text-white">Terms</Link>
          <Link href="/privacy" className="hover:text-white">Privacy</Link>
          <Link href="/cookies" className="hover:text-white">Cookies</Link>
          <Link href="/dmca" className="hover:text-white">DMCA</Link>
          <Link href="/data-deletion" className="hover:text-white">Data Deletion</Link>
        </nav>
      </footer>
    </div>
  )
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7Z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
    </svg>
  )
}
