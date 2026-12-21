import type { StyleProfile } from "@/lib/styles/profile"

export type AssetKind = "sample" | "reference" | "logo" | "overlay" | "font"

export type StyleAssetView = {
  id: string
  kind: AssetKind
  filename: string
  contentType: string
  sizeBytes: number
  durationSec: number
  width: number
  height: number
  fontFamily: string
  url: string
}

export type StyleView = {
  id: string
  name: string
  isDefault: boolean
  status: "draft" | "analyzing" | "ready" | "failed"
  error: string
  notes: string
  analyzedAt: string | null
  createdAt: string
  updatedAt: string
  profile: StyleProfile
  assets: StyleAssetView[]
}
