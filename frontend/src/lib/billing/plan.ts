import type { PrismaClient, User } from "@prisma/client"

import { verifyInviteCode } from "../auth/invite"
import { HttpError, PermanentError } from "../http"
import { PRICING } from "../site"
import { payuEnabled, payuProAmountInr } from "./payu"

/**
 * Plans and the usage ledger.
 *
 * - free: PRICING.freeVideos video, PRICING.freeReels rendered reel(s), and PRICING.freeSourceMinutes source minutes, lifetime.
 * - pro: PRICING.proSourceMinutes source minutes per Stripe billing period, unlimited videos and reels.
 * - unlimited: admins, users unlocked with a hack code, and local development when billing/enforcement is off.
 *
 * Source minutes are charged once per video when the worker has measured it
 * (rounded up to whole minutes); a reel is charged when its first render starts.
 * Both are refunded if the job fails for good.
 */
export type Plan = "free" | "pro" | "unlimited"
export type PlanUser = Pick<
  User,
  "id" | "role" | "subscriptionStatus" | "stripeSubscriptionId" | "currentPeriodStart" | "currentPeriodEnd"
>

export const DEFAULT_HACK_CODE = "SRJDBY"
export const HACK_UNLIMITED_STATUS = "unlimited"

export function configuredHackCode(env: NodeJS.ProcessEnv = process.env): string {
  return (env.HACK_CODE || DEFAULT_HACK_CODE).trim().toUpperCase()
}

export function verifyHackCode(given: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  return verifyInviteCode(given, configuredHackCode(env))
}

export function stripeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.STRIPE_SECRET_KEY?.trim())
}

export function billingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return stripeEnabled(env) || payuEnabled(env)
}

export function activePaymentProvider(env: NodeJS.ProcessEnv = process.env): "payu" | "stripe" | null {
  const preferred = env.PAYMENT_PROVIDER?.trim().toLowerCase()
  if (preferred === "payu" && payuEnabled(env)) return "payu"
  if (preferred === "stripe" && stripeEnabled(env)) return "stripe"
  if (payuEnabled(env)) return "payu"
  if (stripeEnabled(env)) return "stripe"
  return null
}

export function planEnforcementEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return billingEnabled(env) || env.NODE_ENV === "production" || env.ENFORCE_FREE_LIMIT?.trim().toLowerCase() === "true"
}

export function effectivePlan(user: PlanUser, now = new Date(), env: NodeJS.ProcessEnv = process.env): Plan {
  if (user.role === "admin" || user.subscriptionStatus === HACK_UNLIMITED_STATUS) return "unlimited"
  if (!planEnforcementEnabled(env)) return "unlimited"
  if (user.subscriptionStatus === "active" || user.subscriptionStatus === "trialing") {
    // Non-Stripe 30-day passes (e.g. PayU) expire automatically at currentPeriodEnd.
    if (!user.stripeSubscriptionId && user.currentPeriodEnd && user.currentPeriodEnd <= now) return "free"
    return "pro"
  }
  // A failed renewal keeps Pro until the period that was paid for runs out.
  if (user.subscriptionStatus === "past_due" && user.currentPeriodEnd && user.currentPeriodEnd > now) return "pro"
  return "free"
}

export function minutesFor(durationSec: number): number {
  return Math.max(1, Math.ceil(Math.max(0, durationSec) / 60))
}

const PLAN_FIELDS = {
  id: true,
  role: true,
  subscriptionStatus: true,
  stripeSubscriptionId: true,
  currentPeriodStart: true,
  currentPeriodEnd: true,
} as const

async function planUser(db: PrismaClient, userId: string): Promise<PlanUser> {
  return db.user.findUniqueOrThrow({ where: { id: userId }, select: PLAN_FIELDS })
}

export async function usageSummary(db: PrismaClient, userId: string, now = new Date()) {
  const user = await planUser(db, userId)
  const plan = effectivePlan(user, now)
  const minutesWhere =
    plan === "pro"
      ? { userId, kind: "source_minutes", plan: "pro", createdAt: { gte: user.currentPeriodStart ?? new Date(0) } }
      : { userId, kind: "source_minutes", plan }
  const [minutes, reels, chargedFreeSources, inFlightSources, totalVideos] = await Promise.all([
    db.usageEvent.aggregate({ where: minutesWhere, _sum: { amount: true } }),
    db.usageEvent.count({ where: { userId, kind: "reel", plan } }),
    plan === "free"
      ? db.usageEvent.findMany({ where: { userId, kind: "source_minutes", plan: "free" }, select: { sourceVideoId: true } })
      : Promise.resolve([]),
    plan === "free"
      ? db.sourceVideo.findMany({
          where: { userId, status: { in: ["uploading", "imported", "downloading", "processing"] } },
          select: { id: true },
        })
      : Promise.resolve([]),
    plan === "free" ? Promise.resolve(0) : db.sourceVideo.count({ where: { userId, status: { not: "failed" } } }),
  ])
  const chargedIds = new Set(chargedFreeSources.map((row) => row.sourceVideoId).filter(Boolean))
  const unbilledInFlight = inFlightSources.filter((row) => !chargedIds.has(row.id)).length
  const videosUsed = plan === "free" ? chargedIds.size + unbilledInFlight : totalVideos
  const videoLimit = plan === "free" ? PRICING.freeVideos : null
  const minutesUsed = minutes._sum.amount ?? 0
  const minuteLimit = plan === "pro" ? PRICING.proSourceMinutes : plan === "free" ? PRICING.freeSourceMinutes : null
  const reelLimit = plan === "free" ? PRICING.freeReels : null
  return {
    plan,
    billingEnabled: billingEnabled(),
    paymentProvider: activePaymentProvider(),
    proAmountInr: payuProAmountInr(),
    subscription: {
      status: user.subscriptionStatus,
      periodStart: plan === "pro" ? user.currentPeriodStart : null,
      periodEnd: plan === "pro" ? user.currentPeriodEnd : null,
    },
    videos: {
      used: videosUsed,
      limit: videoLimit,
      remaining: videoLimit === null ? null : Math.max(0, videoLimit - videosUsed),
    },
    sourceMinutes: {
      used: minutesUsed,
      limit: minuteLimit,
      remaining: minuteLimit === null ? null : Math.max(0, minuteLimit - minutesUsed),
    },
    reels: {
      used: reels,
      limit: reelLimit,
      remaining: reelLimit === null ? null : Math.max(0, reelLimit - reels),
    },
  }
}

