/** Central base URL helper for communicating with the FastAPI backend. */

const rawBase = (process.env.NEXT_PUBLIC_API_URL || "").trim()

/** Empty by default so Next.js rewrites `/api/*` to the FastAPI backend on the same origin. */
export const API_BASE_URL = rawBase.replace(/\/$/, "")

/** Resolve a backend API path (e.g. `/api/clips`) against `NEXT_PUBLIC_API_URL`. */
export function apiUrl(path: string): string {
  if (!path) return API_BASE_URL
  if (/^https?:\/\//i.test(path)) return path
  const normalized = path.startsWith("/") ? path : `/${path}`
  return `${API_BASE_URL}${normalized}`
}
