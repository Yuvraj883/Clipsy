import type { Metadata } from "next"
import Link from "next/link"

import { LegalPage } from "@/components/legal-page"
import { PRICING, SITE_NAME, SUPPORT_EMAIL } from "@/lib/site"

export const metadata: Metadata = {
  title: `Terms of Service · ${SITE_NAME}`,
  description: `The terms for using ${SITE_NAME}.`,
}

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro={
        <p>
          These terms are an agreement between you and {SITE_NAME}. By creating an account or using the service you accept them. If you don&apos;t
          agree, please don&apos;t use {SITE_NAME}.
        </p>
      }
      sections={[
        {
          title: "The service",
          body: (
            <p>
              {SITE_NAME} finds highlights in videos you provide, renders them as vertical reels with captions, and can publish them to accounts you
              connect. Features can change as we improve the product.
            </p>
          ),
        },
        {
          title: "Your account",
          body: (
            <p>
              You must be at least 13 and old enough to use the platforms you connect. Keep your login secure; you&apos;re responsible for activity
              on your account.
            </p>
          ),
        },
        {
          title: "Your content and rights",
          body: (
            <>
              <p>
                You may only process videos you own or have permission to use and republish. Links you paste must point to videos on your own
                connected channel. You keep ownership of your content.
              </p>
              <p>
                You give {SITE_NAME} a limited licence to store, process and transmit your content only to provide the service to you, including
                publishing reels you approve.
              </p>
            </>
          ),
        },
        {
          title: "Acceptable use",
          body: (
            <ul>
              <li>No content that infringes someone else&apos;s rights, or that is illegal, hateful, sexually exploitative or harassing.</li>
              <li>No attempts to bypass DRM, access controls, plan limits or rate limits.</li>
              <li>No reselling, scraping or overloading the service.</li>
              <li>Follow the rules of each platform you publish to.</li>
            </ul>
          ),
        },
        {
          title: "Third-party platforms",
          body: (
            <p>
              Publishing to YouTube uses YouTube API Services; by connecting YouTube you agree to the{" "}
              <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube Terms of Service</a>. Instagram and Facebook
              publishing is subject to Meta&apos;s terms. We aren&apos;t responsible for how those platforms treat your posts, and a platform may
              change or withdraw its API at any time.
            </p>
          ),
        },
        {
          title: "Plans, billing and cancellation",
          body: (
            <>
              <p>
                The Free plan includes {PRICING.freeVideos} free video ({PRICING.freeReels} reel and up to {PRICING.freeSourceMinutes} minutes of source video in total). Pro costs ₹{PRICING.proMonthlyInr.toLocaleString("en-IN")} (${PRICING.proMonthlyUsd}) per month, billed in advance through PayU,
                and includes {PRICING.proSourceMinutes} minutes of source video per billing period. Unused minutes don&apos;t roll over. Prices
                are shown on the <Link href="/pricing">pricing page</Link> and may change with 30 days&apos; notice.
              </p>
              <p>
                You can cancel any time; Pro stays active until the end of the period you paid for. Payments are non-refundable except where the
                law requires otherwise.
              </p>
            </>
          ),
        },
        {
          title: "AI output",
          body: (
            <p>
              Highlights, titles, descriptions and scores are generated automatically and can be wrong. Review every reel before you publish it.
              Scores explain why a moment was picked; they don&apos;t predict or guarantee views, reach or revenue.
            </p>
          ),
        },
        {
          title: "Suspension and termination",
          body: (
            <p>
              You can delete your account at any time. We may suspend or close accounts that break these terms or put the service or others at
              risk, and will tell you why when we can.
            </p>
          ),
        },
        {
          title: "Disclaimers and liability",
          body: (
            <p>
              The service is provided &quot;as is&quot;. To the extent the law allows, {SITE_NAME} is not liable for indirect or consequential
              losses, and our total liability is limited to what you paid us in the 12 months before the claim.
            </p>
          ),
        },
        {
          title: "Changes and contact",
          body: (
            <p>
              We may update these terms and will post the new version here with a new date; material changes will be emailed. Questions:{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
            </p>
          ),
        },
      ]}
    />
  )
}
