import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { Sandbox } from "@vercel/sandbox"

import { log } from "../log"
import { prisma } from "../db"
import { workerMode } from "./heartbeat"

const SANDBOX_NAME = process.env.VERCEL_SANDBOX_NAME?.trim() || "cleepsy-worker"
const WORKER_DIR = "/vercel/sandbox/worker"
const LOCK_FILE = "/tmp/cleepsy-worker.lock"
const SANDBOX_TIMEOUT_MS = 45 * 60 * 1000
const WAKE_COOLDOWN_MS = 4_000

const BOOTSTRAP_TOOLS_SCRIPT = `
set -e
export PATH="/usr/local/bin:/vercel/runtimes/node24/bin:$PATH"
if [ ! -x /usr/local/bin/ffmpeg ] || [ ! -x /usr/local/bin/ffprobe ]; then
  curl -fsSL "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz" -o /tmp/ffmpeg.tar.xz
  mkdir -p /tmp/ff && tar -xJf /tmp/ffmpeg.tar.xz -C /tmp/ff --strip-components=1
  sudo mv /tmp/ff/ffmpeg /tmp/ff/ffprobe /usr/local/bin/
  rm -rf /tmp/ffmpeg.tar.xz /tmp/ff
fi
if [ ! -x /usr/local/bin/yt-dlp ]; then
  sudo curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux" -o /usr/local/bin/yt-dlp
  sudo chmod +x /usr/local/bin/yt-dlp
fi
if [ ! -e /usr/local/bin/node ] && [ -x /vercel/runtimes/node24/bin/node ]; then
  sudo ln -sf /vercel/runtimes/node24/bin/node /usr/local/bin/node
fi
if [ ! -x /opt/cleepsy/whisper/bin/whisper-cli ]; then
  sudo dnf install -y gcc gcc-c++ cmake make tar xz
  rm -rf /tmp/whisper.cpp
  git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git /tmp/whisper.cpp
  cmake -S /tmp/whisper.cpp -B /tmp/whisper.cpp/build -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON
  cmake --build /tmp/whisper.cpp/build --target whisper-cli -j2
  sudo mkdir -p /opt/cleepsy/whisper/bin /opt/cleepsy/whisper/models
  sudo cp /tmp/whisper.cpp/build/bin/whisper-cli /opt/cleepsy/whisper/bin/whisper-cli
  sudo ln -sf /opt/cleepsy/whisper/bin/whisper-cli /usr/local/bin/whisper-cli
  rm -rf /tmp/whisper.cpp
fi
if [ ! -s /opt/cleepsy/whisper/models/ggml-large-v3-turbo-q5_0.bin ]; then
  sudo mkdir -p /opt/cleepsy/whisper/models
  sudo curl -fsSL "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin" -o /opt/cleepsy/whisper/models/ggml-large-v3-turbo-q5_0.bin
fi
if [ ! -s /opt/cleepsy/whisper/models/ggml-silero-v5.1.2.bin ]; then
  sudo curl -fsSL "https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin" -o /opt/cleepsy/whisper/models/ggml-silero-v5.1.2.bin
fi
mkdir -p ${WORKER_DIR}/assets/fonts ${WORKER_DIR}/prisma ${WORKER_DIR}/data
sudo chown -R "$(id -u):$(id -g)" ${WORKER_DIR} 2>/dev/null || true
if [ ! -d ${WORKER_DIR}/node_modules/@prisma/client ] || [ ! -d ${WORKER_DIR}/node_modules/googleapis ]; then
  cd ${WORKER_DIR}
  [ -f package.json ] || npm init -y >/dev/null
  npm install @prisma/client@6.19.3 prisma@6.19.3 googleapis
  npm cache clean --force
fi
`.trim()

const globalState = globalThis as unknown as {
  cleepsySandboxWake?: Promise<{ started: boolean; sandboxName: string; reason?: string }> | null
  cleepsySandboxWakeAt?: number
}

