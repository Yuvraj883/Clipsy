import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { userInfo } from "node:os"

import { PrismaClient } from "@prisma/client"

// Each call gets its own throwaway Postgres schema, dropped again on close().
// Point TEST_DATABASE_URL at a database you don't mind tests writing to.
// Defaults to a local Homebrew Postgres, where your macOS user is a superuser.
const BASE_URL = process.env.TEST_DATABASE_URL || `postgresql://${userInfo().username}@127.0.0.1:5432/cleepsy_test`

function withSchema(url: string, schema: string) {
  const parsed = new URL(url)
  parsed.searchParams.set("schema", schema)
  return parsed.toString()
}

export async function tempDb() {
  const schema = `t_${randomBytes(6).toString("hex")}`
  const url = withSchema(BASE_URL, schema)
  execFileSync("npx", ["prisma", "db", "push", "--skip-generate", "--accept-data-loss"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  })
  const db = new PrismaClient({ datasources: { db: { url } } })
  await db.appSetting.create({ data: { id: "default" } })
  return {
    db,
    async user(email = `${randomBytes(4).toString("hex")}@example.com`, role = "user") {
      const user = await db.user.create({ data: { email, role } })
      await db.userSetting.create({ data: { userId: user.id } })
      return user
    },
    async close() {
      await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined)
      await db.$disconnect()
    },
  }
}
