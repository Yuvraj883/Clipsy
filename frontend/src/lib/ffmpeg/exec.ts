import { spawn } from "node:child_process"

export type CommandResult = {
  code: number
  stdout: string
  stderr: string
}

const MAX_CAPTURE = 1_500_000

function append(current: string, chunk: string): string {
  const next = current + chunk
  return next.length > MAX_CAPTURE ? next.slice(next.length - MAX_CAPTURE) : next
}

export function runCommand(
  bin: string,
  args: string[],
  options?: { timeoutMs?: number; cwd?: string; stopAfterMs?: number },
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: options?.cwd })
    let stdout = ""
    let stderr = ""
    let settled = false
    const timer =
      options?.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            child.kill("SIGKILL")
            if (!settled) {
              settled = true
              reject(new Error(`${bin} timed out after ${options.timeoutMs}ms`))
            }
          }, options.timeoutMs)
        : null
    const stopTimer =
      options?.stopAfterMs && options.stopAfterMs > 0
        ? setTimeout(() => {
            child.kill("SIGINT")
          }, options.stopAfterMs)
        : null
    child.stdout.on("data", (chunk) => {
      stdout = append(stdout, chunk.toString())
    })
    child.stderr.on("data", (chunk) => {
      stderr = append(stderr, chunk.toString())
    })
    child.on("error", (error) => {
      if (timer) clearTimeout(timer)
      if (stopTimer) clearTimeout(stopTimer)
      if (!settled) {
        settled = true
        reject(error)
      }
    })
    child.on("close", (code) => {
      if (timer) clearTimeout(timer)
      if (stopTimer) clearTimeout(stopTimer)
      if (!settled) {
        settled = true
        resolve({ code: code ?? 1, stdout, stderr })
      }
    })
  })
}

export async function runChecked(bin: string, args: string[], timeoutMs?: number): Promise<CommandResult> {
  const result = await runCommand(bin, args, { timeoutMs })
  if (result.code !== 0) {
    const tail = result.stderr.trim().split("\n").slice(-8).join(" ").slice(0, 500)
    throw new Error(`${bin} failed (${result.code}): ${tail || "no error output"}`)
  }
  return result
}
