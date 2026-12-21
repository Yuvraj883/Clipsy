import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

import { safeNextPath } from "../auth/gate"

export type OauthStateOptions = {
  mode?: "youtube" | "drive"
  next?: string
}

export function createOauthState(key: string, options: OauthStateOptions = {}) {
  const nonce = randomBytes(16).toString("base64url")
  const mode = options.mode === "drive" ? "drive" : "youtube"
  const next = options.next ? safeNextPath(options.next) : "/publishing"
  const body = Buffer.from(JSON.stringify({ n: nonce, t: Date.now(), m: mode, next })).toString("base64url")
  const sig = createHmac("sha256", key).update(body).digest("base64url")
  return `${body}.${sig}`
}

export function parseOauthState(
  token: string,
  key: string,
  maxAgeMs = 10 * 60 * 1000,
): { mode: "youtube" | "drive"; next: string } | null {
  const [body, sig] = token.split(".")
  if (!body || !sig) return null
  const expected = createHmac("sha256", key).update(body).digest("base64url")
  const left = Buffer.from(sig)
  const right = Buffer.from(expected)
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      t?: number
      m?: string
      next?: string
    }
    if (typeof parsed.t !== "number" || Date.now() - parsed.t >= maxAgeMs) return null
    return {
      mode: parsed.m === "drive" ? "drive" : "youtube",
      next: safeNextPath(parsed.next),
    }
  } catch {
    return null
  }
}

export function verifyOauthState(token: string, key: string, maxAgeMs = 10 * 60 * 1000) {
  return parseOauthState(token, key, maxAgeMs) !== null
}
