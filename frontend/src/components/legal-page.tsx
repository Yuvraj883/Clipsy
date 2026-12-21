import Link from "next/link"

import { LEGAL_UPDATED } from "@/lib/site"

export type LegalSection = { title: string; body: React.ReactNode }

const LEGAL_NAV = [
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
  { href: "/cookies", label: "Cookies" },
  { href: "/dmca", label: "Copyright & DMCA" },
  { href: "/data-deletion", label: "Data Deletion" },
]

export function LegalPage({ title, intro, sections }: { title: string; intro: React.ReactNode; sections: LegalSection[] }) {
  return (
    <article className="animate-rise mx-auto max-w-2xl">
      <nav aria-label="Legal documents" className="mb-6 flex flex-wrap gap-x-4 gap-y-1.5 border-b border-border pb-3 font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
        {LEGAL_NAV.map((item) => (
          <Link key={item.href} href={item.href} className="transition-colors hover:text-foreground">
            {item.label}
          </Link>
        ))}
      </nav>
      <p className="font-mono text-xs text-muted-foreground uppercase">Last updated {LEGAL_UPDATED}</p>
      <h1 className="mt-2 font-display text-4xl font-bold tracking-tight">{title}</h1>
      <div className="mt-5 text-base leading-relaxed text-foreground/85">{intro}</div>
      <ol className="mt-9 space-y-9">
        {sections.map((section, index) => (
          <li key={section.title} className="border-t border-border/70 pt-6 first:border-t-0 first:pt-0">
            <h2 className="font-display text-xl font-semibold">
              <span className="mr-2 font-mono text-sm text-brand-ink tabular-nums">{String(index + 1).padStart(2, "0")}.</span>
              {section.title}
            </h2>
            <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-foreground/80 [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-4 [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1.5">
              {section.body}
            </div>
          </li>
        ))}
      </ol>
    </article>
  )
}
