import { describe, expect, it } from "vitest"

import { allowedHosts, gate, isDirectLocalRequest, safeNextPath, type AuthEnv } from "../src/lib/auth/gate"
import { createSignInState, readSignInState, signInRedirectUri } from "../src/lib/auth/google-signin"
import { createOauthState, parseOauthState, verifyOauthState } from "../src/lib/youtube/state"
import { hostnameOf, isHostAllowed, parseAllowedHosts } from "../src/lib/auth/hosts"
import { hasValidInvite, signInviteToken, verifyInviteCode, verifyInviteToken } from "../src/lib/auth/invite"
import { createRateLimiter } from "../src/lib/auth/rate-limit"
import { signSession, verifySession } from "../src/lib/auth/session"
import { devLoginEnabled, parseAdminEmails, upsertSignedInUser } from "../src/lib/auth/user"
import { assertLocalhost } from "../src/lib/http"

const SECRET = "test-session-secret-0123456789abcdef"

describe("host allowlist", () => {
  it("always allows localhost and 127.0.0.1", () => {
    expect(isHostAllowed("localhost", "")).toBe(true)
    expect(isHostAllowed("127.0.0.1", undefined)).toBe(true)
    expect(isHostAllowed(hostnameOf("127.0.0.1:43123"), "")).toBe(true)
  })

  it("rejects other hosts unless listed", () => {
    expect(isHostAllowed("evil.example.com", "")).toBe(false)
    expect(isHostAllowed("cleepsy.example.com", "cleepsy.example.com")).toBe(true)
    expect(isHostAllowed("", "*.trycloudflare.com")).toBe(false)
  })

  it("matches a single-label wildcard only", () => {
    const allowed = "*.trycloudflare.com, other.dev"
    expect(isHostAllowed("calm-river-1234.trycloudflare.com", allowed)).toBe(true)
    expect(isHostAllowed("CALM-river.TryCloudflare.com", allowed)).toBe(true)
    expect(isHostAllowed("trycloudflare.com", allowed)).toBe(false)
    expect(isHostAllowed("a.b.trycloudflare.com", allowed)).toBe(false)
    expect(isHostAllowed("trycloudflare.com.evil.net", allowed)).toBe(false)
    expect(isHostAllowed("eviltrycloudflare.com", allowed)).toBe(false)
    expect(isHostAllowed("other.dev", allowed)).toBe(true)
  })

  it("normalises entries", () => {
    expect(parseAllowedHosts(" https://A.example.com:443/ ,, *.x.io ")).toEqual(["a.example.com", "*.x.io"])
  })
})

const USER = "ckuser0000000000000000001"

describe("session tokens", () => {
  it("signs and verifies, carrying the user id", () => {
    const now = Date.now()
    const token = signSession(SECRET, USER, now)
    expect(verifySession(token, SECRET, now)).toEqual({ userId: USER })
  })

  it("rejects a wrong secret, tampering, swapped users and expiry", () => {
    const now = Date.now()
    const token = signSession(SECRET, USER, now, 60)
    expect(verifySession(token, "another-secret-0123456789abcdef", now)).toBeNull()
    const parts = token.split(".")
    expect(verifySession([parts[0], String(Number(parts[1]) + 9999), ...parts.slice(2)].join("."), SECRET, now)).toBeNull()
    expect(verifySession([parts[0], parts[1], "ckattacker00000000000000", parts[3], parts[4]].join("."), SECRET, now)).toBeNull()
    expect(verifySession(token, SECRET, now + 61_000)).toBeNull()
    expect(verifySession("", SECRET, now)).toBeNull()
    expect(verifySession("garbage", SECRET, now)).toBeNull()
  })

  it("rejects old v1 password-era cookies", () => {
    expect(verifySession("v1.9999999999.nonce.mac", SECRET)).toBeNull()
  })

  it("lasts thirty days by default", () => {
    const now = Date.now()
    const token = signSession(SECRET, USER, now)
    expect(verifySession(token, SECRET, now + 29.9 * 86400_000)).not.toBeNull()
    expect(verifySession(token, SECRET, now + 30.1 * 86400_000)).toBeNull()
  })

  it("refuses a short secret or an odd user id", () => {
    expect(() => signSession("short", USER)).toThrow()
    expect(() => signSession(SECRET, "a.b")).toThrow()
  })
})

