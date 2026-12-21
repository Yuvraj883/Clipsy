import type { PrismaClient } from "@prisma/client"
import Stripe from "stripe"

import { appUrl } from "../auth/google-signin"
import { HttpError } from "../http"
import { log } from "../log"
import { effectivePlan } from "./plan"

const globalStripe = globalThis as unknown as { cleepsyStripe?: { key: string; client: Stripe } }

export function stripeClient(env: NodeJS.ProcessEnv = process.env): Stripe {
  const key = env.STRIPE_SECRET_KEY?.trim()
  if (!key) throw new HttpError(503, "Billing isn't set up on this server (STRIPE_SECRET_KEY is missing).")
  if (globalStripe.cleepsyStripe?.key !== key) {
    globalStripe.cleepsyStripe = { key, client: new Stripe(key, { appInfo: { name: "Cleepsy" } }) }
  }
  return globalStripe.cleepsyStripe.client
}

function proPriceId(env: NodeJS.ProcessEnv = process.env) {
  const price = env.STRIPE_PRICE_PRO?.trim()
  if (!price) throw new HttpError(503, "Billing isn't set up on this server (STRIPE_PRICE_PRO is missing).")
  return price
}

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : value?.id ?? null)
const toDate = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null)

/** Reuses the user's Stripe customer or creates one tagged with their id. */
async function ensureCustomer(db: PrismaClient, stripe: Stripe, user: { id: string; email: string; name: string }) {
  const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { stripeCustomerId: true } })
  if (row.stripeCustomerId) return row.stripeCustomerId
  const customer = await stripe.customers.create(
    { email: user.email, name: user.name || undefined, metadata: { userId: user.id } },
    { idempotencyKey: `customer-${user.id}` },
  )
  // Only set it if still empty, so two clicks can't leave two customers on one user.
  await db.user.updateMany({ where: { id: user.id, stripeCustomerId: null }, data: { stripeCustomerId: customer.id } })
  const saved = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { stripeCustomerId: true } })
  return saved.stripeCustomerId!
}

/** Stripe Checkout for Pro; an existing subscriber goes to the portal instead of paying twice. */
export async function checkoutUrl(db: PrismaClient, user: { id: string; email: string; name: string }) {
  const stripe = stripeClient()
  const current = await db.user.findUniqueOrThrow({ where: { id: user.id } })
  if (effectivePlan(current) === "pro" && current.stripeCustomerId) return portalUrl(db, user.id)
  const customer = await ensureCustomer(db, stripe, user)
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer,
    client_reference_id: user.id,
    line_items: [{ price: proPriceId(), quantity: 1 }],
    subscription_data: { metadata: { userId: user.id } },
    allow_promotion_codes: true,
    success_url: `${appUrl()}/billing?checkout=success`,
    cancel_url: `${appUrl()}/billing?checkout=cancelled`,
  })
  if (!session.url) throw new Error("Stripe did not return a checkout URL.")
  return session.url
}

/** Stripe's Customer Portal: change card, see invoices, cancel. */
export async function portalUrl(db: PrismaClient, userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { stripeCustomerId: true } })
  if (!user.stripeCustomerId) throw new HttpError(400, "There's no subscription to manage yet.")
  const session = await stripeClient().billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    return_url: `${appUrl()}/billing`,
  })
  return session.url
}

/** Copies a subscription's current state onto its user. */
export async function syncSubscription(db: PrismaClient, subscription: Stripe.Subscription) {
  const customerId = idOf(subscription.customer)
  const metaUserId = subscription.metadata?.userId
  const user =
    (customerId ? await db.user.findUnique({ where: { stripeCustomerId: customerId } }) : null) ??
    (metaUserId ? await db.user.findUnique({ where: { id: metaUserId } }) : null)
  if (!user) {
    log("warn", "stripe subscription for unknown user", { subscription: subscription.id })
    return null
  }
  // Since API 2025-03-31 the billing period lives on the subscription items.
  const item = subscription.items?.data?.[0]
  // A user has one subscription at a time; ignore stale events for an older one
  // unless it is the one being created.
  if (user.stripeSubscriptionId && user.stripeSubscriptionId !== subscription.id && subscription.status !== "active" && subscription.status !== "trialing") {
    return user
  }
  return db.user.update({
    where: { id: user.id },
    data: {
      stripeCustomerId: customerId ?? user.stripeCustomerId,
      stripeSubscriptionId: subscription.id,
      subscriptionStatus: subscription.status,
      currentPeriodStart: toDate(item?.current_period_start),
      currentPeriodEnd: toDate(item?.current_period_end),
      cancelAtPeriodEnd: subscription.cancel_at_period_end || Boolean(subscription.cancel_at),
    },
  })
}

const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
])

/**
 * Verifies and applies a webhook. Events can arrive out of order or twice, so
 * the subscription is always re-read from Stripe and copied whole.
 */
export async function handleWebhook(db: PrismaClient, rawBody: string, signature: string, stripe = stripeClient()) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim()
  if (!secret) throw new HttpError(503, "STRIPE_WEBHOOK_SECRET is missing.")
  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, secret)
  } catch {
    throw new HttpError(400, "Invalid Stripe signature.")
  }
  let subscriptionId: string | null = null
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session
    subscriptionId = idOf(session.subscription)
    const customerId = idOf(session.customer)
    if (session.client_reference_id && customerId) {
      await db.user.updateMany({
        where: { id: session.client_reference_id, stripeCustomerId: null },
        data: { stripeCustomerId: customerId },
      })
    }
  } else if (SUBSCRIPTION_EVENTS.has(event.type)) {
    subscriptionId = (event.data.object as Stripe.Subscription).id
  } else if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
    const invoice = event.data.object as Stripe.Invoice
    subscriptionId = idOf(invoice.parent?.subscription_details?.subscription ?? null)
  } else {
    return { type: event.type, handled: false }
  }
  if (!subscriptionId) return { type: event.type, handled: false }
  const subscription = await stripe.subscriptions.retrieve(subscriptionId)
  await syncSubscription(db, subscription)
  return { type: event.type, handled: true }
}
