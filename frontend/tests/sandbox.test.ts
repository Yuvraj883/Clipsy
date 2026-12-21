import { afterEach, describe, expect, it } from "vitest"

import { isPublicPath } from "../src/lib/auth/gate"
import { HEARTBEAT_STALE_MS, workerHealth, workerMode } from "../src/lib/queue/heartbeat"
import { signCallbackToken, verifyCallbackToken } from "../src/lib/queue/sandbox"

describe("sandbox worker mode and health", () => {
  it("allows /api/worker/sandbox-idle past the session cookie gate", () => {
    expect(isPublicPath("/api/worker/sandbox-idle")).toBe(true)
  })
  const prevWorker = process.env.CLEEPSY_WORKER
  const prevKey = process.env.TOKEN_ENCRYPTION_KEY

  afterEach(() => {
    if (prevWorker === undefined) delete process.env.CLEEPSY_WORKER
    else process.env.CLEEPSY_WORKER = prevWorker
    if (prevKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY
    else process.env.TOKEN_ENCRYPTION_KEY = prevKey
  })

  it("parses CLEEPSY_WORKER modes", () => {
    expect(workerMode({})).toBe("inline")
    expect(workerMode({ CLEEPSY_WORKER: "external" })).toBe("external")
    expect(workerMode({ CLEEPSY_WORKER: "sandbox" })).toBe("sandbox")
    expect(workerMode({ CLEEPSY_WORKER: "vercel-sandbox" })).toBe("sandbox")
  })

  it("signs and verifies idle callback tokens", () => {
    process.env.TOKEN_ENCRYPTION_KEY = "unit-test-encryption-secret"
    const now = Date.now()
    const exp = now + 60_000
    const token = signCallbackToken(exp)
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(verifyCallbackToken(token, exp, now)).toBe(true)
    expect(verifyCallbackToken("0".repeat(64), exp, now)).toBe(false)
    expect(verifyCallbackToken(token, now - 1, now)).toBe(false)
    expect(verifyCallbackToken(token, now + 5 * 60 * 60 * 1000, now)).toBe(false)
  })

  it("reports sandbox worker states cleanly without false offline alerts", async () => {
    process.env.CLEEPSY_WORKER = "sandbox"
    const now = new Date("2026-12-18T00:10:00Z")
    const baseReport = JSON.stringify({
      tools: { ffmpeg: "7.0", ytdlp: "2026.12", ai: "nvidia · moonshotai/kimi-k3.1-pro", whisperBinary: "/opt/cleepsy/whisper/bin/whisper-cli", whisperModel: "/opt/cleepsy/whisper/models/ggml-large-v3-turbo-q5_0.bin" },
      disk: { freeBytes: 60e9, warnBytes: 10e9, warn: false, blocked: false, path: "/vercel/sandbox/worker/data" },
      host: "vercel-sandbox",
      pid: 123,
    })

    const mockDb = (lastSeenAt: Date | null, oldestDue: { nextRunAt: Date; updatedAt: Date } | null) => {
      const setting = {
        id: "default",
        ollamaModel: "llama3.2:3b",
        ollamaBaseUrl: "",
        whisperModelPath: "",
        whisperBinaryPath: "",
        whisperThreads: 4,
        ffmpegCrf: 23,
        ffmpegPreset: "veryfast",
        videoEncoder: "auto",
        maxFfmpegConcurrency: 1,
        storageDir: "",
        deleteSourcesAfterSuccess: false,
        diskWarnThresholdGb: 10,
        googleClientId: "",
        googleClientSecretEnc: "",
        quotaUnitsUsed: 0,
        quotaDay: "",
        quotaLimit: 10000,
        workerHeartbeatAt: lastSeenAt,
        workerReportJson: lastSeenAt ? baseReport : "",
      }
      return {
        appSetting: {
          findUnique: async () => setting,
          upsert: async () => setting,
        },
        job: {
          findFirst: async () => oldestDue,
        },
      } as never
    }

    // Idle standby after previous run — not stale, keeps last known tools/disk
    const standby = await workerHealth(mockDb(new Date(now.getTime() - 20 * 60_000), null), now)
    expect(standby.worker).toMatchObject({ mode: "sandbox", online: false, state: "standby", stale: false })
    expect(standby.tools?.ffmpeg).toBe("7.0")
    expect(standby.disk?.freeBytes).toBe(60e9)

    // Job queued 15s ago while waking — not stale yet
    const waking = await workerHealth(
      mockDb(null, { nextRunAt: new Date(now.getTime() - 15_000), updatedAt: now }),
      now,
    )
    expect(waking.worker).toMatchObject({ mode: "sandbox", online: false, state: "waking", stale: false })

    // Job stuck beyond stale threshold without heartbeat — marks offline/stale
    const stalled = await workerHealth(
      mockDb(null, { nextRunAt: new Date(now.getTime() - HEARTBEAT_STALE_MS - 10_000), updatedAt: now }),
      now,
    )
    expect(stalled.worker).toMatchObject({ mode: "sandbox", online: false, state: "offline", stale: true })
    expect(stalled.tools).toBeNull()
  })
})
