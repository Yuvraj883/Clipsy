import { PrismaClient } from "@prisma/client"

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; connected?: boolean }

/** Prefer DATABASE_URL_POOLED for runtime queries (PgBouncer), keeping direct DATABASE_URL for migrations. */
export function runtimeDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const pooled = env.DATABASE_URL_POOLED?.trim()
  const raw = pooled || env.DATABASE_URL?.trim()
  if (!raw) return undefined
  try {
    const url = new URL(raw)
    if (pooled && !url.searchParams.has("pgbouncer")) url.searchParams.set("pgbouncer", "true")
    if (!url.searchParams.has("connection_limit")) url.searchParams.set("connection_limit", pooled ? "10" : "5")
    if (!url.searchParams.has("pool_timeout")) url.searchParams.set("pool_timeout", "30")
    if (!url.searchParams.has("connect_timeout")) url.searchParams.set("connect_timeout", "10")
    if (!url.searchParams.has("socket_timeout")) url.searchParams.set("socket_timeout", "30")
    return url.toString()
  } catch {
    return raw
  }
}

const datasourceUrl = runtimeDatabaseUrl()

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(datasourceUrl ? { datasourceUrl } : {}),
    log: process.env.PRISMA_LOG === "1" ? ["error", "warn"] : ["error"],
  })

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma

/** Connects early so the worker fails loudly at startup if Postgres is unreachable. */
export async function prepareDatabase() {
  if (globalForPrisma.connected) return
  await prisma.$connect()
  globalForPrisma.connected = true
}

/** Drops cached connection state after network sleep or socket hang so the next query reconnects. */
export async function resetDatabase() {
  globalForPrisma.connected = false
  await prisma.$disconnect().catch(() => undefined)
}

export type Db = PrismaClient
