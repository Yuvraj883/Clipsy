export function backoffMs(attempts: number): number {
  const n = Math.max(1, attempts)
  return Math.min(5_000 * 2 ** (n - 1), 5 * 60 * 1000)
}

export function staleMsFor(type: string): number {
  if (type === "process_video" || type === "import_youtube") return 3 * 60 * 60 * 1000
  if (type === "render_clip") return 45 * 60 * 1000
  return 20 * 60 * 1000
}

export type RecoveryAction = "leave" | "requeue" | "fail"

export function recoveryAction(
  job: { status: string; lockedAt: Date | null; attempts: number; maxAttempts: number; type: string },
  now: Date,
): RecoveryAction {
  if (job.status !== "running") return "leave"
  if (!job.lockedAt) return job.attempts >= job.maxAttempts ? "fail" : "requeue"
  const age = now.getTime() - job.lockedAt.getTime()
  if (age < staleMsFor(job.type)) return "leave"
  if (job.attempts >= job.maxAttempts) return "fail"
  return "requeue"
}

export function failureDisposition(attempts: number, maxAttempts: number, permanent: boolean): "fail" | "retry" {
  if (permanent || attempts >= maxAttempts) return "fail"
  return "retry"
}
