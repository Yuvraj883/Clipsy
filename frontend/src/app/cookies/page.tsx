import type { Metadata } from "next"
import Link from "next/link"

import { LegalPage } from "@/components/legal-page"
import { SITE_NAME, SUPPORT_EMAIL } from "@/lib/site"

export const metadata: Metadata = {
  title: `Cookie Policy · ${SITE_NAME}`,
  description: `How ${SITE_NAME} uses essential cookies and local browser storage.`,
}

export default function CookiesPage() {
  return (
    <LegalPage
      title="Cookie Policy"
      intro={
        <p>
          {SITE_NAME} keeps cookies and browser storage minimal. We use only what is needed to keep you signed in, remember your theme preference,
          and process subscriptions. We do not use advertising or cross-site tracking cookies.
        </p>
      }
      sections={[
        {
          title: "Essential cookies we set",
          body: (
            <ul>
              <li>
                <strong>Session cookie:</strong> an HTTP-only, HMAC-signed cookie that keeps you signed in to your {SITE_NAME} studio across
                page loads and expires automatically after 7 days or when you log out.
              </li>
              <li>
                <strong>OAuth state cookie:</strong> a short-lived signed cookie used solely during Google or Meta sign-in / channel connection to
                prevent cross-site request forgery.
              </li>
            </ul>
          ),
        },
        {
          title: "Local storage preferences",
          body: (
            <p>
              We store your Light/Dark appearance choice locally in your browser via <code>localStorage</code> so the interface loads in your
              preferred theme without flashing. This value never leaves your device.
            </p>
          ),
        },
        {
          title: "Third-party cookies",
          body: (
            <p>
              When you visit Stripe Checkout or the Stripe Billing Portal to subscribe or manage a paid plan, Stripe may set its own strictly
              necessary fraud-prevention and payment cookies under Stripe&apos;s privacy policy. When you click through to connect YouTube,
              Instagram, or Facebook, those providers govern their own sign-in pages.
            </p>
          ),
        },
        {
          title: "Managing cookies",
          body: (
            <p>
              You can clear or block cookies in your browser settings at any time. Blocking the essential session cookie will prevent signing in to
              your account. For more on how we handle personal data, read our <Link href="/privacy">Privacy Policy</Link> or email{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
            </p>
          ),
        },
      ]}
    />
  )
}
