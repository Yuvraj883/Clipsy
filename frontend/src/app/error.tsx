"use client"

export default function Error({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="space-y-4 border border-destructive bg-card p-6">
      <h1 className="font-display text-2xl font-bold tracking-tight">The page hit an error</h1>
      <p className="font-mono text-xs text-muted-foreground">{error.message}</p>
      <button
        className="cursor-pointer border border-border bg-background px-3 py-1.5 font-mono text-xs uppercase hover:border-foreground"
        onClick={reset}
      >
        Try again
      </button>
    </div>
  )
}
