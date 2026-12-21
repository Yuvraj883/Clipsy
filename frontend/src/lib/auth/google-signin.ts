import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

import type { PrismaClient } from "@prisma/client"
import { google } from "googleapis"

import { googleCredentials } from "../youtube/google"
import { safeNextPath } from "./gate"

export const SIGNIN_STATE_COOKIE = "cleepsy_signin"
const SIGNIN_SCOPES = ["openid", "email", "profile"]
const STATE_MAX_AGE_MS = 10 * 60 * 1000

export function appUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.APP_URL || `http://127.0.0.1:${env.APP_PORT || 43123}`).replace(/\/$/, "")
}

export function signInRedirectUri(env: NodeJS.ProcessEnv = process.env): string {
  return `${appUrl(env)}/api/auth/google/callback`
}

function stateMac(body: string, secret: string) {
  return createHmac("sha256", secret).update(`signin.${body}`).digest("base64url")
}

/** Signed, short-lived state that also remembers where to go after sign-in. */
export function createSignInState(secret: string, next: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ n: randomBytes(16).toString("base64url"), t: now, next: safeNextPath(next) })).toString(
    "base64url",
  )
  return `${body}.${stateMac(body, secret)}`
}

export function readSignInState(token: string, secret: string, now = Date.now()): { next: string } | null {
  const [body, sig] = (token || "").split(".")
  if (!body || !sig || !secret) return null
  const expected = Buffer.from(stateMac(body, secret))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { t?: number; next?: string }
    if (typeof parsed.t !== "number" || now - parsed.t > STATE_MAX_AGE_MS || now < parsed.t - 60_000) return null
    return { next: safeNextPath(parsed.next) }
  } catch {
    return null
  }
}

async function signInClient(db: PrismaClient) {
  const { clientId, clientSecret } = await googleCredentials(db)
  return { client: new google.auth.OAuth2(clientId, clientSecret, signInRedirectUri()), clientId }
}

export async function googleSignInUrl(db: PrismaClient, state: string): Promise<string> {
  const { client } = await signInClient(db)
  return client.generateAuthUrl({ scope: SIGNIN_SCOPES, state, prompt: "select_account", include_granted_scopes: true })
}

/** Exchanges the code and verifies Google's ID token. Throws if the email isn't verified. */
export async function googleProfileFromCode(db: PrismaClient, code: string) {
  const { client, clientId } = await signInClient(db)
  const { tokens } = await client.getToken(code)
  if (!tokens.id_token) throw new Error("Google did not return an ID token.")
  const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId })
  const payload = ticket.getPayload()
  if (!payload?.sub || !payload.email) throw new Error("Google did not share an email address.")
  if (!payload.email_verified) throw new Error("Verify your Google email address, then try again.")
  return { googleSub: payload.sub, email: payload.email, name: payload.name || "", image: payload.picture || "" }
}
