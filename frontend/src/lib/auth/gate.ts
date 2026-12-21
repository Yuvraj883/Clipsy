import { hostnameOf, isHostAllowed, isLocalHostname, parseAllowedHosts } from "./hosts"
import { MARKETING_PATHS } from "../site"
import { SESSION_COOKIE, verifySession } from "./session"

export type AuthEnv = {
  ALLOWED_HOSTS?: string
  APP_URL?: string
  SESSION_SECRET?: string
}

export type GateInput = {
  pathname: string
  headers: Headers
  cookie?: string | null
  env: AuthEnv
  now?: number
}

export type GateResult =
  | { action: "allow" }
  | { action: "forbidden-host" }
  | { action: "misconfigured" }
  | { action: "login" } // page: redirect to /login
  | { action: "unauthorized" } // API: 401

const PUBLIC_PATHS = new Set([
  "/login",
  "/api/auth/invite",
  "/api/auth/google",
  "/api/auth/google/callback",
  "/api/auth/dev-login",
  "/api/auth/logout",
  "/api/auth/session",
  // Authenticated by its Stripe-Signature header instead of a session.
  "/api/billing/webhook",
  // Verified via PayU server-to-server status / HMAC signature.
  "/api/billing/payu/callback",
  "/api/billing/payu/webhook",
  // Verified by its HMAC-signed token derived from TOKEN_ENCRYPTION_KEY.
  "/api/worker/sandbox-idle",
  ...MARKETING_PATHS,
])

export function isPublicPath(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true
  return pathname.startsWith("/_next/") || pathname === "/favicon.ico" || /^\/[\w-]+\.(png|jpg|jpeg|webp|svg|ico|ttf|otf)$/.test(pathname)
}

/** ALLOWED_HOSTS plus the host of APP_URL, so production works without listing it twice. */
export function allowedHosts(env: Pick<AuthEnv, "ALLOWED_HOSTS" | "APP_URL">): string[] {
  const list = parseAllowedHosts(env.ALLOWED_HOSTS)
  try {
    if (env.APP_URL) list.push(new URL(env.APP_URL).hostname.toLowerCase())
  } catch {
    /* a malformed APP_URL adds nothing */
  }
  return list
}

/** True only for a request that reached us directly on loopback, not through a tunnel or proxy. */
const LOOPBACK_IP = /^(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1|::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/

export function isDirectLocalRequest(headers: Headers): boolean {
  if (!isLocalHostname(hostnameOf(headers.get("host")))) return false
  if (headers.get("cf-connecting-ip") || headers.get("cf-ray")) return false
  // Next's own server fills x-forwarded-for with the loopback client address; a
  // proxy or tunnel in front would add a non-loopback one.
  const forwarded = (headers.get("x-forwarded-for") || "").split(",").map((ip) => ip.trim()).filter(Boolean)
  return forwarded.every((ip) => LOOPBACK_IP.test(ip))
}

export function clientIp(headers: Headers): string {
  return (
    headers.get("cf-connecting-ip") ||
    (headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    headers.get("x-real-ip") ||
    "local"
  )
}

export function isHttps(headers: Headers, protocol: string): boolean {
  const forwarded = (headers.get("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase()
  return forwarded === "https" || protocol === "https:"
}

/** Only same-site relative paths, so /login?next= cannot bounce to another site. */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/"
  return value
}

/** The proxy only checks the signature; route handlers load the user and confirm they still exist. */
export function gate({ pathname, headers, cookie, env, now = Date.now() }: GateInput): GateResult {
  if (!isHostAllowed(hostnameOf(headers.get("host")), allowedHosts(env))) return { action: "forbidden-host" }
  if (isPublicPath(pathname)) return { action: "allow" }
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) return { action: "misconfigured" }
  if (verifySession(cookie, env.SESSION_SECRET, now)) return { action: "allow" }
  return pathname.startsWith("/api/") ? { action: "unauthorized" } : { action: "login" }
}

export function authEnv(): AuthEnv {
  return {
    ALLOWED_HOSTS: process.env.ALLOWED_HOSTS,
    APP_URL: process.env.APP_URL,
    SESSION_SECRET: process.env.SESSION_SECRET,
  }
}

export { SESSION_COOKIE }
