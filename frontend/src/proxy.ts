import { NextResponse, type NextRequest } from "next/server"

import { authEnv, gate, isHttps, SESSION_COOKIE } from "@/lib/auth/gate"

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  const result = gate({
    pathname,
    headers: request.headers,
    cookie: request.cookies.get(SESSION_COOKIE)?.value,
    env: authEnv(),
  })
  switch (result.action) {
    case "allow":
      return NextResponse.next()
    case "forbidden-host":
      return NextResponse.json(
        { error: "This host is not allowed. Add it to ALLOWED_HOSTS in .env.local." },
        { status: 403 },
      )
    case "misconfigured":
      return NextResponse.json(
        { error: "SESSION_SECRET is missing or shorter than 16 characters. Set it in .env.local." },
        { status: 503 },
      )
    case "unauthorized":
      return NextResponse.json({ error: "Sign in first." }, { status: 401 })
    case "login": {
      // Build the URL from the (already allowlisted) Host header: behind a tunnel,
      // request.nextUrl still points at 127.0.0.1.
      const host = request.headers.get("host") || request.nextUrl.host
      const proto = isHttps(request.headers, request.nextUrl.protocol) ? "https" : "http"
      const url = new URL("/login", `${proto}://${host}`)
      const next = pathname + search
      if (next && next !== "/") url.searchParams.set("next", next)
      return NextResponse.redirect(url, 307)
    }
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
}
