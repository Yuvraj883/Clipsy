import type { Metadata } from "next"
import Link from "next/link"

import { LegalPage } from "@/components/legal-page"
import { SITE_NAME, SUPPORT_EMAIL } from "@/lib/site"

export const metadata: Metadata = {
  title: `Data Deletion Instructions · ${SITE_NAME}`,
  description: `How to remove clips, disconnect social platforms, and delete your ${SITE_NAME} account data.`,
}

export default function DataDeletionPage() {
  return (
    <LegalPage
      title="Data Deletion Instructions"
      intro={
        <p>
          You control your videos, clips, transcripts, and connected platform permissions inside {SITE_NAME}. Follow these steps to remove specific
          items, revoke platform access, or request permanent deletion of your account.
        </p>
      }
      sections={[
        {
          title: "Delete individual clips and source files",
          body: (
            <ul>
              <li>Open <strong>Library</strong> and click <strong>Delete</strong> on any generated reel to delete the rendered file and clip record immediately.</li>
              <li>Source videos are automatically purged within 24 hours after processing completes.</li>
            </ul>
          ),
        },
        {
          title: "Disconnect YouTube, Instagram, or Facebook",
          body: (
            <>
              <p>
                Open <strong>Publishing</strong> in {SITE_NAME} and click <strong>Disconnect</strong> to immediately remove our stored OAuth access and
                refresh tokens.
              </p>
              <p>
                You can also revoke permissions directly from{" "}
                <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">Google Account Permissions</a> or{" "}
                <a href="https://www.facebook.com/settings?tab=business_tools" target="_blank" rel="noreferrer">Meta Business Integrations</a>.
              </p>
            </>
          ),
        },
        {
          title: "Delete your entire account",
          body: (
            <p>
              To permanently delete your account, profile details, transcripts, rendered reels, and any remaining tokens, email{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from the email address on your account with the subject line{" "}
              <strong>Delete my {SITE_NAME} account</strong>. We will confirm and complete deletion within 30 days (excluding billing records we are
              legally required to retain). See our <Link href="/privacy">Privacy Policy</Link> for full details.
            </p>
          ),
        },
      ]}
    />
  )
}