function sandboxCredentials() {
  const token = process.env.VERCEL_TOKEN?.trim()
  const teamId = (process.env.VERCEL_TEAM_ID || process.env.VERCEL_ORG_ID)?.trim()
  const projectId = process.env.VERCEL_PROJECT_ID?.trim()
  if (token && teamId && projectId) return { token, teamId, projectId }
  return undefined
}

function callbackHmacKey(): string | null {
  const base = process.env.TOKEN_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim()
  if (!base) return null
  return createHmac("sha256", base).update("cleepsy-sandbox-callback-v1").digest("hex")
}

export function signCallbackToken(exp: number): string {
  const key = callbackHmacKey()
  if (!key) return ""
  return createHmac("sha256", key).update(`idle:${exp}`).digest("hex")
}

export function verifyCallbackToken(token: string, exp: number, nowMs = Date.now()): boolean {
  if (!token || !Number.isFinite(exp)) return false
  if (exp < nowMs) return false
  // Reject absurdly distant expirations (> 2 hours).
  if (exp > nowMs + 2 * 60 * 60 * 1000) return false
  const expected = signCallbackToken(exp)
  if (!expected) return false
  const a = Buffer.from(token, "utf8")
  const b = Buffer.from(expected, "utf8")
  return a.length === b.length && timingSafeEqual(a, b)
}

function resolveAppOrigin(): string {
  const explicit = process.env.APP_URL?.trim()
  if (explicit) return explicit.replace(/\/+$/, "")
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  if (prod) return `https://${prod.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`
  const host = process.env.VERCEL_URL?.trim()
  if (host) return `https://${host.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`
  return ""
}

function workerEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  const passthrough = [
    "DATABASE_URL",
    "DATABASE_URL_POOLED",
    "PRISMA_DATABASE_URL",
    "TOKEN_ENCRYPTION_KEY",
    "SESSION_SECRET",
    "AI_PROVIDER",
    "AI_MODEL",
    "NVIDIA_API_KEY",
    "NVIDIA_BASE_URL",
    "ANTHROPIC_API_KEY",
    "OLLAMA_BASE_URL",
    "OLLAMA_MODEL",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REDIRECT_URI",
    "STORAGE_DRIVER",
    "BLOB_READ_WRITE_TOKEN",
    "R2_ACCOUNT_ID",
    "R2_ENDPOINT",
    "R2_BUCKET",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "SOURCE_RETENTION_HOURS",
    "RENDER_RETENTION_DAYS",
  ]
  for (const key of passthrough) {
    const val = process.env[key]
    if (val) env[key] = val
  }
  env.STORAGE_DIR = `${WORKER_DIR}/data`
  env.WHISPER_BIN = "/opt/cleepsy/whisper/bin/whisper-cli"
  env.WHISPER_MODEL = "/opt/cleepsy/whisper/models/ggml-large-v3-turbo-q5_0.bin"
  env.WHISPER_THREADS = process.env.WHISPER_THREADS?.trim() || "2"
  env.CLEEPSY_WORKER = "sandbox"
  env.CLEEPSY_WORKER_HOST = "vercel-sandbox"
  const origin = resolveAppOrigin()
  const exp = Date.now() + 60 * 60 * 1000
  const sig = signCallbackToken(exp)
  if (origin && sig) {
    env.CLEEPSY_CALLBACK_URL = `${origin}/api/worker/sandbox-idle`
    env.CLEEPSY_CALLBACK_TOKEN = sig
    env.CLEEPSY_CALLBACK_EXP = String(exp)
  }
  return env
}

