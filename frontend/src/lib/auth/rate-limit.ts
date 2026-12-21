// Simple in-memory fixed-window limiter. Resets when the server restarts.
type Bucket = { count: number; resetAt: number }

export function createRateLimiter(limit: number, windowMs: number) {
  const buckets = new Map<string, Bucket>()
  return {
    /** Returns 0 when allowed, otherwise seconds until the next attempt is allowed. */
    hit(key: string, now = Date.now()): number {
      if (buckets.size > 5000) {
        for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k)
      }
      const bucket = buckets.get(key)
      if (!bucket || bucket.resetAt <= now) {
        buckets.set(key, { count: 1, resetAt: now + windowMs })
        return 0
      }
      bucket.count += 1
      if (bucket.count > limit) return Math.ceil((bucket.resetAt - now) / 1000)
      return 0
    },
    reset(key: string) {
      buckets.delete(key)
    },
  }
}

const globalKey = Symbol.for("cleepsy.loginLimiter")
const inviteGlobalKey = Symbol.for("cleepsy.inviteLimiter")
type WithLimiter = typeof globalThis & {
  [globalKey]?: ReturnType<typeof createRateLimiter>
  [inviteGlobalKey]?: ReturnType<typeof createRateLimiter>
}

export function loginLimiter() {
  const g = globalThis as WithLimiter
  if (!g[globalKey]) g[globalKey] = createRateLimiter(5, 60_000)
  return g[globalKey]
}

export function inviteLimiter() {
  const g = globalThis as WithLimiter
  if (!g[inviteGlobalKey]) g[inviteGlobalKey] = createRateLimiter(5, 5 * 60_000)
  return g[inviteGlobalKey]
}
