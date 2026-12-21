// Host allowlist shared by the proxy and API routes.
// localhost and 127.0.0.1 are always allowed. ALLOWED_HOSTS adds more,
// comma-separated. "*.example.com" matches exactly one extra label
// (a.example.com, not example.com or a.b.example.com), the same rule
// Next.js uses for allowedDevOrigins.

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1"])

export function hostnameOf(hostHeader: string | null | undefined): string {
  const raw = (hostHeader || "").trim().toLowerCase()
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]")
    return end === -1 ? raw : raw.slice(0, end + 1)
  }
  return raw.replace(/:\d+$/, "")
}

export function isLocalHostname(hostname: string): boolean {
  return LOCAL.has(hostname.toLowerCase())
}

export function parseAllowedHosts(value: string | null | undefined): string[] {
  return (value || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .map((entry) => entry.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, ""))
}

function matches(pattern: string, hostname: string): boolean {
  if (pattern === hostname) return true
  if (pattern.startsWith("*.")) {
    const suffix = pattern.slice(1) // ".example.com"
    if (!hostname.endsWith(suffix)) return false
    const label = hostname.slice(0, -suffix.length)
    return /^[a-z0-9-]+$/.test(label)
  }
  return false
}

export function isHostAllowed(hostname: string, allowed: string | string[] | null | undefined): boolean {
  const host = hostname.toLowerCase()
  if (!host) return false
  if (isLocalHostname(host)) return true
  const list = Array.isArray(allowed) ? allowed : parseAllowedHosts(allowed)
  return list.some((pattern) => matches(pattern, host))
}
