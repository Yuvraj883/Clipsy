export function formatClock(seconds: number) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const remain = total % 60
  return `${minutes}:${String(remain).padStart(2, "0")}`
}

export function formatBytes(bytes: number) {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB free`
}

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

import { apiUrl } from "@/lib/api-client"

export function redirectToLogin() {
  if (typeof window === "undefined") return
  const { pathname, search } = window.location
  if (pathname === "/login") return
  const next = `${pathname}${search}`
  const target = next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login"
  window.location.replace(target)
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(url), {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData) && typeof init.body === "string"
        ? { "content-type": "application/json" }
        : {}),
      ...init?.headers,
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) {
    if (response.status === 401) {
      redirectToLogin()
    }
    const detail = typeof data.detail === "string" ? data.detail : ""
    const message = response.status === 401 ? "Sign in required for this action." : data.error || detail || `Request failed (${response.status})`
    throw new ApiError(response.status, message)
  }
  return data as T
}
