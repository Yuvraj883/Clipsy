const SECRET_KEY = /token|secret|authorization|password|cookie|credential/i

export function redactString(input: string): string {
  return input
    .replace(/ya29\.[0-9A-Za-z\-_]+/g, "[redacted-token]")
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [redacted]")
    .replace(
      /(client_secret|refresh_token|access_token|TOKEN_ENCRYPTION_KEY|GOOGLE_CLIENT_SECRET|id_token)=([^&\s]+)/gi,
      "$1=[redacted]",
    )
}

export function redact(value: unknown): unknown {
  if (typeof value === "string") return redactString(value)
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [key, inner] of Object.entries(value)) {
      out[key] = SECRET_KEY.test(key) ? "[redacted]" : redact(inner)
    }
    return out
  }
  return value
}

export function log(level: "info" | "warn" | "error", message: string, extra?: Record<string, unknown>) {
  const line = {
    ts: new Date().toISOString(),
    level,
    message: redactString(message),
    ...(extra ? { extra: redact(extra) } : {}),
  }
  const sink = level === "error" ? console.error : console.log
  sink(JSON.stringify(line))
}
