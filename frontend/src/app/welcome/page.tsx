import type { Metadata } from "next"

import { LandingPage } from "@/components/pages/landing"
import { SITE_NAME } from "@/lib/site"

export const metadata: Metadata = {
  title: `${SITE_NAME} — AI Shorts studio for long videos & streams`,
  description:
    "Turn long gameplay, podcasts, commentary, reactions, and livestreams into 1080×1920 YouTube Shorts with Whisper transcription, explainable AI ranking, custom caption styles, and safe publishing.",
}

export default function WelcomePage() {
  return <LandingPage />
}

