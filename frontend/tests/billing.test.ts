import { createHash } from "node:crypto"
import Stripe from "stripe"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  activePaymentProvider,
  assertCanStartSource,
  autoRenderCount,
  canRenderReel,
  chargeSourceMinutes,
  effectivePlan,
  HACK_UNLIMITED_STATUS,
  minutesFor,
  refundUsage,
  reserveReel,
  usageSummary,
  verifyHackCode,
} from "../src/lib/billing/plan"
import {
  payuRequestHash,
  signPayuCallback,
  verifyPayuCallback,
  verifyPayuResponseHash,
} from "../src/lib/billing/payu"
import { handleWebhook, syncSubscription } from "../src/lib/billing/stripe"
import { tempDb } from "./helpers/db"

const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv
const saved = { ...process.env }

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_dummy"
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret"
})
afterEach(() => {
  for (const key of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

describe("plans", () => {
  const base = { id: "u", role: "user", subscriptionStatus: "", stripeSubscriptionId: null, currentPeriodStart: null, currentPeriodEnd: null }
  const on = env({ STRIPE_SECRET_KEY: "sk_test_x" })
  const now = new Date("2026-12-13T00:00:00Z")

  it("is unlimited without Stripe locally, enforces free in production, and unlocks via hack code", () => {
    expect(effectivePlan(base, now, env({}))).toBe("unlimited")
    expect(effectivePlan(base, now, env({ NODE_ENV: "production" }))).toBe("free")
    expect(effectivePlan({ ...base, subscriptionStatus: HACK_UNLIMITED_STATUS }, now, env({ NODE_ENV: "production" }))).toBe("unlimited")
    expect(effectivePlan({ ...base, role: "admin" }, now, on)).toBe("unlimited")
    expect(verifyHackCode("srjdby", env({}))).toBe(true)
    expect(verifyHackCode(" SRJDBY ", env({}))).toBe(true)
    expect(verifyHackCode("WRONG", env({}))).toBe(false)
    expect(verifyHackCode("CUSTOM", env({ HACK_CODE: "CUSTOM" }))).toBe(true)
  })

  it("follows the subscription status, with grace while past due", () => {
    expect(effectivePlan(base, now, on)).toBe("free")
    expect(effectivePlan({ ...base, subscriptionStatus: "active" }, now, on)).toBe("pro")
    expect(effectivePlan({ ...base, subscriptionStatus: "trialing" }, now, on)).toBe("pro")
    expect(effectivePlan({ ...base, subscriptionStatus: "past_due", currentPeriodEnd: new Date("2026-12-20") }, now, on)).toBe("pro")
    expect(effectivePlan({ ...base, subscriptionStatus: "past_due", currentPeriodEnd: new Date("2026-12-01") }, now, on)).toBe("free")
    expect(effectivePlan({ ...base, subscriptionStatus: "canceled" }, now, on)).toBe("free")
  })

  it("rounds source length up to whole minutes", () => {
    expect(minutesFor(0)).toBe(1)
    expect(minutesFor(60)).toBe(1)
    expect(minutesFor(61)).toBe(2)
    expect(minutesFor(45 * 60)).toBe(45)
  })

  it("supports PayU payment links, callback HMAC, SHA-512 hash, and 30-day Pro expiry", () => {
    const payuOn = env({
      PAYU_CLIENT_ID: "cid",
      PAYU_CLIENT_SECRET: "csec",
      PAYU_MERCHANT_ID: "12345678",
      SESSION_SECRET: "secret-0123456789abcdef",
    })
    expect(activePaymentProvider(payuOn)).toBe("payu")
    expect(effectivePlan(base, now, payuOn)).toBe("free")
    expect(
      effectivePlan(
        { ...base, subscriptionStatus: "active", currentPeriodEnd: new Date("2027-01-13T00:00:00Z") },
        now,
        payuOn,
      ),
    ).toBe("pro")
    expect(
      effectivePlan(
        { ...base, subscriptionStatus: "active", currentPeriodEnd: new Date("2026-12-01T00:00:00Z") },
        now,
        payuOn,
      ),
    ).toBe("free")

    const sig = signPayuCallback("user_1", "CLP123", payuOn)
    expect(verifyPayuCallback(sig, "user_1", "CLP123", payuOn)).toBe(true)
    expect(verifyPayuCallback(sig, "user_2", "CLP123", payuOn)).toBe(false)

    const hash = payuRequestHash(
      { key: "test_key", txnid: "tx1", amount: "1799.00", productinfo: "Pro", firstname: "Suraj", email: "s@example.com", udf1: "user_1" },
      "test_salt",
    )
    expect(hash).toHaveLength(128)
    const responseHash = createHash("sha512")
      .update("test_salt|success||||||||||user_1|s@example.com|Suraj|Pro|1799.00|tx1|test_key")
      .digest("hex")
    expect(
      verifyPayuResponseHash(
        {
          key: "test_key",
          txnid: "tx1",
          amount: "1799.00",
          productinfo: "Pro",
          firstname: "Suraj",
          email: "s@example.com",
          udf1: "user_1",
          status: "success",
          hash: responseHash,
        },
        "test_salt",
      ),
    ).toBe(true)
    expect(verifyPayuResponseHash({ status: "success", hash: "bad" }, "test_salt")).toBe(false)
  })
})

describe("usage ledger", () => {
  async function setup() {
    const ctx = await tempDb()
    const owner = await ctx.user()
    const video = async (id: string) =>
      ctx.db.sourceVideo.create({
        data: { id, userId: owner.id, title: id, sourceType: "upload", permissionConfirmed: true, permissionText: "yes", permissionConfirmedAt: new Date() },
      })
    const clip = async (id: string, videoId: string) =>
      ctx.db.clip.create({ data: { id, userId: owner.id, sourceVideoId: videoId, startSec: 0, endSec: 10, title: id } })
    return { ...ctx, owner, video, clip }
  }

  it("free plan: 60 lifetime minutes, charged once per video, refunded on failure", async () => {
    const { db, close, owner, video } = await setup()
    try {
      await video("v1")
      await video("v2")
      await chargeSourceMinutes(db, owner.id, "v1", 40 * 60 + 5)
      await chargeSourceMinutes(db, owner.id, "v1", 40 * 60 + 5) // retry: no double charge
      let summary = await usageSummary(db, owner.id)
      expect(summary.plan).toBe("free")
      expect(summary.sourceMinutes).toEqual({ used: 41, limit: 60, remaining: 19 })
      await expect(chargeSourceMinutes(db, owner.id, "v2", 30 * 60)).rejects.toThrow(/30 minutes long and you have 19 minutes left/)
      await refundUsage(db, { sourceVideoId: "v1" })
      summary = await usageSummary(db, owner.id)
      expect(summary.sourceMinutes.remaining).toBe(60)
      await chargeSourceMinutes(db, owner.id, "v2", 60 * 60)
      await expect(assertCanStartSource(db, owner.id)).rejects.toMatchObject({ status: 402 })
    } finally {
      await close()
    }
  })

  it("free plan: one reel, re-renders of it are free, and only one auto-renders", async () => {
    const { db, close, owner, video, clip } = await setup()
    try {
      await video("v1")
      await clip("c1", "v1")
      await clip("c2", "v1")
      expect(await autoRenderCount(db, owner.id, 5)).toBe(1)
      await reserveReel(db, owner.id, "c1")
      await reserveReel(db, owner.id, "c1")
      expect((await usageSummary(db, owner.id)).reels).toEqual({ used: 1, limit: 1, remaining: 0 })
      expect(await autoRenderCount(db, owner.id, 5)).toBe(0)
      expect((await canRenderReel(db, owner.id, "c1")).ok).toBe(true)
      expect((await canRenderReel(db, owner.id, "c2")).ok).toBe(false)
      await expect(reserveReel(db, owner.id, "c2")).rejects.toThrow(/free plan includes 1 reel/)
      // Concurrent attempts on different clips still produce one reel.
      await refundUsage(db, { clipId: "c1" })
      const results = await Promise.allSettled([reserveReel(db, owner.id, "c1"), reserveReel(db, owner.id, "c2")])
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    } finally {
      await close()
    }
  })

  it("pro plan: 300 minutes per billing period, unlimited reels; earlier periods don't count", async () => {
    const { db, close, owner, video, clip } = await setup()
    try {
      await video("old")
      await video("new")
      await clip("c1", "new")
      await db.usageEvent.create({
        data: { userId: owner.id, kind: "source_minutes", amount: 290, plan: "pro", sourceVideoId: "old", createdAt: new Date("2026-11-20T00:00:00Z") },
      })
      await db.user.update({
        where: { id: owner.id },
        data: { subscriptionStatus: "active", currentPeriodStart: new Date("2026-12-01T00:00:00Z"), currentPeriodEnd: new Date("2027-01-01T00:00:00Z") },
      })
      await chargeSourceMinutes(db, owner.id, "new", 100 * 60)
      const summary = await usageSummary(db, owner.id, new Date("2026-12-13T00:00:00Z"))
      expect(summary.plan).toBe("pro")
      expect(summary.sourceMinutes).toEqual({ used: 100, limit: 300, remaining: 200 })
      expect(summary.reels.limit).toBeNull()
      expect(await autoRenderCount(db, owner.id, 5)).toBe(5)
      await reserveReel(db, owner.id, "c1")
    } finally {
      await close()
    }
  })
})

describe("Stripe webhook", () => {
  function subscription(overrides: Partial<Stripe.Subscription> & { customer: string }): Stripe.Subscription {
    return {
      id: "sub_1",
      object: "subscription",
      status: "active",
      cancel_at_period_end: false,
      cancel_at: null,
      metadata: {},
      items: { object: "list", data: [{ current_period_start: 1_796_000_000, current_period_end: 1_798_600_000 }] },
      ...overrides,
    } as unknown as Stripe.Subscription
  }

  function fakeStripe(current: () => Stripe.Subscription) {
    const real = new Stripe("sk_test_dummy")
    return {
      webhooks: real.webhooks,
      subscriptions: { retrieve: async () => current() },
      sign: (payload: string) => real.webhooks.generateTestHeaderString({ payload, secret: "whsec_test_secret" }),
    }
  }

  it("rejects bad signatures and syncs from the latest subscription state", async () => {
    const { db, close, user } = await tempDb()
    try {
      const owner = await user()
      await db.user.update({ where: { id: owner.id }, data: { stripeCustomerId: "cus_1" } })
      let state = subscription({ customer: "cus_1" })
      const stripe = fakeStripe(() => state)
      const client = stripe as unknown as Stripe
      const event = (type: string, object: unknown) => JSON.stringify({ id: `evt_${type}`, object: "event", type, data: { object } })

      const body = event("customer.subscription.updated", { id: "sub_1", object: "subscription" })
      await expect(handleWebhook(db, body, "t=1,v1=bad", client)).rejects.toMatchObject({ status: 400 })
      await expect(handleWebhook(db, body + " ", stripe.sign(body), client)).rejects.toMatchObject({ status: 400 })

      expect(await handleWebhook(db, body, stripe.sign(body), client)).toEqual({ type: "customer.subscription.updated", handled: true })
      let row = await db.user.findUniqueOrThrow({ where: { id: owner.id } })
      expect(row.subscriptionStatus).toBe("active")
      expect(row.stripeSubscriptionId).toBe("sub_1")
      expect(row.currentPeriodEnd?.toISOString()).toBe(new Date(1_798_600_000 * 1000).toISOString())
      expect((await usageSummary(db, owner.id)).plan).toBe("pro")

      // An old "active" event arriving late still yields Stripe's current state.
      state = subscription({ customer: "cus_1", status: "canceled" })
      await handleWebhook(db, body, stripe.sign(body), client)
      row = await db.user.findUniqueOrThrow({ where: { id: owner.id } })
      expect(row.subscriptionStatus).toBe("canceled")
      expect((await usageSummary(db, owner.id)).plan).toBe("free")

      const ignored = event("payment_intent.created", { id: "pi_1" })
      expect(await handleWebhook(db, ignored, stripe.sign(ignored), client)).toEqual({ type: "payment_intent.created", handled: false })
    } finally {
      await close()
    }
  })

  it("links the customer from checkout and ignores stale events for an older subscription", async () => {
    const { db, close, user } = await tempDb()
    try {
      const owner = await user()
      let state = subscription({ id: "sub_new", customer: "cus_9" })
      const stripe = fakeStripe(() => state)
      const client = stripe as unknown as Stripe
      const checkout = JSON.stringify({
        id: "evt_c",
        object: "event",
        type: "checkout.session.completed",
        data: { object: { id: "cs_1", object: "checkout.session", client_reference_id: owner.id, customer: "cus_9", subscription: "sub_new" } },
      })
      await handleWebhook(db, checkout, stripe.sign(checkout), client)
      const row = await db.user.findUniqueOrThrow({ where: { id: owner.id } })
      expect(row.stripeCustomerId).toBe("cus_9")
      expect(row.stripeSubscriptionId).toBe("sub_new")

      state = subscription({ id: "sub_old", customer: "cus_9", status: "canceled" })
      await syncSubscription(db, state)
      const after = await db.user.findUniqueOrThrow({ where: { id: owner.id } })
      expect(after.stripeSubscriptionId).toBe("sub_new")
      expect(after.subscriptionStatus).toBe("active")
    } finally {
      await close()
    }
  })
})
