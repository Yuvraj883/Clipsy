import { hostname } from "node:os"

import type { PrismaClient } from "@prisma/client"

import { getServerSettings } from "../settings/store"
import { storageContext } from "../storage/context"
import { diskStatus } from "../storage/disk"
import { toolReport } from "../system/doctor"

export type WorkerMode = "inline" | "external" | "sandbox"
export type WorkerState = "online" | "standby" | "waking" | "offline"

/**
 * "inline": runs inside the web server (local dev).
 * "external": a dedicated long-lived worker (`npm run worker`).
 * "sandbox": on-demand Vercel Sandbox worker that auto-scales to zero when idle.
 */
export function workerMode(env: Record<string, string | undefined> = process.env): WorkerMode {
  const raw = (env.CLEEPSY_WORKER || "").trim().toLowerCase()
  if (raw === "sandbox" || raw === "vercel-sandbox") return "sandbox"
  return raw === "external" ? "external" : "inline"
}

export const HEARTBEAT_STALE_MS = 3 * 60 * 1000

type Report = { tools: ReturnType<typeof toolReport>; disk: ReturnType<typeof diskStatus>; host: string; pid: number }

/** Called by the worker every minute: proves it is alive and shares what it can run. */
export async function recordHeartbeat(db: PrismaClient, now = new Date()) {
  const { settings, local } = await storageContext(db)
  const mode = workerMode()
  const host =
    process.env.CLEEPSY_WORKER_HOST?.trim() ||
    (mode === "sandbox"
      ? "vercel-sandbox"
      : process.env.VERCEL_REGION
        ? `vercel (${process.env.VERCEL_REGION})`
        : hostname())
  const report: Report = {
    tools: toolReport(settings),
    disk: diskStatus(local.root, settings.diskWarnThresholdGb),
    host,
    pid: process.pid,
  }
  await db.appSetting.update({
    where: { id: "default" },
    data: { workerHeartbeatAt: now, workerReportJson: JSON.stringify(report) },
  })
  return report
}

/**
 * Tools and disk as seen by the machine that does the work. Inline, that is
 * this process. External, it is the worker's last heartbeat; null until one arrives.
 */
export async function workerHealth(db: PrismaClient, now = new Date()) {
  const mode = workerMode()
  const server = await getServerSettings(db)
  const lastSeenAt = server.workerHeartbeatAt
  const online = Boolean(lastSeenAt && now.getTime() - lastSeenAt.getTime() < HEARTBEAT_STALE_MS)
  if (mode === "inline") {
    const { local } = await storageContext(db)
    return {
      worker: { mode, online: true, lastSeenAt, host: hostname(), state: "online" as WorkerState, stale: false },
      tools: toolReport(server),
      disk: diskStatus(local.root, server.diskWarnThresholdGb),
    }
  }
  let report: Report | null = null
  try {
    report = server.workerReportJson ? (JSON.parse(server.workerReportJson) as Report) : null
  } catch {
    report = null
  }
  if (mode === "sandbox") {
    const oldestDue = online
      ? null
      : await db.job.findFirst({
          where: { status: { in: ["pending", "running"] }, nextRunAt: { lte: now } },
          orderBy: { nextRunAt: "asc" },
          select: { nextRunAt: true, updatedAt: true },
        })
    let state: WorkerState = "online"
    if (!online) {
      if (!oldestDue) {
        state = "standby"
      } else {
        const waitStart = Math.max(oldestDue.nextRunAt.getTime(), lastSeenAt?.getTime() ?? 0)
        state = now.getTime() - waitStart < HEARTBEAT_STALE_MS ? "waking" : "offline"
      }
    }
    const stale = state === "offline"
    return {
      worker: { mode, online, lastSeenAt, host: report?.host ?? "vercel-sandbox", state, stale },
      tools: stale ? null : (report?.tools ?? null),
      disk: stale ? null : (report?.disk ?? null),
    }
  }
  const state: WorkerState = online ? "online" : "offline"
  return {
    worker: { mode, online, lastSeenAt, host: report?.host ?? null, state, stale: !online && Boolean(lastSeenAt) },
    tools: online ? (report?.tools ?? null) : null,
    disk: online ? (report?.disk ?? null) : null,
  }
}
