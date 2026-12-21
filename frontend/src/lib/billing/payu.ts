import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"

import type { PrismaClient } from "@prisma/client"

import { appUrl } from "../auth/google-signin"
import { HttpError } from "../http"
import { PRICING } from "../site"

export type PayuMode = "test" | "live"

type TokenCache = { cacheKey: string; token: string; expiresAtMs: number }
const globalPayu = globalThis as unknown as { cleepsyPayuToken?: TokenCache }

export function payuMode(env: NodeJS.ProcessEnv = process.env): PayuMode {
  return env.PAYU_ENV?.trim().toLowerCase() === "live" ? "live" : "test"
}

export function payuEndpoints(mode: PayuMode) {
  return mode === "live"
    ? {
        oauthUrl: "https://accounts.payu.in/oauth/token",
        oneApiBase: "https://oneapi.payu.in",
        checkoutUrl: "https://secure.payu.in/_payment",
      }
    : {
        oauthUrl: "https://uat-accounts.payu.in/oauth/token",
        oneApiBase: "https://uatoneapi.payu.in",
        checkoutUrl: "https://test.payu.in/_payment",
      }
}

export function payuEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.PAYU_CLIENT_ID?.trim() && env.PAYU_CLIENT_SECRET?.trim() && env.PAYU_MERCHANT_ID?.trim(),
  )
}

export function payuProAmountInr(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.PAYU_PRO_AMOUNT_INR || "")
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : PRICING.proMonthlyInr
}

function callbackSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = (env.SESSION_SECRET || env.TOKEN_ENCRYPTION_KEY || "").trim()
  if (secret.length < 16) {
    throw new HttpError(503, "SESSION_SECRET is missing on this server.")
  }
  return secret
}

export function signPayuCallback(userId: string, invoiceNumber: string, env: NodeJS.ProcessEnv = process.env): string {
  return createHmac("sha256", callbackSecret(env))
    .update(`payu.v1.${userId}.${invoiceNumber}`)
    .digest("base64url")
}

export function verifyPayuCallback(
  sig: string | null | undefined,
  userId: string | null | undefined,
  invoiceNumber: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!sig || !userId || !invoiceNumber) return false
  const expected = Buffer.from(signPayuCallback(userId, invoiceNumber, env))
  const given = Buffer.from(sig)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/** SHA-512 request hash for PayU Hosted Checkout (`_payment`). */
export function payuRequestHash(
  input: {
    key: string
    txnid: string
    amount: string
    productinfo: string
    firstname: string
    email: string
    udf1?: string
    udf2?: string
    udf3?: string
    udf4?: string
    udf5?: string
  },
  salt: string,
): string {
  const sequence = [
    input.key,
    input.txnid,
    input.amount,
    input.productinfo,
    input.firstname,
    input.email,
    input.udf1 || "",
    input.udf2 || "",
    input.udf3 || "",
    input.udf4 || "",
    input.udf5 || "",
    "",
    "",
    "",
    "",
    "",
    salt,
  ].join("|")
  return createHash("sha512").update(sequence).digest("hex")
}

/** SHA-512 reverse hash verification for PayU `_payment` responses and Salt-signed webhooks. */
export function verifyPayuResponseHash(
  payload: Record<string, string | undefined>,
  salt: string,
): boolean {
  const received = (payload.hash || "").trim().toLowerCase()
  if (!received || !salt) return false
  const base = [
    salt,
    payload.status || "",
    "",
    "",
    "",
    "",
    "",
    payload.udf5 || "",
    payload.udf4 || "",
    payload.udf3 || "",
    payload.udf2 || "",
    payload.udf1 || "",
    payload.email || "",
    payload.firstname || "",
    payload.productinfo || "",
    payload.amount || "",
    payload.txnid || "",
    payload.key || "",
  ]
  const sequence = payload.additionalCharges ? [payload.additionalCharges, ...base].join("|") : base.join("|")
  const expected = createHash("sha512").update(sequence).digest("hex")
  const expectedBuf = Buffer.from(expected)
  const receivedBuf = Buffer.from(received)
  return expectedBuf.length === receivedBuf.length && timingSafeEqual(expectedBuf, receivedBuf)
}

export async function fetchPayuToken(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const clientId = env.PAYU_CLIENT_ID?.trim()
  const clientSecret = env.PAYU_CLIENT_SECRET?.trim()
  if (!clientId || !clientSecret) {
    throw new HttpError(503, "PayU isn't configured on this server (PAYU_CLIENT_ID / PAYU_CLIENT_SECRET missing).")
  }
  const mode = payuMode(env)
  const cacheKey = `${mode}:${clientId}`
  const cached = globalPayu.cleepsyPayuToken
  if (cached && cached.cacheKey === cacheKey && cached.expiresAtMs > Date.now() + 60_000) {
    return cached.token
  }

  const { oauthUrl } = payuEndpoints(mode)
  const response = await fetch(oauthUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
      scope: "create_payment_links update_payment_links read_payment_links",
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string
    expires_in?: number
    error_description?: string
    error?: string
  }
  if (!response.ok || !data.access_token) {
    throw new HttpError(502, data.error_description || data.error || "Could not authenticate with PayU.")
  }
  const expiresMs = Math.max(60, Number(data.expires_in || 3600)) * 1000
  globalPayu.cleepsyPayuToken = {
    cacheKey,
    token: data.access_token,
    expiresAtMs: Date.now() + expiresMs,
  }
  return data.access_token
}

