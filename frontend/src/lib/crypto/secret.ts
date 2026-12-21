import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"

export function encryptionKey(material: string): Buffer {
  if (!material || material.length < 16) {
    throw new Error("TOKEN_ENCRYPTION_KEY must be at least 16 characters.")
  }
  return createHash("sha256").update(material).digest()
}

export function encryptString(plain: string, material: string): string {
  const key = encryptionKey(material)
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([iv, tag, ciphertext]).toString("base64")
}

export function decryptString(payload: string, material: string): string {
  const key = encryptionKey(material)
  const buf = Buffer.from(payload, "base64")
  if (buf.length < 12 + 16) throw new Error("Encrypted payload is truncated.")
  const iv = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const ciphertext = buf.subarray(28)
  const decipher = createDecipheriv("aes-256-gcm", key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8")
}

export function requireEncryptionKey(): string {
  const key = process.env.TOKEN_ENCRYPTION_KEY || ""
  if (key.length < 16) {
    throw new Error("Set TOKEN_ENCRYPTION_KEY in .env.local before connecting YouTube.")
  }
  return key
}
