"use client"

import Image from "next/image"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useTheme } from "next-themes"
import { useEffect, useState, useSyncExternalStore } from "react"
import { MARKETING_PATHS } from "@/lib/site"
import { apiUrl } from "@/lib/api-client"
import { SiteFrame } from "@/components/site-frame"
import { ShortsWall } from "@/components/shorts-wall"
import { UsageMenu } from "@/components/usage-menu"
import { Skeleton } from "@/components/ui/page"
import { CreditCard, House, Library, LogOut, Moon, Palette, Plus, Send, Settings, Sun } from "lucide-react"

type NavLink = { href: string; label: string; icon: typeof House }

const groups: { label?: string; links: NavLink[] }[] = [
  {
    label: "Studio",
    links: [
      { href: "/", label: "Overview", icon: House },
      { href: "/library", label: "Library", icon: Library },
      { href: "/styles", label: "Styles", icon: Palette },
      { href: "/publishing", label: "Publishing", icon: Send },
    ],
  },
  {
    label: "Account",
    links: [
      { href: "/billing", label: "Billing", icon: CreditCard },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
]

const mobileLinks: NavLink[] = [
  { href: "/", label: "Overview", icon: House },
  { href: "/library", label: "Library", icon: Library },
  { href: "/create", label: "New", icon: Plus },
  { href: "/styles", label: "Styles", icon: Palette },
  { href: "/publishing", label: "Publish", icon: Send },
]

const emptySubscribe = () => () => {}

function useMounted() {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  )
}

export function ThemeToggle({ variant = "sidebar" }: { variant?: "sidebar" | "overlay" }) {
  const { resolvedTheme, setTheme } = useTheme()
  const mounted = useMounted()
  const isDark = mounted ? resolvedTheme === "dark" : true
  const next = isDark ? "light" : "dark"
  const style =
    variant === "overlay"
      ? "border-white/25 bg-black/45 text-white/85 hover:border-white/60 hover:bg-black/75 hover:text-white focus-visible:ring-white/60"
      : "border-border/80 bg-muted/40 text-muted-foreground hover:border-foreground/40 hover:bg-background hover:text-foreground focus-visible:ring-ring"
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={mounted ? `Switch to ${next} mode` : "Toggle theme"}
      title={mounted ? `Switch to ${next} mode` : "Toggle theme"}
      className={`group flex size-8 shrink-0 cursor-pointer items-center justify-center border outline-none transition-all duration-150 focus-visible:ring-1 ${style}`}
    >
      {isDark ? <Sun className="size-4 transition-transform duration-200 group-hover:rotate-45" /> : <Moon className="size-4 transition-transform duration-200 group-hover:-rotate-12" />}
    </button>
  )
}

type ShellUser = { email: string; name: string; image: string; role: string }

function initials(user: ShellUser) {
  const source = user.name.trim() || user.email
  const parts = source.split(/[\s@._-]+/).filter(Boolean)
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?"
}

/** The Google profile photo, or initials when there is none or it fails to load. */
function Avatar({ user, size = 32 }: { user: ShellUser; size?: number }) {
  const [broken, setBroken] = useState(false)
  const style = { width: size, height: size }
  if (user.image && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- external Google avatar, tiny and already sized
      <img
        src={user.image}
        alt=""
        width={size}
        height={size}
        style={style}
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="shrink-0 border border-border object-cover"
      />
    )
  }
  return (
    <span style={style} className="flex shrink-0 items-center justify-center border border-border bg-muted text-[11px] font-semibold text-foreground">
      {initials(user)}
    </span>
  )
}