async function ensureToolsAndCode(sandbox: Sandbox) {
  const root = process.cwd()
  const workerBundlePath = path.join(root, "assets", "worker", "worker.cjs")
  const workerShaPath = path.join(root, "assets", "worker", "worker.sha256")
  if (!existsSync(workerBundlePath)) {
    throw new Error("Worker bundle missing at assets/worker/worker.cjs. Run npm run build:worker.")
  }
  const desiredVersion = existsSync(workerShaPath)
    ? (await readFile(workerShaPath, "utf8")).trim()
    : createHash("sha256").update(await readFile(workerBundlePath)).digest("hex").slice(0, 16)

  const check = await sandbox.runCommand({
    cmd: "sh",
    args: [
      "-c",
      [
        "test -x /usr/local/bin/ffmpeg",
        "test -x /usr/local/bin/ffprobe",
        "test -x /usr/local/bin/yt-dlp",
        "test -x /opt/cleepsy/whisper/bin/whisper-cli",
        "test -s /opt/cleepsy/whisper/models/ggml-large-v3-turbo-q5_0.bin",
        `test -d ${WORKER_DIR}/node_modules/@prisma/client`,
        `test -d ${WORKER_DIR}/node_modules/googleapis`,
        `test -f ${WORKER_DIR}/prisma/schema.prisma`,
        `test "$(cat ${WORKER_DIR}/.worker-version 2>/dev/null)" = "${desiredVersion}"`,
      ].join(" && "),
    ],
  })
  if (check.exitCode === 0) return

  const toolsCheck = await sandbox.runCommand({
    cmd: "sh",
    args: [
      "-c",
      [
        "test -x /usr/local/bin/ffmpeg",
        "test -x /usr/local/bin/ffprobe",
        "test -x /usr/local/bin/yt-dlp",
        "test -x /opt/cleepsy/whisper/bin/whisper-cli",
        "test -s /opt/cleepsy/whisper/models/ggml-large-v3-turbo-q5_0.bin",
        `test -d ${WORKER_DIR}/node_modules/@prisma/client`,
        `test -d ${WORKER_DIR}/node_modules/googleapis`,
      ].join(" && "),
    ],
  })
  if (toolsCheck.exitCode !== 0) {
    log("info", "installing sandbox tools", { sandbox: SANDBOX_NAME })
    const setup = await sandbox.runCommand({
      cmd: "sh",
      args: ["-c", BOOTSTRAP_TOOLS_SCRIPT],
    })
    if (setup.exitCode !== 0) {
      throw new Error(`Sandbox tool bootstrap failed (${setup.exitCode}): ${(await setup.stderr()).slice(-600)}`)
    }
  }

  const schemaBuf = await readFile(path.join(root, "prisma", "schema.prisma"))
  const schemaHash = createHash("sha256").update(schemaBuf).digest("hex").slice(0, 16)
  const schemaMatch = await sandbox.runCommand({
    cmd: "sh",
    args: ["-c", `test "$(cat ${WORKER_DIR}/.schema-version 2>/dev/null)" = "${schemaHash}"`],
  })

  await sandbox.runCommand({
    cmd: "mkdir",
    args: ["-p", `${WORKER_DIR}/assets/fonts`, `${WORKER_DIR}/prisma`, `${WORKER_DIR}/data`],
  })

  const files: { path: string; content: Buffer }[] = [
    { path: `${WORKER_DIR}/worker.cjs.next`, content: await readFile(workerBundlePath) },
    { path: `${WORKER_DIR}/prisma/schema.prisma`, content: schemaBuf },
  ]
  const fontPath = path.join(root, "assets", "fonts", "Montserrat-ExtraBold.ttf")
  if (existsSync(fontPath)) {
    files.push({ path: `${WORKER_DIR}/assets/fonts/Montserrat-ExtraBold.ttf`, content: await readFile(fontPath) })
  }
  await sandbox.writeFiles(files)

  if (schemaMatch.exitCode !== 0) {
    await sandbox.runCommand({
      cmd: "sh",
      args: ["-c", `sudo chown -R "$(id -u):$(id -g)" ${WORKER_DIR}`],
    })
    const gen = await sandbox.runCommand({
      cmd: `${WORKER_DIR}/node_modules/.bin/prisma`,
      args: ["generate", "--schema", `${WORKER_DIR}/prisma/schema.prisma`],
      cwd: WORKER_DIR,
    })
    if (gen.exitCode !== 0) {
      throw new Error(`Sandbox prisma generate failed (${gen.exitCode}): ${(await gen.stderr()).slice(-400)}`)
    }
    await sandbox.writeFiles([{ path: `${WORKER_DIR}/.schema-version`, content: Buffer.from(`${schemaHash}\n`) }])
  }

  await sandbox.runCommand({
    cmd: "sh",
    args: ["-c", `mv -f ${WORKER_DIR}/worker.cjs.next ${WORKER_DIR}/worker.cjs`],
  })
  await sandbox.writeFiles([{ path: `${WORKER_DIR}/.worker-version`, content: Buffer.from(`${desiredVersion}\n`) }])
}

