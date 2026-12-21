import { statfsSync } from "node:fs"
import { mkdir, readdir, rm, stat } from "node:fs/promises"
import path from "node:path"

import { HARD_MIN_FREE_BYTES } from "../constants"

export function resolveStorageDir(settingsDir: string, envDir: string | undefined, cwd = process.cwd()): string {
  const raw = settingsDir.trim() || envDir?.trim() || path.join(cwd, "data", "library")
  return path.resolve(raw)
}

export function freeBytes(target: string): number {
  const stats = statfsSync(target)
  return Number(stats.bavail) * Number(stats.bsize)
}

export function diskStatus(target: string, warnGb: number) {
  const free = freeBytes(target)
  const warnBytes = Math.max(1, warnGb) * 1024 ** 3
  return {
    freeBytes: free,
    warn: free < warnBytes,
    blocked: free < HARD_MIN_FREE_BYTES,
    warnBytes,
    path: target,
  }
}

export async function ensureStorage(root: string) {
  for (const name of ["sources", "clips", "tmp", "cache"]) {
    await mkdir(path.join(root, name), { recursive: true })
  }
  return {
    root,
    sources: path.join(root, "sources"),
    clips: path.join(root, "clips"),
    tmp: path.join(root, "tmp"),
    /** Worker-side copies of objects fetched from remote storage. */
    cache: path.join(root, "cache"),
  }
}

export function assertInside(root: string, target: string) {
  const resolvedRoot = path.resolve(root)
  const resolved = path.resolve(target)
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    throw new Error("Refusing to touch a path outside the storage directory.")
  }
  return resolved
}

export async function removeIfInside(root: string, target: string) {
  if (!target) return false
  const resolved = assertInside(root, target)
  await rm(resolved, { force: true })
  return true
}

export async function cleanTemp(root: string, olderThanMs = 60 * 60 * 1000, folder: "tmp" | "cache" = "tmp") {
  const tmp = path.join(root, folder)
  let removed = 0
  let names: string[] = []
  try {
    names = await readdir(tmp)
  } catch {
    return 0
  }
  const cutoff = Date.now() - olderThanMs
  for (const name of names) {
    const full = path.join(tmp, name)
    const info = await stat(full).catch(() => null)
    if (!info) continue
    if (info.mtimeMs <= cutoff) {
      await rm(full, { recursive: true, force: true })
      removed += 1
    }
  }
  return removed
}