describe("auth gate", () => {
  const env: AuthEnv = { ALLOWED_HOSTS: "*.trycloudflare.com", SESSION_SECRET: SECRET }
  const tunnel = (extra: Record<string, string> = {}) =>
    new Headers({ host: "calm-river.trycloudflare.com", "x-forwarded-for": "203.0.113.9", "cf-connecting-ip": "203.0.113.9", ...extra })
  const local = () => new Headers({ host: "127.0.0.1:43123" })

  it("blocks hosts that are not allowed", () => {
    expect(gate({ pathname: "/", headers: new Headers({ host: "evil.com" }), env }).action).toBe("forbidden-host")
    expect(gate({ pathname: "/", headers: tunnel(), env: { SESSION_SECRET: SECRET } }).action).toBe("forbidden-host")
  })

  it("allows the APP_URL host without listing it in ALLOWED_HOSTS", () => {
    const prod = { SESSION_SECRET: SECRET, APP_URL: "https://cleepsy.app" }
    expect(allowedHosts(prod)).toContain("cleepsy.app")
    expect(gate({ pathname: "/pricing", headers: new Headers({ host: "cleepsy.app" }), env: prod }).action).toBe("allow")
  })

  it("redirects pages and 401s APIs without a session, on localhost too", () => {
    expect(gate({ pathname: "/", headers: tunnel(), env }).action).toBe("login")
    expect(gate({ pathname: "/library", headers: tunnel(), env }).action).toBe("login")
    expect(gate({ pathname: "/api/overview", headers: tunnel(), env }).action).toBe("unauthorized")
    expect(gate({ pathname: "/api/media/clips/1", headers: local(), env }).action).toBe("unauthorized")
    expect(isDirectLocalRequest(new Headers({ host: "localhost", "cf-connecting-ip": "1.2.3.4" }))).toBe(false)
    // Next fills x-forwarded-for with the loopback client itself; a proxy adds a real address.
    expect(isDirectLocalRequest(new Headers({ host: "127.0.0.1:43123", "x-forwarded-for": "::ffff:127.0.0.1" }))).toBe(true)
    expect(isDirectLocalRequest(new Headers({ host: "127.0.0.1:43123", "x-forwarded-for": "10.0.0.5, 127.0.0.1" }))).toBe(false)
    expect(isDirectLocalRequest(new Headers({ host: "192.168.1.20:43123" }))).toBe(false)
  })

  it("keeps sign-in, marketing pages and static assets public", () => {
    for (const pathname of ["/login", "/api/auth/invite", "/api/auth/google", "/api/auth/google/callback", "/api/auth/session", "/api/billing/payu/callback", "/api/billing/payu/webhook", "/pricing", "/terms", "/privacy", "/_next/static/x.js", "/favicon.ico", "/hero-phone.png"]) {
      expect(gate({ pathname, headers: tunnel(), env }).action).toBe("allow")
    }
  })

  it("no longer exposes the YouTube callback without a session", () => {
    expect(gate({ pathname: "/api/youtube/callback", headers: tunnel(), env }).action).toBe("unauthorized")
  })

  it("lets a valid session through and rejects a forged one", () => {
    const cookie = signSession(SECRET, USER)
    expect(gate({ pathname: "/api/overview", headers: tunnel(), env, cookie }).action).toBe("allow")
    const forged = signSession("some-other-secret-0123456789", USER)
    expect(gate({ pathname: "/api/overview", headers: tunnel(), env, cookie: forged }).action).toBe("unauthorized")
  })

  it("fails closed when the session secret is missing", () => {
    expect(gate({ pathname: "/", headers: tunnel(), env: { ...env, SESSION_SECRET: "" } }).action).toBe("misconfigured")
  })

  it("only follows same-site next paths", () => {
    expect(safeNextPath("/library?x=1")).toBe("/library?x=1")
    expect(safeNextPath("//evil.com")).toBe("/")
    expect(safeNextPath("https://evil.com")).toBe("/")
    expect(safeNextPath(null)).toBe("/")
  })
})

