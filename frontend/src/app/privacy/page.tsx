import type { Metadata } from "next"

import { LegalPage } from "@/components/legal-page"
import { SITE_NAME, SUPPORT_EMAIL } from "@/lib/site"

export const metadata: Metadata = {
  title: `Privacy Policy · ${SITE_NAME}`,
  description: `How ${SITE_NAME} collects, uses and protects your data.`,
}

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro={
        <p>
          {SITE_NAME} turns videos you own into short vertical reels and, when you ask it to, posts them to the platforms you connect. This
          policy explains what we collect, why, who we share it with, and how to delete it.
        </p>
      }
      sections={[
        {
          title: "What we collect",
          body: (
            <ul>
              <li><strong>Account details:</strong> your name, email address and profile picture from the sign-in provider you choose.</li>
              <li><strong>Videos you give us:</strong> files you upload, or videos fetched from links you paste to your own connected channel.</li>
              <li><strong>Derived data:</strong> transcripts, the moments we pick, scores, titles, descriptions and the rendered reels.</li>
              <li><strong>Connected accounts:</strong> access tokens for YouTube, Instagram or Facebook, plus your channel or page name and ID.</li>
              <li><strong>Billing:</strong> your plan, subscription status and usage. Payment details are handled by PayU; we never see or store your full card number.</li>
              <li><strong>Technical data:</strong> IP address, browser type and error logs, kept to run and secure the service.</li>
            </ul>
          ),
        },
        {
          title: "How we use it",
          body: (
            <ul>
              <li>To find highlights, render reels with captions, and show them to you for review.</li>
              <li>To post a reel to a platform you connected, only after you approve it.</li>
              <li>To bill your subscription and enforce plan limits.</li>
              <li>To keep the service secure, fix problems and answer support requests.</li>
            </ul>
          ),
        },
        {
          title: "Google and YouTube data",
          body: (
            <>
              <p>
                When you connect YouTube, {SITE_NAME} uses YouTube API Services to read your channel name and ID, check that a pasted video belongs
                to your channel, and upload reels you approve. By connecting YouTube you agree to the{" "}
                <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube Terms of Service</a>, and Google&apos;s handling
                of your data is covered by the{" "}
                <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google Privacy Policy</a>.
              </p>
              <p>
                {SITE_NAME}&apos;s use and transfer of information received from Google APIs adheres to the{" "}
                <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
                  Google API Services User Data Policy
                </a>
                , including the Limited Use requirements. We do not sell Google user data, use it for advertising, or use it to train AI models.
              </p>
              <p>
                You can revoke {SITE_NAME}&apos;s access at any time from{" "}
                <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">Google security settings</a> or by
                disconnecting YouTube in {SITE_NAME}.
              </p>
            </>
          ),
        },
        {
          title: "Instagram and Facebook data",
          body: (
            <p>
              When you connect Instagram or Facebook, we store the access tokens Meta gives us and use them only to publish reels you approve to
              the account or page you chose, and to show you whether a post succeeded. You can remove access in Meta&apos;s Business Integrations
              settings or by disconnecting in {SITE_NAME}.
            </p>
          ),
        },
        {
          title: "Who we share it with",
          body: (
            <>
              <p>We do not sell your personal data. We share it only with providers that run the service for us:</p>
              <ul>
                <li><strong>Groq</strong> (and optional configured AI providers): audio for cloud Whisper transcription and transcript text to pick moments and write titles.</li>
                <li><strong>Cloud hosting and storage</strong> (for example Vercel, container hosting, Neon Postgres and Vercel Blob/S3): to run the app, database and file storage.</li>
                <li><strong>PayU:</strong> payments and invoices.</li>
                <li><strong>YouTube, Instagram, Facebook:</strong> the reels and text you choose to publish.</li>
              </ul>
              <p>We may also disclose data when the law requires it.</p>
            </>
          ),
        },
        {
          title: "How long we keep it",
          body: (
            <ul>
              <li>Source videos are deleted within 24 hours after processing finishes.</li>
              <li>Rendered reels are kept for 30 days, or until you delete them.</li>
              <li>Transcripts and clip details stay until you delete the video or your account.</li>
              <li>Billing records are kept as long as tax law requires.</li>
            </ul>
          ),
        },
        {
          title: "Your choices and rights",
          body: (
            <p>
              You can delete any video or reel in the app, disconnect any platform, and delete your account, which removes your videos, transcripts,
              reels and tokens within 30 days. Depending on where you live you may also have the right to access, correct or export your data. Email{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and we&apos;ll help.
            </p>
          ),
        },
        {
          title: "Security",
          body: (
            <p>
              Platform tokens are encrypted at rest, traffic is encrypted in transit, and access to production systems is limited. No system is
              perfectly secure; if a breach affects your data we will tell you promptly.
            </p>
          ),
        },
        {
          title: "Children",
          body: <p>{SITE_NAME} is not meant for anyone under 13, or under the minimum age to use YouTube, Instagram or Facebook where you live.</p>,
        },
        {
          title: "Changes and contact",
          body: (
            <p>
              We will post changes here and update the date above; significant changes will also be emailed. Questions:{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
            </p>
          ),
        },
      ]}
    />
  )
}
