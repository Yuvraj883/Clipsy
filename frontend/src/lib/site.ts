/** Shared by the auth gate (server) and the shell (client): keep this file dependency-free. */

export const SITE_NAME = "Cleepsy"

/** Marketing and legal pages: Google and Meta reviewers must reach these without an account. */
export const MARKETING_PATHS = new Set(["/welcome", "/pricing", "/terms", "/privacy", "/cookies", "/dmca", "/data-deletion"])

/** Shown on the legal pages. Set NEXT_PUBLIC_SUPPORT_EMAIL before you apply for Google or Meta review. */
export const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@your-domain.com"

/** Last edit of the terms and privacy pages. */
export const LEGAL_UPDATED = "December 13, 2026"

export const PRICING = {
  proMonthlyUsd: 20,
  proMonthlyInr: 1799,
  proSourceMinutes: 300,
  freeVideos: 1,
  freeReels: 1,
  /** Lifetime source minutes on Free, so trying it out can't run up transcription and AI costs. */
  freeSourceMinutes: 60,
} as const
