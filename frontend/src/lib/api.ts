import { connection } from "next/server"
import type { NextRequest } from "next/server"

import { assertLocalhost, HttpError, jsonError, PermanentError } from "./http"
import { log } from "./log"

export async function withApi(
  request: NextRequest,
  handler: () => Promise<Response>,
  options?: { dynamic?: boolean },
) {
  try {
    if (options?.dynamic !== false) await connection()
    assertLocalhost(request)
    return await handler()
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed"
    if (message.includes("During prerendering")) throw error
    if (error instanceof HttpError) return jsonError(error.status, error.message)
    if (error instanceof PermanentError) return jsonError(400, error.message)
    log("error", "request failed", { message, path: request.nextUrl.pathname })
    return jsonError(500, message)
  }
}