export async function createPayuPaymentLink(
  user: { id: string; email: string; name: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ url: string; invoiceNumber: string }> {
  const merchantId = env.PAYU_MERCHANT_ID?.trim()
  if (!merchantId) throw new HttpError(503, "PAYU_MERCHANT_ID is missing.")

  const token = await fetchPayuToken(env)
  const { oneApiBase } = payuEndpoints(payuMode(env))
  const invoiceNumber = `CLP${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString("hex").toUpperCase()}`
  const sig = signPayuCallback(user.id, invoiceNumber, env)
  const base = appUrl(env)
  const successURL = `${base}/api/billing/payu/callback?invoice=${encodeURIComponent(invoiceNumber)}&uid=${encodeURIComponent(user.id)}&sig=${encodeURIComponent(sig)}`
  const failureURL = `${base}/billing?checkout=cancelled`
  const amount = payuProAmountInr(env)

  const response = await fetch(`${oneApiBase}/payment-links`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      merchantId,
    },
    body: JSON.stringify({
      subAmount: amount,
      description: "Cleepsy Pro (1 month)",
      source: "API",
      invoiceNumber,
      currency: "INR",
      isAmountFilledByCustomer: false,
      isPartialPaymentAllowed: false,
      maxPaymentsAllowed: 1,
      successURL,
      failureURL,
      udf: { udf1: user.id },
      customer: {
        name: (user.name || user.email.split("@")[0] || "Creator").slice(0, 60),
        email: user.email,
      },
    }),
    signal: AbortSignal.timeout(15_000),
  })

  const body = (await response.json().catch(() => ({}))) as {
    status?: number
    message?: string
    result?: { paymentLink?: string; invoiceNumber?: string }
  }
  const link = body.result?.paymentLink
  if (!response.ok || body.status !== 0 || !link) {
    throw new HttpError(502, body.message || "PayU could not generate a payment link.")
  }
  return { url: link, invoiceNumber: body.result?.invoiceNumber || invoiceNumber }
}

export async function verifyPayuPaymentLink(
  invoiceNumber: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ paid: boolean; status: string; userId: string; transactionId: string }> {
  const merchantId = env.PAYU_MERCHANT_ID?.trim()
  if (!merchantId) throw new HttpError(503, "PAYU_MERCHANT_ID is missing.")
  const token = await fetchPayuToken(env)
  const { oneApiBase } = payuEndpoints(payuMode(env))

  const response = await fetch(`${oneApiBase}/payment-links/${encodeURIComponent(invoiceNumber)}`, {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      merchantId,
    },
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await response.json().catch(() => ({}))) as {
    status?: number
    message?: string
    result?: {
      status?: string
      paymentStatus?: string
      amountStatus?: string
      totalAmount?: number
      totalAmountCollected?: number
      dueAmount?: number
      transactionId?: string | null
      udf?: { udf1?: string | null }
    }
  }
  if (!response.ok || body.status !== 0 || !body.result) {
    throw new HttpError(502, body.message || "Could not verify PayU payment status.")
  }
  const r = body.result
  const total = Number(r.totalAmount ?? 0)
  const collected = Number(r.totalAmountCollected ?? 0)
  const due = Number(r.dueAmount ?? total)
  const paymentStatus = String(r.paymentStatus || r.status || "").toLowerCase()
  const amountStatus = String(r.amountStatus || "").toLowerCase()
  const paid =
    (total > 0 && collected >= total) ||
    (total > 0 && due <= 0 && paymentStatus !== "expired" && paymentStatus !== "cancelled") ||
    ["paid", "success", "captured", "completed"].includes(paymentStatus) ||
    amountStatus === "paid"

  return {
    paid,
    status: r.paymentStatus || r.status || "",
    userId: (r.udf?.udf1 || "").trim(),
    transactionId: r.transactionId || "",
  }
}

export async function activatePayuPro(
  db: PrismaClient,
  userId: string,
  invoiceNumber: string,
  now = new Date(),
) {
  const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
  return db.$transaction(async (tx) => {
    const existing = await tx.usageEvent.findUnique({
      where: { kind_sourceVideoId: { kind: "payu_invoice", sourceVideoId: invoiceNumber } },
    })
    if (existing) return { alreadyActivated: true as const, periodStart: now, periodEnd }

    await tx.usageEvent.create({
      data: { userId, kind: "payu_invoice", amount: 1, plan: "pro", sourceVideoId: invoiceNumber },
    })
    const current = await tx.user.findUnique({ where: { id: userId }, select: { subscriptionStatus: true } })
    if (current?.subscriptionStatus !== "unlimited") {
      await tx.user.update({
        where: { id: userId },
        data: {
          subscriptionStatus: "active",
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
        },
      })
    }
    return { alreadyActivated: false as const, periodStart: now, periodEnd }
  })
}
