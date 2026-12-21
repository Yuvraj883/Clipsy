import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"

export const INVITE_COOKIE = "cleepsy_invite"
export const INVITE_TTL_SECONDS = 24 * 60 * 60

function normalizeCode(code: string | null | undefined): string {
  return (code || "").trim().toUpperCase()
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest()
}

function codeTag(expectedCode: string): string {
  return sha256(normalizeCode(expectedCode)).subarray(0, 8).toString("hex")
}

function mac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`invite.${payload}`).digest("base64url")
}

export function configuredInviteCode(env: NodeJS.ProcessEnv = process.env): string {
  return normalizeCode(env.INVITE_CODE)
}

export function inviteRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return configuredInviteCode(env).length > 0
}

/** Constant-time comparison against the configured invite code (case-insensitive, trimmed). */
export function verifyInviteCode(given: string | null | undefined, expected: string | null | undefined): boolean {
  const cleanGiven = normalizeCode(given)
  const cleanExpected = normalizeCode(expected)
  if (!cleanGiven || !cleanExpected) return false
  return timingSafeEqual(sha256(cleanGiven), sha256(cleanExpected))
}

/** Token format: v1.<expiresAtUnixSeconds>.<codeTag>.<nonce>.<hmac> */
export function signInviteToken(
  secret: string,
  expectedCode: string,
  nowMs = Date.now(),
  ttlSeconds = INVITE_TTL_SECONDS,
): string {
  if (!secret || secret.length < 16) throw new Error("SESSION_SECRET must be at least 16 characters.")
  const cleanCode = normalizeCode(expectedCode)
  if (!cleanCode) throw new Error("INVITE_CODE is not configured.")
  const exp = Math.floor(nowMs / 1000) + ttlSeconds
  const payload = `v1.${exp}.${codeTag(cleanCode)}.${randomBytes(12).toString("base64url")}`
  return `${payload}.${mac(payload, secret)}`
}

/** Verifies signature, expiry, and that the configured INVITE_CODE has not changed. */
export function verifyInviteToken(
  token: string | null | undefined,
  secret: string,
  expectedCode: string,
  nowMs = Date.now(),
): boolean {
  const cleanCode = normalizeCode(expectedCode)
  if (!cleanCode) return true
  if (!token || !secret || secret.length < 16) return false
  const parts = token.split(".")
  if (parts.length !== 5 || parts[0] !== "v1") return false
  const exp = Number(parts[1])
  if (!Number.isInteger(exp) || exp * 1000 <= nowMs) return false
  const expectedTag = Buffer.from(codeTag(cleanCode))
  const givenTag = Buffer.from(parts[2])
  if (expectedTag.length !== givenTag.length || !timingSafeEqual(expectedTag, givenTag)) return false
  const expectedMac = Buffer.from(mac(parts.slice(0, 4).join("."), secret))
  const givenMac = Buffer.from(parts[4])
  if (expectedMac.length !== givenMac.length || !timingSafeEqual(expectedMac, givenMac)) return false
  return true
}

export function inviteCookie(token: string, secure: boolean): string {
  return [
    `${INVITE_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${INVITE_TTL_SECONDS}`,
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ")
}

export function clearInviteCookie(): string {
  return `${INVITE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

export function hasValidInvite(
  cookieValue: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): boolean {
  const expected = configuredInviteCode(env)
  if (!expected) return true
  return verifyInviteToken(cookieValue, env.SESSION_SECRET || "", expected, nowMs)
}