describe("Google sign-in", () => {
  it("signs state, remembers a safe next path, and expires it", () => {
    const now = Date.now()
    const state = createSignInState(SECRET, "/library", now)
    expect(readSignInState(state, SECRET, now)).toEqual({ next: "/library" })
    expect(readSignInState(createSignInState(SECRET, "//evil.com", now), SECRET, now)).toEqual({ next: "/" })
    expect(readSignInState(state, "another-secret-0123456789abcdef", now)).toBeNull()
    expect(readSignInState(state, SECRET, now + 11 * 60_000)).toBeNull()
    expect(readSignInState(state.replace(/.$/, (c) => (c === "A" ? "B" : "A")), SECRET, now)).toBeNull()
    expect(verifyOauthState(createOauthState(SECRET), SECRET)).toBe(true)
    expect(parseOauthState(createOauthState(SECRET, { mode: "drive", next: "/create" }), SECRET)).toEqual({
      mode: "drive",
      next: "/create",
    })
    expect(parseOauthState(createOauthState(SECRET, { mode: "drive", next: "//evil.com" }), SECRET)).toEqual({
      mode: "drive",
      next: "/",
    })
  })

  it("builds the redirect URI from APP_URL", () => {
    expect(signInRedirectUri({ APP_URL: "https://cleepsy.app/" } as unknown as NodeJS.ProcessEnv)).toBe("https://cleepsy.app/api/auth/google/callback")
  })

  it("never enables dev login in production", () => {
    expect(devLoginEnabled({ NODE_ENV: "development", AUTH_DEV_LOGIN: "true" } as unknown as NodeJS.ProcessEnv)).toBe(true)
    expect(devLoginEnabled({ NODE_ENV: "production", AUTH_DEV_LOGIN: "true" } as unknown as NodeJS.ProcessEnv)).toBe(false)
    expect(devLoginEnabled({ NODE_ENV: "development" } as unknown as NodeJS.ProcessEnv)).toBe(false)
  })
})

describe("invite gate", () => {
  it("verifies invite codes case-insensitively and rejects wrong or empty codes", () => {
    expect(verifyInviteCode("SRJDBY", "SRJDBY")).toBe(true)
    expect(verifyInviteCode(" srjdby ", "SRJDBY")).toBe(true)
    expect(verifyInviteCode("WRONG1", "SRJDBY")).toBe(false)
    expect(verifyInviteCode("", "SRJDBY")).toBe(false)
    expect(verifyInviteCode("SRJDBY", "")).toBe(false)
  })

  it("signs, verifies, expires, and invalidates tokens when INVITE_CODE changes", () => {
    const now = Date.now()
    const token = signInviteToken(SECRET, "SRJDBY", now, 60)
    expect(verifyInviteToken(token, SECRET, "SRJDBY", now)).toBe(true)
    expect(verifyInviteToken(token, "another-secret-0123456789abcdef", "SRJDBY", now)).toBe(false)
    expect(verifyInviteToken(token, SECRET, "OTHER1", now)).toBe(false)
    expect(verifyInviteToken(token, SECRET, "SRJDBY", now + 61_000)).toBe(false)
    expect(verifyInviteToken(token.replace(/.$/, (c) => (c === "A" ? "B" : "A")), SECRET, "SRJDBY", now)).toBe(false)
    expect(verifyInviteToken("", SECRET, "SRJDBY", now)).toBe(false)
  })

  it("allows through only when INVITE_CODE is unset or cookie is valid", () => {
    const now = Date.now()
    expect(hasValidInvite(undefined, { SESSION_SECRET: SECRET } as unknown as NodeJS.ProcessEnv, now)).toBe(true)
    const envWithInvite = { SESSION_SECRET: SECRET, INVITE_CODE: "SRJDBY" } as unknown as NodeJS.ProcessEnv
    expect(hasValidInvite(undefined, envWithInvite, now)).toBe(false)
    const token = signInviteToken(SECRET, "SRJDBY", now)
    expect(hasValidInvite(token, envWithInvite, now)).toBe(true)
  })
})

