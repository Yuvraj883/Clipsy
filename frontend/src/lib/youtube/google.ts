import { createReadStream } from "node:fs"

import { google } from "googleapis"

import { YOUTUBE_SCOPES } from "../constants"
import { decryptString, encryptString, requireEncryptionKey } from "../crypto/secret"
import type { PrismaClient } from "@prisma/client"
import { getServerSettings } from "../settings/store"
import type { InsertVideoInput, YoutubeClient } from "./service"

export function redirectUri() {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI
  const base = (process.env.APP_URL || `http://127.0.0.1:${process.env.APP_PORT || 43123}`).replace(/\/$/, "")
  return `${base}/api/youtube/callback`
}

const YOUTUBE = "youtube"
const GOOGLE_DRIVE = "google_drive"
export type GooglePlatform = typeof YOUTUBE | typeof GOOGLE_DRIVE

const connectionKey = (userId: string, platform: GooglePlatform = YOUTUBE) => ({
  userId_platform: { userId, platform },
})

export function youtubeConnection(db: PrismaClient, userId: string) {
  return db.platformConnection.findUnique({ where: connectionKey(userId, YOUTUBE) })
}

export function driveConnection(db: PrismaClient, userId: string) {
  return db.platformConnection.findUnique({ where: connectionKey(userId, GOOGLE_DRIVE) })
}

export async function googleCredentials(db: PrismaClient) {
  const settings = await getServerSettings(db)
  const clientId = process.env.GOOGLE_CLIENT_ID || settings.googleClientId
  let clientSecret = process.env.GOOGLE_CLIENT_SECRET || ""
  if (!clientSecret && settings.googleClientSecretEnc) {
    clientSecret = decryptString(settings.googleClientSecretEnc, requireEncryptionKey())
  }
  if (!clientId || !clientSecret) {
    throw new Error("Add your Google OAuth client id and secret in Settings or .env.local.")
  }
  return { clientId, clientSecret, settings }
}

export function oauthClient(clientId: string, clientSecret: string) {
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri())
}

export async function saveTokens(
  db: PrismaClient,
  userId: string,
  tokens: { access_token?: string | null; refresh_token?: string | null; expiry_date?: number | null; scope?: string | null; token_type?: string | null },
  platform: GooglePlatform = YOUTUBE,
) {
  const key = requireEncryptionKey()
  const current = await db.platformConnection.findUnique({ where: connectionKey(userId, platform) })
  const access = tokens.access_token || (current ? decryptString(current.accessTokenEnc, key) : "")
  const refresh =
    tokens.refresh_token || (current?.refreshTokenEnc ? decryptString(current.refreshTokenEnc, key) : "")
  if (!access) throw new Error("Google did not return an access token.")
  await db.platformConnection.upsert({
    where: connectionKey(userId, platform),
    create: {
      userId,
      platform,
      accessTokenEnc: encryptString(access, key),
      refreshTokenEnc: refresh ? encryptString(refresh, key) : "",
      expiryEpochMs: String(tokens.expiry_date ?? 0),
      scope: tokens.scope || YOUTUBE_SCOPES.join(" "),
      tokenType: tokens.token_type || "Bearer",
    },
    update: {
      accessTokenEnc: encryptString(access, key),
      refreshTokenEnc: refresh ? encryptString(refresh, key) : "",
      expiryEpochMs: String(tokens.expiry_date ?? current?.expiryEpochMs ?? 0),
      scope: tokens.scope || current?.scope || "",
      tokenType: tokens.token_type || "Bearer",
    },
  })
}

export async function authorizedClient(
  db: PrismaClient,
  userId: string,
  platform: GooglePlatform = YOUTUBE,
) {
  const { clientId, clientSecret } = await googleCredentials(db)
  const row = await db.platformConnection.findUnique({ where: connectionKey(userId, platform) })
  if (!row) throw new Error(platform === GOOGLE_DRIVE ? "Google Drive is not connected." : "YouTube is not connected.")
  const key = requireEncryptionKey()
  const auth = oauthClient(clientId, clientSecret)
  auth.setCredentials({
    access_token: decryptString(row.accessTokenEnc, key),
    refresh_token: row.refreshTokenEnc ? decryptString(row.refreshTokenEnc, key) : undefined,
    expiry_date: Number(row.expiryEpochMs || 0),
    token_type: row.tokenType,
    scope: row.scope,
  })
  auth.on("tokens", (tokens) => {
    void saveTokens(db, userId, tokens, platform).catch(() => {
      /* refreshed tokens are persisted on the next successful call path */
    })
  })
  return auth
}

