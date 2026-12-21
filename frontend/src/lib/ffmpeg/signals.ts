import { runCommand } from "./exec"

export function parseRmsDb(stderr: string): number | null {
  const matches = [...stderr.matchAll(/RMS level dB:\s*(-?\d+(?:\.\d+)?)/g)]
  if (matches.length === 0) return null
  const value = Number(matches[matches.length - 1][1])
  return Number.isFinite(value) ? value : null
}

export function parseCrop(stderr: string): { w: number; h: number; x: number; y: number } | null {
  const matches = [...stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)]
  if (matches.length === 0) return null
  const last = matches[matches.length - 1]
  return { w: Number(last[1]), h: Number(last[2]), x: Number(last[3]), y: Number(last[4]) }
}

export function parseSceneTimes(stderr: string, offsetSec: number): number[] {
  const times: number[] = []
  for (const match of stderr.matchAll(/pts_time:(\d+(?:\.\d+)?)/g)) {
    const value = Number(match[1])
    if (Number.isFinite(value)) times.push(offsetSec + value)
  }
  return times
}

export async function measureRmsDb(input: string, start: number, end: number): Promise<number | null> {
  const duration = Math.max(0.3, end - start)
  const result = await runCommand(
    "ffmpeg",
    ["-ss", start.toFixed(3), "-t", duration.toFixed(3), "-i", input, "-vn", "-af", "astats=metadata=1:reset=0", "-f", "null", "-"],
    { timeoutMs: 120_000 },
  )
  return parseRmsDb(result.stderr)
}

export async function detectScenes(input: string, start: number, end: number): Promise<number[]> {
  const duration = Math.max(0.3, end - start)
  const result = await runCommand(
    "ffmpeg",
    [
      "-ss",
      start.toFixed(3),
      "-t",
      duration.toFixed(3),
      "-i",
      input,
      "-an",
      "-vf",
      "select='gt(scene,0.35)',showinfo",
      "-f",
      "null",
      "-",
    ],
    { timeoutMs: 120_000 },
  )
  return parseSceneTimes(result.stderr, start)
}

export async function detectContentCrop(
  input: string,
  start: number,
  end: number,
): Promise<{ w: number; h: number; x: number; y: number } | null> {
  const duration = Math.min(8, Math.max(0.5, end - start))
  const result = await runCommand(
    "ffmpeg",
    ["-ss", start.toFixed(3), "-t", duration.toFixed(3), "-i", input, "-an", "-vf", "cropdetect=24:16:0", "-f", "null", "-"],
    { timeoutMs: 120_000 },
  )
  return parseCrop(result.stderr)
}