describe("API host and origin check", () => {
  it("accepts allowlisted tunnel hosts with a matching origin", () => {
    const previous = process.env.ALLOWED_HOSTS
    process.env.ALLOWED_HOSTS = "*.trycloudflare.com"
    try {
      const ok = new Request("http://x/api", { headers: { host: "a-b.trycloudflare.com", origin: "https://a-b.trycloudflare.com" } })
      expect(() => assertLocalhost(ok)).not.toThrow()
      const cross = new Request("http://x/api", { headers: { host: "a-b.trycloudflare.com", origin: "https://c-d.trycloudflare.com" } })
      expect(() => assertLocalhost(cross)).toThrow(/Cross-origin/)
      const bad = new Request("http://x/api", { headers: { host: "evil.com" } })
      expect(() => assertLocalhost(bad)).toThrow(/not allowed/)
      const localOk = new Request("http://x/api", { headers: { host: "127.0.0.1:43123", origin: "http://localhost:43123" } })
      expect(() => assertLocalhost(localOk)).not.toThrow()
    } finally {
      if (previous === undefined) delete process.env.ALLOWED_HOSTS
      else process.env.ALLOWED_HOSTS = previous
    }
  })
})

describe("login rate limit", () => {
  it("allows 5 attempts per minute per key", () => {
    const limiter = createRateLimiter(5, 60_000)
    const t = 1_000_000
    for (let i = 0; i < 5; i++) expect(limiter.hit("ip", t)).toBe(0)
    expect(limiter.hit("ip", t + 1000)).toBeGreaterThan(0)
    expect(limiter.hit("other", t + 1000)).toBe(0)
    expect(limiter.hit("ip", t + 61_000)).toBe(0)
  })
})

