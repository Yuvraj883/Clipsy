import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import { Readable } from "node:stream"

export async function streamFile(request: Request, filePath: string, contentType = "video/mp4") {
  const info = await stat(filePath)
  const range = request.headers.get("range")
  if (!range) {
    const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream
    return new Response(stream, {
      headers: {
        "content-type": contentType,
        "content-length": String(info.size),
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=0",
      },
    })
  }
  const match = /bytes=(\d+)-(\d*)/.exec(range)
  if (!match) return new Response(null, { status: 416 })
  const start = Number(match[1])
  const end = match[2] ? Number(match[2]) : Math.max(0, info.size - 1)
  if (start >= info.size || end >= info.size || start > end) {
    return new Response(null, { status: 416, headers: { "content-range": `bytes */${info.size}` } })
  }
  const stream = Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream
  return new Response(stream, {
    status: 206,
    headers: {
      "content-type": contentType,
      "content-length": String(end - start + 1),
      "content-range": `bytes ${start}-${end}/${info.size}`,
      "accept-ranges": "bytes",
      "cache-control": "private, max-age=0",
    },
  })
}

/** Sends a stored object to the browser: a short-lived signed URL with remote storage, a ranged stream locally. */
export async function serveObject(
  request: Request,
  store: import("./storage/blob").BlobStore,
  key: string,
  options?: { downloadName?: string; contentType?: string },
) {
  const signed = await store.signedUrl(key, { expiresInSec: 3600, downloadName: options?.downloadName })
  if (signed) return new Response(null, { status: 302, headers: { location: signed, "cache-control": "private, no-store" } })
  if (store.streamResponse && key.startsWith("gdrive:")) {
    return store.streamResponse(request, key, options)
  }
  const filePath = store.localPath(key)
  if (!filePath) throw new Error("Storage has neither a URL nor a local file for this object.")
  return streamFile(request, filePath, options?.contentType)
}
