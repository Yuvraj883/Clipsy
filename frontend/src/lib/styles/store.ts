import { existsSync } from "node:fs"
import { copyFile, mkdir, rm } from "node:fs/promises"
import path from "node:path"

import type { PrismaClient, Style, StyleAsset } from "@prisma/client"

import { HttpError } from "../http"
import type { BlobStore } from "../storage/blob"
import { DEFAULT_PRESET_ID, findCreatorPreset } from "./presets"
import { parseProfile, sanitizeProfile, type StyleProfile } from "./profile"

export const MAX_STYLES_PER_USER = 20

export const ASSET_KINDS = ["sample", "reference", "logo", "overlay", "font"] as const
export type AssetKind = (typeof ASSET_KINDS)[number]

const MB = 1024 * 1024

/** What each kind of file may be, how big, and how many a style keeps. */
export const ASSET_RULES: Record<AssetKind, { exts: string[]; maxBytes: number; maxCount: number; label: string }> = {
  sample: { exts: ["mp4", "mov", "webm", "mkv", "m4v"], maxBytes: 300 * MB, maxCount: 3, label: "Sample Short" },
  reference: { exts: ["png", "jpg", "jpeg", "webp"], maxBytes: 15 * MB, maxCount: 6, label: "Reference image" },
  logo: { exts: ["png", "webp", "jpg", "jpeg"], maxBytes: 10 * MB, maxCount: 1, label: "Logo" },
  overlay: { exts: ["png", "webp"], maxBytes: 15 * MB, maxCount: 1, label: "Frame overlay" },
  font: { exts: ["ttf", "otf"], maxBytes: 10 * MB, maxCount: 1, label: "Font" },
}

export const CONTENT_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  ttf: "font/ttf",
  otf: "font/otf",
}

/** Longest sample Short analysed; longer files are refused at upload. */
export const MAX_SAMPLE_SECONDS = 180

export function isAssetKind(value: unknown): value is AssetKind {
  return ASSET_KINDS.includes(value as AssetKind)
}

export function assetExtension(kind: AssetKind, filename: string): string {
  const ext = /\.([a-z0-9]{2,5})$/i.exec(filename)?.[1]?.toLowerCase() || ""
  if (!ASSET_RULES[kind].exts.includes(ext)) {
    throw new HttpError(400, `${ASSET_RULES[kind].label} must be one of: ${ASSET_RULES[kind].exts.join(", ")}.`)
  }
  return ext
}

export type StyleWithAssets = Style & { assets: StyleAsset[] }

export function publicStyle(style: StyleWithAssets) {
  return {
    id: style.id,
    name: style.name,
    isDefault: style.isDefault,
    status: style.status,
    error: style.error,
    notes: style.notes,
    analyzedAt: style.analyzedAt,
    createdAt: style.createdAt,
    updatedAt: style.updatedAt,
    profile: parseProfile(style.profileJson),
    assets: style.assets
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((asset) => ({
        id: asset.id,
        kind: asset.kind,
        filename: asset.filename,
        contentType: asset.contentType,
        sizeBytes: asset.sizeBytes,
        durationSec: asset.durationSec,
        width: asset.width,
        height: asset.height,
        fontFamily: asset.fontFamily,
        url: `/api/media/style-assets/${asset.id}`,
      })),
  }
}

export async function listStyles(db: PrismaClient, userId: string) {
  return db.style.findMany({ where: { userId }, include: { assets: true }, orderBy: { createdAt: "asc" } })
}

/** Seeds the default creator style (Podcast Pop) the first time a user has no styles yet. */
export async function ensureStarterStyle(db: PrismaClient, userId: string) {
  const existing = await listStyles(db, userId)
  if (existing.length > 0) return existing
  const starter = findCreatorPreset(DEFAULT_PRESET_ID)
  if (!starter) return existing
  const created = await db.style.create({
    data: {
      userId,
      name: starter.name,
      isDefault: true,
      status: "ready",
      notes: starter.tagline,
      profileJson: JSON.stringify(starter.profile),
    },
    include: { assets: true },
  })
  return [created]
}

export async function ownedStyle(db: PrismaClient, userId: string, id: string): Promise<StyleWithAssets> {
  const style = await db.style.findFirst({ where: { id, userId }, include: { assets: true } })
  if (!style) throw new HttpError(404, "Style not found.")
  return style
}

export async function createStyle(db: PrismaClient, userId: string, name: string, presetId?: string) {
  const count = await db.style.count({ where: { userId } })
  if (count >= MAX_STYLES_PER_USER) throw new HttpError(400, `You can keep up to ${MAX_STYLES_PER_USER} styles. Delete one first.`)
  const preset = findCreatorPreset(presetId)
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 60) || (preset ? preset.name : `Style ${count + 1}`)
  return db.style.create({
    data: {
      userId,
      name: clean,
      isDefault: count === 0,
      status: preset ? "ready" : "draft",
      notes: preset?.tagline ?? "",
      // A blank style starts from the default creator look, not bare Arial captions.
      profileJson: JSON.stringify(preset ? preset.profile : (findCreatorPreset(DEFAULT_PRESET_ID)?.profile ?? sanitizeProfile({}))),
    },
    include: { assets: true },
  })
}

