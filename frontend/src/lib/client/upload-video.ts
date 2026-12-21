import { put as putBlobClient } from "@vercel/blob/client"

import { ApiError, api, redirectToLogin } from "@/components/format"
import { apiUrl } from "@/lib/api-client"

/**
 * Uploads a source video directly to Google Drive or Vercel Blob when hosted,
 * falling back to streaming XHR (`/api/videos/upload`) for local or R2 storage.
 */
export async function uploadSourceVideo(
  file: File,
  styleId: string,
  onProgress?: (fraction: number) => void,
): Promise<{ videoId: string; jobId: string }> {
  const init = await api<
    | { mode: "proxy" }
    | { mode: "blob"; videoId: string; key: string; token: string }
    | { mode: "gdrive"; videoId: string; uploadUrl: string }
  >("/api/videos/upload/init", {
    method: "POST",
    body: JSON.stringify({
      filename: file.name,
      contentType: file.type || "video/mp4",
      sizeBytes: file.size,
      styleId: styleId || "none",
      permissionConfirmed: true,
    }),
  })

  if (init.mode === "gdrive") {
    try {
      const fileId = await new Promise<string>((resolve, reject) => {
        const request = new XMLHttpRequest()
        request.open("PUT", init.uploadUrl)
        request.setRequestHeader("content-type", file.type || "video/mp4")
        request.upload.onprogress = (event) => {
          if (event.lengthComputable) onProgress?.(event.loaded / event.total)
        }
        request.onload = () => {
          try {
            const parsed = JSON.parse(request.responseText) as { id?: string }
            if (request.status >= 200 && request.status < 300 && parsed.id) {
              resolve(parsed.id)
              return
            }
          } catch {
            // fall through
          }
          reject(new ApiError(request.status, `Google Drive upload failed (${request.status})`))
        }
        request.onerror = () => reject(new Error("Google Drive upload was interrupted."))
        request.send(file)
      })
      return await api<{ videoId: string; jobId: string }>("/api/videos/upload/complete", {
        method: "POST",
        body: JSON.stringify({ videoId: init.videoId, key: `gdrive:${fileId}` }),
      })
    } catch (error) {
      await fetch(apiUrl("/api/videos/upload/abort"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ videoId: init.videoId }),
      }).catch(() => undefined)
      throw error
    }
  }

  if (init.mode === "blob") {
    try {
      await putBlobClient(init.key, file, {
        access: "private",
        token: init.token,
        multipart: true,
        contentType: file.type || "video/mp4",
        onUploadProgress: ({ percentage }) => onProgress?.(Math.max(0, Math.min(1, percentage / 100))),
      })
      return await api<{ videoId: string; jobId: string }>("/api/videos/upload/complete", {
        method: "POST",
        body: JSON.stringify({ videoId: init.videoId, key: init.key }),
      })
    } catch (error) {
      await fetch(apiUrl("/api/videos/upload/abort"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ videoId: init.videoId }),
      }).catch(() => undefined)
      throw error
    }
  }

  return new Promise<{ videoId: string; jobId: string }>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open("POST", apiUrl("/api/videos/upload"))
    request.withCredentials = true
    request.setRequestHeader("x-permission-confirmed", "yes")
    request.setRequestHeader("x-filename", encodeURIComponent(file.name))
    request.setRequestHeader("x-style-id", styleId || "none")
    request.setRequestHeader("content-type", file.type || "application/octet-stream")
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total)
    }
    request.onload = () => {
      let body: { videoId?: string; jobId?: string; error?: string } = {}
      try {
        body = JSON.parse(request.responseText)
      } catch {
        // Fall through to the status check.
      }
      if (request.status === 401) redirectToLogin()
      if (request.status >= 200 && request.status < 300 && body.videoId && body.jobId) resolve({ videoId: body.videoId, jobId: body.jobId })
      else reject(new ApiError(request.status, body.error || `Upload failed (${request.status})`))
    }
    request.onerror = () => reject(new Error("The upload was interrupted."))
    request.send(file)
  })
}
