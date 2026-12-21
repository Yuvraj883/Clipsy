import { existsSync } from "node:fs"
import path from "node:path"

/**
 * Loads `.env.local` then `.env` when running standalone scripts (`npm run worker`)
 * without overwriting environment variables already set by the shell or container host.
 */
if (typeof process.loadEnvFile === "function") {
  for (const name of [".env.local", ".env"]) {
    const file = path.join(process.cwd(), name)
    if (existsSync(file)) {
      try {
        process.loadEnvFile(file)
      } catch {
        /* ignore malformed or unreadable optional env files */
      }
    }
  }
}
