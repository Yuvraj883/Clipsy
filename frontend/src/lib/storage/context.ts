import type { PrismaClient } from "@prisma/client"

import { getServerSettings } from "../settings/store"
import { blobStore, storageDriver } from "./blob"
import { ensureStorage, resolveStorageDir } from "./disk"
import { withUserDrive } from "./drive"

/** Local folders (scratch, cache, or the whole library with the local driver) plus the blob store (Drive-aware when userId is passed). */
export async function storageContext(db: PrismaClient, userId?: string) {
  const settings = await getServerSettings(db)
  const local = await ensureStorage(resolveStorageDir(settings.storageDir, process.env.STORAGE_DIR))
  const base = blobStore(local.root)
  const store = userId ? withUserDrive(db, userId, base) : base
  return { settings, local, store, driver: storageDriver() }
}
