import { hostnameOf, isHostAllowed, isLocalHostname } from "./auth/hosts"
import { allowedHosts } from "./auth/gate"

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export class PermanentError extends Error {
  readonly permanent = true
}

export function isPermanentError(error: unknown): boolean {
  if (error instanceof PermanentError) return true
  const message = error instanceof Error ? error.message : String(error)
  return /permission|not confirmed|quota|public publishing is locked|refusing to upload|already uploaded|invalid privacy|disk space/i.test(
    message,
  )
}

export function jsonError(status: number, message: string, extra?: Record<string, unknown>) {
  return Response.json({ error: message, ...extra }, { status })
}

/**
 * Rejects requests whose Host is not localhost or listed in ALLOWED_HOSTS,
 * and cross-origin browser requests (the Origin must match the Host).
 * Name kept for compatibility; it now also accepts allowlisted tunnel hosts.
 */
export function assertLocalhost(request: Request) {
  const hostname = hostnameOf(request.headers.get("host"))
  const allowed = allowedHosts({ ALLOWED_HOSTS: process.env.ALLOWED_HOSTS, APP_URL: process.env.APP_URL })
  if (!isHostAllowed(hostname, allowed)) {
    throw new HttpError(403, "This host is not allowed. Add it to ALLOWED_HOSTS in .env.local.")
  }
  const origin = request.headers.get("origin")
  if (origin) {
    let parsed: URL
    try {
      parsed = new URL(origin)
    } catch {
      throw new HttpError(403, "Blocked a request with a bad Origin header.")
    }
    const originHost = parsed.hostname.toLowerCase()
    const sameHost = originHost === hostname || (isLocalHostname(originHost) && isLocalHostname(hostname))
    if (!sameHost || !isHostAllowed(originHost, allowed)) {
      throw new HttpError(403, "Cross-origin requests are blocked.")
    }
  }
}

export async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T
  } catch {
    throw new HttpError(400, "Request body must be JSON.")
  }
}