async function runWake(): Promise<{ started: boolean; sandboxName: string; reason?: string }> {
  if (workerMode() !== "sandbox") {
    return { started: false, sandboxName: SANDBOX_NAME, reason: "mode_not_sandbox" }
  }
  const creds = sandboxCredentials()
  const sandbox = await Sandbox.getOrCreate({
    name: SANDBOX_NAME,
    resources: { vcpus: 2 },
    timeout: SANDBOX_TIMEOUT_MS,
    persistent: true,
    keepLastSnapshots: { count: 2, deleteEvicted: true },
    resume: true,
    ...(creds ?? {}),
  })

  // Keep long renders from hitting a partial remaining timeout on an already-warm sandbox.
  await sandbox.extendTimeout(SANDBOX_TIMEOUT_MS).catch(() => undefined)
  await ensureToolsAndCode(sandbox)

  const env = workerEnv()
  await sandbox.runCommand({
    cmd: "sh",
    args: [
      "-c",
      `flock -n ${LOCK_FILE} node ${WORKER_DIR}/worker.cjs --drain >/tmp/cleepsy-worker.log 2>&1 || true`,
    ],
    cwd: WORKER_DIR,
    env,
    detached: true,
  })
  log("info", "sandbox worker woke", { sandbox: sandbox.name })
  return { started: true, sandboxName: SANDBOX_NAME }
}

/** Ensures the on-demand cloud Sandbox worker is booted and draining the queue. */
export async function wakeSandboxWorker(opts?: { force?: boolean }) {
  if (workerMode() !== "sandbox") {
    return { started: false, sandboxName: SANDBOX_NAME, reason: "mode_not_sandbox" }
  }
  const now = Date.now()
  if (globalState.cleepsySandboxWake) return globalState.cleepsySandboxWake
  if (!opts?.force && globalState.cleepsySandboxWakeAt && now - globalState.cleepsySandboxWakeAt < WAKE_COOLDOWN_MS) {
    return { started: false, sandboxName: SANDBOX_NAME, reason: "cooldown" }
  }
  globalState.cleepsySandboxWakeAt = now
  const promise = runWake().finally(() => {
    globalState.cleepsySandboxWake = null
  })
  globalState.cleepsySandboxWake = promise
  return promise
}

/**
 * Schedules a non-blocking worker wakeup after a Next.js response finishes.
 * Safe to call outside request scope (e.g. unit tests) where `after()` throws.
 */
export { triggerWorkerWakeup } from "./wake"

/** Stops the persistent cloud Sandbox cleanly once the database queue has zero active jobs. */
export async function stopIdleSandbox() {
  if (workerMode() !== "sandbox") return { stopped: false, reason: "mode_not_sandbox" }
  const due = await prisma.job.count({
    where: { status: { in: ["pending", "running"] }, nextRunAt: { lte: new Date(Date.now() + 30_000) } },
  })
  if (due > 0) {
    await wakeSandboxWorker({ force: true })
    return { stopped: false, reason: "jobs_pending", due }
  }
  const creds = sandboxCredentials()
  const sandbox = await Sandbox.get({ name: SANDBOX_NAME, ...(creds ?? {}) })
  await sandbox.stop()
  log("info", "sandbox worker stopped after drain", { sandbox: SANDBOX_NAME })
  return { stopped: true }
}