/** Resolves an OAuth client with Drive `drive.file` scope (dedicated Drive link or YouTube link with Drive scope). */
export async function resolveDriveConnection(db: PrismaClient, userId: string) {
  const dedicated = await driveConnection(db, userId)
  if (dedicated) return { platform: GOOGLE_DRIVE as GooglePlatform, row: dedicated }
  const yt = await youtubeConnection(db, userId)
  if (yt && yt.scope.includes("drive.file")) return { platform: YOUTUBE as GooglePlatform, row: yt }
  return null
}

export async function hasUserDrive(db: PrismaClient, userId: string): Promise<boolean> {
  return Boolean(await resolveDriveConnection(db, userId))
}

export async function authorizedDriveClient(db: PrismaClient, userId: string) {
  const found = await resolveDriveConnection(db, userId)
  if (!found) throw new Error("Google Drive is not connected.")
  return authorizedClient(db, userId, found.platform)
}

export async function driveUserAccount(db: PrismaClient, userId: string): Promise<string> {
  const auth = await authorizedDriveClient(db, userId)
  const drive = google.drive({ version: "v3", auth })
  const about = await drive.about.get({ fields: "user(emailAddress,displayName)" })
  return about.data.user?.emailAddress || about.data.user?.displayName || "Google Drive"
}

export async function setDriveAccount(db: PrismaClient, userId: string, accountName: string) {
  await db.platformConnection.update({
    where: connectionKey(userId, GOOGLE_DRIVE),
    data: { accountName },
  })
}

export async function youtubeApi(db: PrismaClient, userId: string): Promise<YoutubeClient> {
  const auth = await authorizedClient(db, userId)
  const youtube = google.youtube({ version: "v3", auth })
  return {
    async insertVideo(input: InsertVideoInput) {
      const response = await youtube.videos.insert({
        part: ["snippet", "status"],
        requestBody: {
          snippet: {
            title: input.title,
            description: input.description,
            tags: input.tags,
            categoryId: input.categoryId || "20",
          },
          status: {
            privacyStatus: input.privacy,
            publishAt: input.publishAt || undefined,
            selfDeclaredMadeForKids: false,
          },
        },
        media: { body: createReadStream(input.filePath) },
      })
      const videoId = response.data.id
      if (!videoId) throw new Error("YouTube did not return a video id.")
      return { videoId }
    },
    async findExistingByMarker(marker: string) {
      const response = await youtube.search.list({
        part: ["id", "snippet"],
        forMine: true,
        q: marker,
        type: ["video"],
        maxResults: 5,
      })
      const found = response.data.items?.find((item) => item.id?.videoId && (item.snippet?.description || "").includes(marker))
      return found?.id?.videoId || null
    },
  }
}

export async function listMyChannels(db: PrismaClient, userId: string) {
  const auth = await authorizedClient(db, userId)
  const youtube = google.youtube({ version: "v3", auth })
  const response = await youtube.channels.list({ part: ["snippet"], mine: true, maxResults: 10 })
  return (response.data.items ?? []).map((item) => ({
    id: item.id || "",
    title: item.snippet?.title || "YouTube channel",
  })).filter((item) => item.id)
}

export async function setYoutubeChannel(db: PrismaClient, userId: string, channel: { id: string; title: string }) {
  await db.platformConnection.update({
    where: connectionKey(userId),
    data: { accountId: channel.id, accountName: channel.title },
  })
}

export async function revokeLocalConnection(
  db: PrismaClient,
  userId: string,
  platform: GooglePlatform = YOUTUBE,
) {
  const row = await db.platformConnection.findUnique({ where: connectionKey(userId, platform) })
  if (row) {
    try {
      const key = requireEncryptionKey()
      const token = row.refreshTokenEnc
        ? decryptString(row.refreshTokenEnc, key)
        : decryptString(row.accessTokenEnc, key)
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }),
      })
    } catch {
      /* local disconnect still proceeds */
    }
  }
  await db.platformConnection.deleteMany({ where: { userId, platform } })
}
