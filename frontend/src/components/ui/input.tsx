import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-none border border-input bg-card px-3 py-1 text-sm text-foreground transition-colors outline-none hover:border-foreground/30 file:mr-3 file:-ml-3 file:inline-flex file:h-full file:cursor-pointer file:border-0 file:border-r file:border-border file:bg-secondary file:px-3 file:font-mono file:text-[11px] file:font-semibold file:tracking-[0.06em] file:text-foreground file:uppercase placeholder:text-muted-foreground/70 focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-primary/40 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45 aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { Input }