describe("accounts", () => {
  it("creates users once, matches by Google id, and follows ADMIN_EMAILS", async () => {
    const { tempDb } = await import("./helpers/db")
    const { db, close } = await tempDb()
    try {
      const admins = parseAdminEmails(" Boss@Example.com ,ops@example.com")
      const first = await upsertSignedInUser(db, { email: "Boss@example.com", googleSub: "g-1", name: "Boss" }, admins)
      expect(first.role).toBe("admin")
      expect(first.email).toBe("boss@example.com")
      const again = await upsertSignedInUser(db, { email: "boss+new@example.com", googleSub: "g-1" }, new Set())
      expect(again.id).toBe(first.id)
      expect(again.role).toBe("user")
      expect(await db.user.count()).toBe(1)
      expect(await db.userSetting.count()).toBe(1)
      await expect(upsertSignedInUser(db, { email: "not-an-email" })).rejects.toThrow()
    } finally {
      await close()
    }
  })

  it("starts only one video per user when requests race", async () => {
    const { tempDb } = await import("./helpers/db")
    const { enqueueJob, hasActiveVideoJob, startVideoExclusive } = await import("../src/lib/queue/store")
    const { db, close, user } = await tempDb()
    try {
      const alice = await user("racer@example.com")
      const bob = await user("other@example.com")
      const start = (userId: string, status = "imported") =>
        startVideoExclusive(db, userId, async (tx) => {
          const video = await tx.sourceVideo.create({
            data: { userId, title: "R", sourceType: "youtube", status, permissionConfirmed: true, permissionText: "yes", permissionConfirmedAt: new Date() },
          })
          await enqueueJob(tx, { type: "import_youtube", sourceVideoId: video.id, unique: true })
          return video
        })
      // A double click and three more tabs, all at once.
      const results = await Promise.allSettled(Array.from({ length: 5 }, () => start(alice.id)))
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
      expect(results.filter((result) => result.status === "rejected").every((result) => /one at a time/.test(String((result as PromiseRejectedResult).reason)))).toBe(true)
      expect(await db.sourceVideo.count({ where: { userId: alice.id } })).toBe(1)
      // Another user is not blocked.
      await expect(start(bob.id)).resolves.toBeTruthy()

      // A file still uploading holds the slot too.
      const carol = await user("carol@example.com")
      await db.sourceVideo.create({
        data: { userId: carol.id, title: "U", sourceType: "upload", status: "uploading", permissionConfirmed: true, permissionText: "yes", permissionConfirmedAt: new Date() },
      })
      expect(await hasActiveVideoJob(db, carol.id)).toBe(true)
      expect(await hasActiveVideoJob(db, carol.id, new Date(Date.now() + 3 * 60 * 60 * 1000))).toBe(false)
    } finally {
      await close()
    }
  })

  it("keeps each user's settings, jobs and channel apart", async () => {
    const { tempDb } = await import("./helpers/db")
    const { getSettings, updateSettings } = await import("../src/lib/settings/store")
    const { enqueueJob, hasActiveVideoJob } = await import("../src/lib/queue/store")
    const { db, close, user } = await tempDb()
    try {
      const alice = await user("alice@example.com")
      const bob = await user("bob@example.com")
      const admin = await user("admin@example.com", "admin")
      await updateSettings(db, alice, { clipsPerVideo: 8, scheduleTime: "07:30" })
      expect((await getSettings(db, alice.id)).clipsPerVideo).toBe(8)
      expect((await getSettings(db, bob.id)).clipsPerVideo).toBe(5)

      // Server settings: users may echo them back unchanged, but only admins may change them.
      const current = await getSettings(db, bob.id)
      await expect(updateSettings(db, bob, { ffmpegCrf: current.ffmpegCrf, clipsPerVideo: 4 })).resolves.toBeTruthy()
      await expect(updateSettings(db, bob, { ffmpegCrf: 30 })).rejects.toThrow(/admin/)
      await expect(updateSettings(db, bob, { ollamaModel: "other" })).rejects.toThrow(/admin/)
      await updateSettings(db, admin, { ffmpegCrf: 30 })
      expect((await getSettings(db, bob.id)).ffmpegCrf).toBe(30)

      await db.platformConnection.create({
        data: { userId: alice.id, platform: "youtube", accessTokenEnc: "x", accountId: "UC-alice", accountName: "Alice Plays" },
      })
      expect((await getSettings(db, alice.id)).youtubeChannelTitle).toBe("Alice Plays")
      expect((await getSettings(db, bob.id)).youtubeChannelTitle).toBe("")

      const video = await db.sourceVideo.create({
        data: { userId: alice.id, title: "A", sourceType: "upload", permissionConfirmed: true, permissionText: "yes", permissionConfirmedAt: new Date() },
      })
      const queued = await enqueueJob(db, { type: "process_video", sourceVideoId: video.id })
      expect(queued.job.userId).toBe(alice.id)
      expect(await hasActiveVideoJob(db, alice.id)).toBe(true)
      expect(await hasActiveVideoJob(db, bob.id)).toBe(false)
      expect(await db.clip.findFirst({ where: { sourceVideoId: video.id, userId: bob.id } })).toBeNull()
    } finally {
      await close()
    }
  })
})

describe("settings first load", () => {
  it("getSettings survives concurrent first calls", async () => {
    const { tempDb } = await import("./helpers/db")
    const { getSettings } = await import("../src/lib/settings/store")
    const { db, close } = await tempDb()
    try {
      await db.appSetting.deleteMany({})
      const rows = await Promise.all(Array.from({ length: 8 }, () => getSettings(db)))
      expect(rows.every((row) => row.id === "default")).toBe(true)
      expect(await db.appSetting.count()).toBe(1)
    } finally {
      await close()
    }
  })
})
