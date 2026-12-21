import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

export const SESSION_COOKIE = "cleepsy_session"
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60

function b64url(buf: Buffer): string {
  return buf.toString("base64url")
}

function mac(payload: string, secret: string): string {
  return b64url(createHmac("sha256", secret).update(payload).digest())
}

/** Token format: v2.<expiresAtUnixSeconds>.<userId>.<nonce>.<hmac> */
export function signSession(secret: string, userId: string, nowMs = Date.now(), ttlSeconds = SESSION_TTL_SECONDS): string {
  if (!secret || secret.length < 16) throw new Error("SESSION_SECRET must be at least 16 characters.")
  if (!/^[a-z0-9]+$/i.test(userId)) throw new Error("Invalid user id for a session.")
  const exp = Math.floor(nowMs / 1000) + ttlSeconds
  const payload = `v2.${exp}.${userId}.${b64url(randomBytes(12))}`
  return `${payload}.${mac(payload, secret)}`
}

/** The signed-in user's id, or null when the token is missing, forged or expired. */
export function verifySession(token: string | null | undefined, secret: string, nowMs = Date.now()): { userId: string } | null {
  if (!token || !secret || secret.length < 16) return null
  const parts = token.split(".")
  if (parts.length !== 5 || parts[0] !== "v2") return null
  const exp = Number(parts[1])
  if (!Number.isInteger(exp) || exp * 1000 <= nowMs) return null
  const expected = Buffer.from(mac(parts.slice(0, 4).join("."), secret))
  const given = Buffer.from(parts[4])
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  return parts[2] ? { userId: parts[2] } : null
}

export function sessionCookie(token: string, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ")
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}