function useSessionUser(pathname: string) {
  const [state, setState] = useState<{ user: ShellUser | null; loaded: boolean }>({ user: null, loaded: false })
  useEffect(() => {
    if (pathname === "/welcome" || pathname === "/login" || MARKETING_PATHS.has(pathname)) return
    let alive = true
    fetch(apiUrl("/api/auth/session"), { credentials: "include" })
      .then((response) => (response.ok ? response.json() : { user: null, authenticated: false }))
      .then((body: { user?: ShellUser | null; authenticated?: boolean }) => {
        if (!alive) return
        setState({ user: body.authenticated && body.user ? body.user : null, loaded: true })
      })
      .catch(() => {
        if (alive) setState({ user: null, loaded: true })
      })
    return () => {
      alive = false
    }
  }, [pathname])
  return state
}

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const { user, loaded } = useSessionUser(pathname)
  async function logout() {
    await fetch(apiUrl("/api/auth/logout"), { method: "POST", credentials: "include" }).catch(() => {})
    router.push("/login")
    router.refresh()
  }
  if (pathname === "/welcome" || pathname === "/login") {
    return <>{children}</>
  }
  if (MARKETING_PATHS.has(pathname)) {
    return <SiteFrame>{children}</SiteFrame>
  }
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href))
  const creating = isActive("/create")
  return (
    <div className="min-h-dvh bg-background md:grid md:grid-cols-[236px_1fr]">
      <aside className="hidden border-r border-sidebar-border bg-sidebar md:sticky md:top-0 md:z-30 md:flex md:h-dvh md:flex-col md:overflow-y-auto">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-sidebar-border px-4">
          <Link href="/" className="group flex items-center gap-2.5 outline-none">
            <Image src="/logo.png" alt="" width={28} height={28} unoptimized priority className="size-7 transition-transform duration-200 group-hover:scale-105 group-hover:-rotate-3" />
            <span className="font-display text-[17px] font-semibold tracking-[-0.03em]">Clipsy</span>
          </Link>
          <ThemeToggle />
        </div>
        <div className="px-3 pt-4 pb-3">
          <Link
            href="/create"
            aria-current={creating ? "page" : undefined}
            className={`group flex h-9.5 items-center justify-center gap-2 border font-mono text-[11px] font-semibold tracking-[0.06em] uppercase outline-none transition-all duration-150 focus-visible:ring-1 focus-visible:ring-ring ${
              creating
                ? "border-foreground bg-foreground text-background"
                : "border-foreground/15 bg-primary bg-logo-gradient text-primary-foreground hover:-translate-y-px hover:border-foreground/40 hover:shadow-[0_6px_18px_-3px_rgba(20,184,166,0.45)] active:translate-y-0 active:shadow-none"
            }`}
          >
            <Plus className="size-3.5 transition-transform duration-200 group-hover:rotate-90" />
            New video
          </Link>
        </div>
        <nav className="flex flex-col gap-5 px-3 pt-2">
          {groups.map((group, index) => (
            <div key={index} className="flex flex-col gap-0.5">
              {group.label ? (
                <p className="px-2.5 pb-1.5 font-mono text-[10px] font-medium tracking-[0.12em] text-muted-foreground/75 uppercase">{group.label}</p>
              ) : null}
              {group.links.map((link) => {
                const active = isActive(link.href)
                const Icon = link.icon
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    aria-current={active ? "page" : undefined}
                    className={`group relative flex h-9 items-center gap-3 px-2.5 text-[13.5px] outline-none transition-all duration-150 focus-visible:ring-1 focus-visible:ring-ring/60 ${
                      active
                        ? "bg-sidebar-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`absolute inset-y-1.5 left-0 w-[3px] bg-primary transition-all duration-200 ${
                        active ? "scale-y-100 opacity-100" : "scale-y-0 opacity-0"
                      }`}
                    />
                    <Icon className="size-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={active ? 2.1 : 1.75} />
                    {link.label}
                  </Link>
                )
              })}
            </div>
          ))}
        </nav>
        <div className="mt-auto border-t border-sidebar-border p-3">
          {user ? (
            <div className="flex items-center gap-2.5">
              <Avatar user={user} size={32} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-[13px] leading-tight font-medium" title={user.name || user.email}>
                  <span className="truncate">{user.name || user.email.split("@")[0]}</span>
                  {user.role === "admin" ? (
                    <span className="shrink-0 border border-border px-1 font-mono text-[9.5px] font-normal text-muted-foreground uppercase">Admin</span>
                  ) : null}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={user.email}>
                  {user.email}
                </p>
              </div>
              <UsageMenu />
              <button
                type="button"
                onClick={logout}
                aria-label="Log out"
                title="Log out"
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center border border-border/70 bg-background text-muted-foreground outline-none transition-colors hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive focus-visible:ring-1 focus-visible:ring-ring"
              >
                <LogOut className="size-3.5" />
              </button>
            </div>
          ) : loaded ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold tracking-[0.1em] text-brand-ink uppercase">Guest preview</span>
                <Link href="/welcome" className="font-mono text-[10px] text-muted-foreground hover:text-foreground">
                  About
                </Link>
              </div>
              <p className="text-[11.5px] leading-snug text-muted-foreground">
                Explore freely. Sign in to clip, run AI, or publish.
              </p>
              <Link
                href={pathname && pathname !== "/" ? `/login?next=${encodeURIComponent(pathname)}` : "/login"}
                className="flex h-8.5 items-center justify-center border border-foreground/15 bg-primary bg-logo-gradient font-mono text-[11px] font-semibold tracking-[0.06em] text-primary-foreground uppercase transition-all hover:opacity-95"
              >
                Sign in
              </Link>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              <Skeleton className="size-8 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-2.5 w-32" />
              </div>
            </div>
          )}
          <nav aria-label="Legal" className="mt-3 flex flex-wrap gap-x-2.5 gap-y-1 border-t border-sidebar-border/70 pt-2.5 font-mono text-[10px] text-muted-foreground/80">
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <Link href="/cookies" className="hover:text-foreground">Cookies</Link>
            <Link href="/dmca" className="hover:text-foreground">DMCA</Link>
          </nav>
        </div>
      </aside>
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-sidebar-border bg-sidebar/95 px-4 backdrop-saturate-150 md:hidden">
        <Link href="/" className="flex items-center gap-2">
          <Image src="/logo.png" alt="" width={26} height={26} unoptimized priority className="size-[26px]" />
          <span className="font-display text-[17px] font-semibold tracking-[-0.03em]">Clipsy</span>
        </Link>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <Link href="/settings" aria-label="Settings" title="Settings" className="ml-1">
            {user ? <Avatar user={user} size={30} /> : <Settings className="size-5" />}
          </Link>
        </div>
      </header>
      <div className="relative min-w-0 overflow-x-clip pb-24 md:pb-0">
        {pathname === "/" ? (
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[360px] overflow-hidden md:h-[420px]">
            <div className="opacity-55 saturate-100 dark:opacity-45">
              <ShortsWall variant="overview" />
            </div>
            <div className="absolute inset-0 bg-gradient-to-r from-background/80 via-background/50 to-background/25" />
            <div className="absolute inset-0 bg-gradient-to-b from-background/15 via-background/60 to-background" />
          </div>
        ) : null}
        <main className="relative z-10 mx-auto w-full max-w-[1160px] px-4 py-6 sm:px-6 md:px-10 md:py-10">{children}</main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-sidebar-border bg-sidebar pb-[env(safe-area-inset-bottom)] md:hidden">
        {mobileLinks.map((link) => {
          const active = isActive(link.href)
          const Icon = link.icon
          const primary = link.href === "/create"
          return (
            <Link
              key={link.href}
              href={link.href}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col items-center gap-1 py-2 text-[10.5px] ${active ? "font-medium text-foreground" : "text-muted-foreground"}`}
            >
              {primary ? (
                <span className={`-mt-0.5 flex size-8 items-center justify-center ${active ? "bg-foreground text-background" : "bg-primary text-primary-foreground"}`}>
                  <Icon className="size-4" strokeWidth={2.4} />
                </span>
              ) : (
                <span className="relative flex h-7 items-center">
                  <Icon className="size-[18px]" strokeWidth={active ? 2.2 : 1.8} />
                  {active ? <span aria-hidden className="absolute -bottom-1 left-1/2 h-[2px] w-4 -translate-x-1/2 bg-primary" /> : null}
                </span>
              )}
              {link.label}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