export async function updateStyle(
  db: PrismaClient,
  userId: string,
  id: string,
  patch: { name?: unknown; profile?: unknown; isDefault?: unknown },
) {
  const style = await ownedStyle(db, userId, id)
  const data: { name?: string; profileJson?: string; isDefault?: boolean } = {}
  if (typeof patch.name === "string") {
    const name = patch.name.replace(/\s+/g, " ").trim().slice(0, 60)
    if (!name) throw new HttpError(400, "A style needs a name.")
    data.name = name
  }
  if (patch.profile !== undefined) {
    const profile = sanitizeProfile(patch.profile, parseProfile(style.profileJson))
    // Asset references must point at this style's own files of the right kind.
    const own = (assetId: string | null, kind: AssetKind) =>
      assetId && style.assets.some((asset) => asset.id === assetId && asset.kind === kind) ? assetId : null
    profile.logoAssetId = own(profile.logoAssetId, "logo")
    profile.overlayAssetId = own(profile.overlayAssetId, "overlay")
    profile.fontAssetId = own(profile.fontAssetId, "font")
    data.profileJson = JSON.stringify(profile)
  }
  if (patch.isDefault === true || patch.isDefault === false) data.isDefault = patch.isDefault
  return db.$transaction(async (tx) => {
    if (data.isDefault) await tx.style.updateMany({ where: { userId, id: { not: id } }, data: { isDefault: false } })
    return tx.style.update({ where: { id }, data, include: { assets: true } })
  }, { maxWait: 10_000, timeout: 20_000 })
}

export async function deleteStyleAndFiles(db: PrismaClient, userId: string, id: string, store: BlobStore) {
  const style = await ownedStyle(db, userId, id)
  await db.style.delete({ where: { id: style.id } })
  await Promise.all(style.assets.map((asset) => store.delete(asset.key).catch(() => undefined)))
  if (style.isDefault) {
    const next = await db.style.findFirst({ where: { userId }, orderBy: { createdAt: "asc" } })
    if (next) await db.style.update({ where: { id: next.id }, data: { isDefault: true } })
  }
}

/** Removes an asset and clears any profile field that pointed at it. */
export async function deleteAsset(db: PrismaClient, userId: string, styleId: string, assetId: string, store: BlobStore) {
  const style = await ownedStyle(db, userId, styleId)
  const asset = style.assets.find((item) => item.id === assetId)
  if (!asset) throw new HttpError(404, "File not found.")
  const profile = parseProfile(style.profileJson)
  if (profile.logoAssetId === assetId) profile.logoAssetId = null
  if (profile.overlayAssetId === assetId) profile.overlayAssetId = null
  if (profile.fontAssetId === assetId) profile.fontAssetId = null
  await db.$transaction([
    db.styleAsset.delete({ where: { id: assetId } }),
    db.style.update({ where: { id: styleId }, data: { profileJson: JSON.stringify(profile) } }),
  ])
  await store.delete(asset.key).catch(() => undefined)
}

/** The style a new video uses: the one picked, else the user's default, else none. */
export async function styleForNewVideo(db: PrismaClient, userId: string, requested: unknown): Promise<string | null> {
  if (requested === "none") return null
  if (typeof requested === "string" && requested) {
    const style = await db.style.findFirst({ where: { id: requested, userId }, select: { id: true } })
    if (!style) throw new HttpError(400, "That style doesn't exist.")
    return style.id
  }
  const fallback = await db.style.findFirst({ where: { userId, isDefault: true }, select: { id: true } })
  return fallback?.id ?? null
}

export type RenderStyle = {
  profile: StyleProfile
  fontFamily?: string
  fontsDir?: string
  overlayPath?: string
  logoPath?: string
  /** Removes the per-render font folder. */
  cleanup: () => Promise<void>
}

/** Fetches a style's files into local paths for one render. */
export async function loadRenderStyle(
  db: PrismaClient,
  styleId: string | null | undefined,
  store: BlobStore,
  dirs: { cache: string; tmp: string },
  renderId: string,
): Promise<RenderStyle | null> {
  if (!styleId) return null
  const style = await db.style.findUnique({ where: { id: styleId }, include: { assets: true } })
  if (!style) return null
  const profile = parseProfile(style.profileJson)
  const find = (id: string | null) => (id ? style.assets.find((asset) => asset.id === id) : undefined)
  const result: RenderStyle = { profile, cleanup: async () => undefined }
  const overlay = find(profile.overlayAssetId)
  if (overlay) result.overlayPath = await store.fetchToFile(overlay.key, dirs.cache)
  const logo = find(profile.logoAssetId)
  if (logo) result.logoPath = await store.fetchToFile(logo.key, dirs.cache)
  const font = find(profile.fontAssetId)
  if (font) {
    // libass scans the whole fontsdir, so give it a folder with just this font.
    const local = await store.fetchToFile(font.key, dirs.cache)
    const fontsDir = path.join(dirs.tmp, `fonts-${renderId}`)
    await mkdir(fontsDir, { recursive: true })
    await copyFile(local, path.join(fontsDir, path.basename(local)))
    result.fontsDir = fontsDir
    result.fontFamily = font.fontFamily || undefined
    result.cleanup = () => rm(fontsDir, { recursive: true, force: true })
  } else if (profile.captions.font.toLowerCase().includes("montserrat")) {
    const bundled = path.join(process.cwd(), "assets", "fonts")
    if (existsSync(path.join(bundled, "Montserrat-ExtraBold.ttf"))) {
      result.fontsDir = bundled
    }
  }
  return result
}