export type UsageSummary = Awaited<ReturnType<typeof usageSummary>>

function outOfMinutes(summary: UsageSummary) {
  return summary.plan === "pro"
    ? `You've used all ${summary.sourceMinutes.limit} minutes for this billing period. They reset on your renewal date.`
    : `The free plan includes ${summary.sourceMinutes.limit} minutes of source video, and they're used up. Upgrade to Pro for ${PRICING.proSourceMinutes} minutes a month, or apply a hack code for unlimited access.`
}

function outOfVideos() {
  return `You've used your ${PRICING.freeVideos} free video. Upgrade to Pro or apply a hack code for unlimited access.`
}

/** Route check before queueing a new source: 402 when free video limit or minutes are spent. */
export async function assertCanStartSource(db: PrismaClient, userId: string) {
  const summary = await usageSummary(db, userId)
  if (summary.videos.remaining !== null && summary.videos.remaining <= 0) {
    throw new HttpError(402, outOfVideos())
  }
  if (summary.sourceMinutes.remaining !== null && summary.sourceMinutes.remaining <= 0) {
    throw new HttpError(402, outOfMinutes(summary))
  }
  return summary
}

/** Worker check once the length is known, before spending a download on it. */
export async function assertSourceFits(db: PrismaClient, userId: string, durationSec: number) {
  const summary = await usageSummary(db, userId)
  const remaining = summary.sourceMinutes.remaining
  const needed = minutesFor(durationSec)
  if (remaining === null || needed <= remaining) return { needed, summary }
  if (remaining <= 0) throw new PermanentError(outOfMinutes(summary))
  throw new PermanentError(
    `This video is ${needed} minutes long and you have ${Math.floor(remaining)} minutes left` +
      (summary.plan === "pro" ? " this billing period." : ` on the free plan. Pro includes ${PRICING.proSourceMinutes} minutes a month.`),
  )
}

const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const

/**
 * Charges a video's minutes once (retries find the existing row). A per-user
 * advisory lock keeps two jobs from spending the same remaining minutes.
 */
export async function chargeSourceMinutes(db: PrismaClient, userId: string, sourceVideoId: string, durationSec: number) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`usage:${userId}`}))`
    const existing = await tx.usageEvent.findUnique({ where: { kind_sourceVideoId: { kind: "source_minutes", sourceVideoId } } })
    if (existing) return existing
    const { needed, summary } = await assertSourceFits(tx as unknown as PrismaClient, userId, durationSec)
    return tx.usageEvent.create({
      data: { userId, kind: "source_minutes", amount: needed, plan: summary.plan, sourceVideoId },
    })
  }, TX_OPTIONS)
}

/** Whether a clip may be rendered: already paid for, or reels left. */
export async function canRenderReel(db: PrismaClient, userId: string, clipId: string) {
  const existing = await db.usageEvent.findUnique({ where: { kind_clipId: { kind: "reel", clipId } } })
  if (existing) return { ok: true as const }
  const summary = await usageSummary(db, userId)
  if (summary.reels.remaining === null || summary.reels.remaining > 0) return { ok: true as const }
  return {
    ok: false as const,
    message: `The free plan includes ${PRICING.freeReels} reel, and it's used. Upgrade to Pro or apply a hack code for unlimited reels.`,
  }
}

/** Charges a reel when its render starts; re-renders of the same clip are free. */
export async function reserveReel(db: PrismaClient, userId: string, clipId: string) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`usage:${userId}`}))`
    const existing = await tx.usageEvent.findUnique({ where: { kind_clipId: { kind: "reel", clipId } } })
    if (existing) return existing
    const summary = await usageSummary(tx as unknown as PrismaClient, userId)
    if (summary.reels.remaining !== null && summary.reels.remaining <= 0) {
      throw new PermanentError(`The free plan includes ${PRICING.freeReels} reel, and it's used. Upgrade to Pro or apply a hack code for unlimited reels.`)
    }
    return tx.usageEvent.create({ data: { userId, kind: "reel", amount: 1, plan: summary.plan, clipId } })
  }, TX_OPTIONS)
}

/** Gives the charge back when a job fails for good. */
export async function refundUsage(db: PrismaClient, where: { sourceVideoId?: string; clipId?: string }) {
  if (where.sourceVideoId) await db.usageEvent.deleteMany({ where: { kind: "source_minutes", sourceVideoId: where.sourceVideoId } })
  if (where.clipId) await db.usageEvent.deleteMany({ where: { kind: "reel", clipId: where.clipId } })
}

/** How many of a video's candidate clips to render right away. */
export async function autoRenderCount(db: PrismaClient, userId: string, candidates: number) {
  const summary = await usageSummary(db, userId)
  return summary.reels.remaining === null ? candidates : Math.min(candidates, summary.reels.remaining)
}
