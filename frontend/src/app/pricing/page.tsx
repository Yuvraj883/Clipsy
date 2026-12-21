import type { Metadata } from "next"
import Link from "next/link"
import { Check, Clock } from "lucide-react"

import { buttonVariants } from "@/components/ui/button"
import { PRICING, SITE_NAME } from "@/lib/site"

export const metadata: Metadata = {
  title: `Pricing · ${SITE_NAME}`,
  description: `Start free with one reel. ${SITE_NAME} Pro is $${PRICING.proMonthlyUsd}/month.`,
}

type Feature = { text: string; soon?: boolean }

const plans: { name: string; price: string; cadence: string; blurb: string; cta: string; href: string; featured?: boolean; features: Feature[] }[] = [
  {
    name: "Free",
    price: "$0",
    cadence: "forever",
    blurb: "See what Cleepsy finds in your footage.",
    cta: "Make your first reel",
    href: "/create",
    features: [
      { text: `${PRICING.freeVideos} free video (${PRICING.freeReels} vertical reel, on us)` },
      { text: `Up to ${PRICING.freeSourceMinutes} minutes of source video` },
      { text: "Paste a link to your own YouTube video, or upload a file" },
      { text: "AI picks the moments and explains why" },
      { text: "1080×1920 with burned-in captions" },
      { text: "Download the MP4" },
    ],
  },
  {
    name: "Pro",
    price: `$${PRICING.proMonthlyUsd}`,
    cadence: "per month",
    blurb: "For creators who stream or upload every week.",
    cta: "Go Pro",
    href: "/billing",
    featured: true,
    features: [
      { text: `${PRICING.proSourceMinutes} minutes of source video every month (about 10 long sessions)` },
      { text: "Unlimited reels from those minutes" },
      { text: "Post straight to YouTube Shorts" },
      { text: "Instagram Reels and Facebook Reels: download now, direct posting soon", soon: true },
      { text: "Schedule posts" },
      { text: "Cancel any time" },
    ],
  },
]

const faqs = [
  {
    q: "What counts toward the monthly minutes?",
    a: "The length of each source video you process. A 45-minute stream uses 45 minutes, however many reels come out of it. Unused minutes don't roll over.",
  },
  {
    q: "Can I paste any YouTube link?",
    a: "Links must point to a video on the YouTube channel you've connected, so you only cut footage you own. For anything else you have the rights to, upload the file.",
  },
  {
    q: "Do you post without asking?",
    a: "No. Every reel waits for your approval, and new uploads default to private until you choose otherwise.",
  },
  {
    q: "Are the scores a promise of views?",
    a: "No. Scores explain why a moment was picked. How a reel performs is up to the platform and your audience.",
  },
]

export default function PricingPage() {
  return (
    <div className="space-y-20">
      <section className="mx-auto max-w-2xl text-center">
        <p className="text-sm font-medium text-muted-foreground">Pricing</p>
        <h1 className="mt-2 font-display text-4xl font-bold md:text-5xl">Your best moments, cut and ready to post.</h1>
        <p className="mt-4 text-lg text-muted-foreground">
          Paste a link to your video. {SITE_NAME} finds the highlights, makes vertical reels with captions, and posts them where you choose.
        </p>
      </section>

      <section className="grid gap-5 md:grid-cols-2">
        {plans.map((plan) => (
          <div
            key={plan.name}
            className={`relative flex flex-col border p-7 ${
              plan.featured ? "border-foreground bg-card" : "border-border bg-card"
            }`}
          >
            {plan.featured && (
              <span className="absolute -top-3 left-7 border border-foreground/20 bg-primary px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.08em] text-primary-foreground uppercase">
                Most popular
              </span>
            )}
            <h2 className="font-mono text-xs font-semibold tracking-[0.08em] uppercase">{plan.name}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{plan.blurb}</p>
            <p className="mt-6 flex items-baseline gap-2">
              <span className="font-display text-5xl font-bold tabular-nums">{plan.price}</span>
              <span className="text-muted-foreground">{plan.cadence}</span>
            </p>
            <ul className="mt-6 flex-1 space-y-3">
              {plan.features.map((feature) => (
                <li key={feature.text} className="flex gap-3 text-sm">
                  <span
                    className={`mt-0.5 flex size-5 shrink-0 items-center justify-center ${
                      feature.soon ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground"
                    }`}
                  >
                    {feature.soon ? <Clock className="size-3" /> : <Check className="size-3" />}
                  </span>
                  {feature.text}
                </li>
              ))}
            </ul>
            <Link
              href={plan.href}
              className={`mt-8 w-full ${buttonVariants({ size: "lg", variant: plan.featured ? "default" : "outline" })}`}
            >
              {plan.cta}
            </Link>
          </div>
        ))}
      </section>

      <section className="mx-auto max-w-2xl">
        <h2 className="font-display text-2xl font-semibold">Questions</h2>
        <dl className="mt-6 divide-y divide-border">
          {faqs.map((faq) => (
            <div key={faq.q} className="py-5">
              <dt className="font-medium">{faq.q}</dt>
              <dd className="mt-2 text-sm leading-relaxed text-muted-foreground">{faq.a}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}
