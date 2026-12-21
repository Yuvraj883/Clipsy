"use client"

import Image from "next/image"
import Link from "next/link"
import { useSyncExternalStore } from "react"

import { buttonVariants } from "@/components/ui/button"
import { SITE_NAME, SUPPORT_EMAIL } from "@/lib/site"

const noSubscribe = () => () => {}

/** Read on the client only, so prerendering never touches the clock. */
function CurrentYear() {
  return useSyncExternalStore(
    noSubscribe,
    () => String(new Date().getFullYear()),
    () => "",
  )
}

export function SiteFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between px-4 md:px-8">
          <Link href="/welcome" className="group flex items-center gap-2 font-display text-lg font-bold">
            <Image src="/logo.png" alt="" width={24} height={24} unoptimized className="size-6 transition-transform duration-200 group-hover:scale-105 group-hover:-rotate-3" />
            {SITE_NAME}
          </Link>
          <nav className="flex items-center gap-1 text-sm">
            <Link href="/welcome" className="px-3 py-1.5 font-mono text-xs tracking-[0.06em] text-muted-foreground uppercase hover:text-foreground">
              Features
            </Link>
            <Link href="/pricing" className="px-3 py-1.5 font-mono text-xs tracking-[0.06em] text-muted-foreground uppercase hover:text-foreground">
              Pricing
            </Link>
            <Link href="/" className={buttonVariants({ size: "sm" })}>
              Open studio
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-12 md:px-8 md:py-16">{children}</main>
      <footer className="border-t border-border/70">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-muted-foreground md:px-8">
          <p>
            © <CurrentYear /> {SITE_NAME}
          </p>
          <nav className="flex flex-wrap gap-x-5 gap-y-2">
            <Link href="/pricing" className="hover:text-foreground">Pricing</Link>
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <Link href="/cookies" className="hover:text-foreground">Cookies</Link>
            <Link href="/dmca" className="hover:text-foreground">DMCA</Link>
            <Link href="/data-deletion" className="hover:text-foreground">Data Deletion</Link>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="hover:text-foreground">Contact</a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
