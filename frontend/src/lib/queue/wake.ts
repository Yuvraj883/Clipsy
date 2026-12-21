import { after } from "next/server"

import { log } from "../log"
import { workerMode } from "./heartbeat"

/**
 * Schedules a non-blocking cloud Sandbox wakeup after a Next.js response completes.
 * No-ops outside Next.js request scope, inside the worker process, or when not in `sandbox` mode.
 */
export function triggerWorkerWakeup() {
  if (workerMode() !== "sandbox") return
  if (process.env.CLEEPSY_WORKER_PROCESS === "1") return
  try {
    after(() =>
      import("./sandbox")
        .then(({ wakeSandboxWorker }) => wakeSandboxWorker())
        .catch((error) => {
          log("error", "sandbox worker wakeup failed", {
            message: error instanceof Error ? error.message : String(error),
          })
        }),
    )
  } catch {
    // Outside Next.js request scope (e.g. standalone worker or Vitest).
  }
}
