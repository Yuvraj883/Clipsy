import { CircleAlert, Info } from "lucide-react"

/** One header for every app page: title, a line of context, actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
  children,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <header className="animate-rise flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pb-2">
      <div className="min-w-0">
        <h1 className="font-display text-[28px] leading-tight font-semibold md:text-[32px]">{title}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-[15px] text-muted-foreground">{description}</p> : null}
        {children}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}

/** A titled block of a page. Plain by default; `boxed` draws the panel. */
export function Section({
  title,
  description,
  action,
  boxed = false,
  className = "",
  children,
}: {
  title?: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  boxed?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <section className={className}>
      {title || action ? (
        <div className="mb-3 flex items-end justify-between gap-4">
          <div className="min-w-0">
            {title ? <h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
          </div>
          {action ? <div className="shrink-0 text-sm">{action}</div> : null}
        </div>
      ) : null}
      {boxed ? <div className="border border-border bg-card">{children}</div> : children}
    </section>
  )
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error"; children: React.ReactNode }) {
  const styles = {
    info: "border-border bg-card text-foreground",
    warn: "border-primary/60 bg-accent text-accent-foreground",
    error: "border-destructive/40 bg-destructive/8 text-foreground",
  }[tone]
  const Icon = tone === "info" ? Info : CircleAlert
  return (
    <div className={`flex items-start gap-3 border px-4 py-3 text-sm ${styles}`} role={tone === "error" ? "alert" : undefined}>
      <Icon className={`mt-0.5 size-4 shrink-0 ${tone === "error" ? "text-destructive" : "text-muted-foreground"}`} />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

export function EmptyState({ icon, title, children, action }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center border border-dashed border-input bg-card/60 px-6 py-14 text-center">
      {icon ? <div className="mb-4 flex size-11 items-center justify-center border border-border bg-background text-muted-foreground [&_svg]:size-5">{icon}</div> : null}
      <p className="text-base font-semibold">{title}</p>
      {children ? <div className="mt-1.5 max-w-md text-sm text-muted-foreground">{children}</div> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  )
}

/** Loading placeholder blocks with smooth shimmer sweep. */
export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`relative overflow-hidden bg-muted after:absolute after:inset-0 after:-translate-x-full after:animate-shimmer after:bg-gradient-to-r after:from-transparent after:via-foreground/[0.08] after:to-transparent ${className}`}
    />
  )
}

/** Shared skeleton header + stacked section cards for loading states. */
export function PageSkeleton({ cards = 2 }: { cards?: number }) {
  return (
    <div className="animate-rise space-y-5" aria-busy="true" aria-label="Loading page">
      <div className="space-y-2 border-b border-border pb-4">
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-4 w-full max-w-lg" />
      </div>
      {Array.from({ length: cards }, (_, index) => (
        <div key={index} className="space-y-4 border border-border bg-card p-5">
          <div className="space-y-1.5 border-b border-border pb-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3.5 w-64" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function StatusDot({ tone }: { tone: "live" | "ok" | "muted" | "bad" }) {
  const color = {
    live: "animate-pulse-dot bg-primary",
    ok: "bg-foreground",
    muted: "bg-muted-foreground/40",
    bad: "bg-destructive",
  }[tone]
  return <span aria-hidden className={`inline-block size-1.5 shrink-0 ${color}`} />
}
