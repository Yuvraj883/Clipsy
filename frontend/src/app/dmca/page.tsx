import type { Metadata } from "next"
import Link from "next/link"

import { LegalPage } from "@/components/legal-page"
import { SITE_NAME, SUPPORT_EMAIL } from "@/lib/site"

export const metadata: Metadata = {
  title: `Copyright & DMCA Policy · ${SITE_NAME}`,
  description: `Copyright ownership requirements and DMCA takedown procedure for ${SITE_NAME}.`,
}

export default function DmcaPage() {
  return (
    <LegalPage
      title="Copyright & DMCA Policy"
      intro={
        <p>
          {SITE_NAME} is built for creators turning their own long-form videos, streams, and licensed recordings into short clips. Respecting
          copyright is a condition of using the service.
        </p>
      }
      sections={[
        {
          title: "Rights attestation & allowed sources",
          body: (
            <ul>
              <li>You may upload or link only videos that you created, own, or hold explicit written permission to clip and republish.</li>
              <li>Before downloading or uploading any video, you must confirm ownership or reuse rights in the app.</li>
              <li>
                {SITE_NAME} does not bypass DRM, paywalls, age gates, private-video restrictions, or platform access controls.
              </li>
            </ul>
          ),
        },
        {
          title: "Submitting a DMCA takedown notice",
          body: (
            <>
              <p>
                If you believe material processed or stored on {SITE_NAME} infringes your copyright, send a written notice to{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> with all of the following (per 17 U.S.C. § 512(c)(3)):
              </p>
              <ul>
                <li>Your physical or electronic signature as the copyright owner or authorized agent.</li>
                <li>Identification of the copyrighted work claimed to have been infringed.</li>
                <li>Identification of the material to be removed and sufficient information for us to locate it.</li>
                <li>Your name, mailing address, telephone number, and email address.</li>
                <li>
                  A statement that you have a good-faith belief that the disputed use is not authorized by the copyright owner, its agent, or the law.
                </li>
                <li>
                  A statement, under penalty of perjury, that the information in your notice is accurate and that you are authorized to act on behalf
                  of the copyright owner.
                </li>
              </ul>
            </>
          ),
        },
        {
          title: "Counter-notification",
          body: (
            <p>
              If your content was removed by mistake or misidentification, you may reply to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>{" "}
              with your signature, identification of the removed material, your contact details, a statement under penalty of perjury that removal was
              a mistake, and consent to jurisdiction as required by 17 U.S.C. § 512(g)(3).
            </p>
          ),
        },
        {
          title: "Repeat infringers",
          body: (
            <p>
              In accordance with the DMCA and our <Link href="/terms">Terms of Service</Link>, {SITE_NAME} will suspend or terminate accounts that
              repeatedly infringe third-party copyrights or attempt to circumvent access controls.
            </p>
          ),
        },
      ]}
    />
  )
}
