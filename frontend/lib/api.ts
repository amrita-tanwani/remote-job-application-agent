"use client"

/** Browser-side client for the backend, through the same-origin proxy. */

export class ApiError extends Error {
  status: number
  code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

function messageFrom(body: unknown, fallback: string) {
  if (body && typeof body === "object") {
    const b = body as { message?: unknown; detail?: unknown }
    if (typeof b.message === "string" && b.message) return b.message
    if (typeof b.detail === "string") return b.detail
    if (Array.isArray(b.detail)) {
      const first = b.detail[0] as { msg?: string; loc?: unknown[] } | undefined
      if (first?.msg) return first.msg
    }
  }
  return fallback
}

function onUnauthorized() {
  if (typeof window === "undefined") return
  const here = window.location.pathname + window.location.search
  if (!window.location.pathname.startsWith("/login")) {
    // Full reload on purpose: drops all cached data from the ended session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/login?next=${encodeURIComponent(here)}&expired=1`
  }
}

export async function apiFetch(path: string, init: RequestInit = {}) {
  let res: Response
  try {
    res = await fetch(`/api/proxy/${path.replace(/^\//, "")}`, {
      ...init,
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    })
  } catch {
    throw new ApiError("Network error. Check your connection and try again.", 0)
  }

  if (res.status === 401) {
    onUnauthorized()
    throw new ApiError("Your session has ended. Sign in again.", 401, "unauthorized")
  }

  if (!res.ok) {
    const body = await res.json().catch(() => null)
    const fallback =
      res.status === 429
        ? "Too many requests. Wait a minute and try again."
        : res.status >= 500
          ? "Something went wrong on our side. Try again."
          : "Request failed."
    throw new ApiError(messageFrom(body, fallback), res.status, (body as { code?: string })?.code)
  }

  return res
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, init)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const json = (data: unknown) => JSON.stringify(data)

export async function authRequest(path: "login" | "register" | "logout", body?: unknown) {
  const res = await fetch(`/api/auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(messageFrom(data, "Request failed."), res.status)
  return data as { ok: boolean; signedIn?: boolean }
}

/**
 * Read a server-sent event stream through the proxy (fetch-based, so the
 * session refresh in the proxy applies). Returns an abort function.
 */
export function streamEvents(
  path: string,
  onEvent: (event: string, data: unknown) => void,
  onDone: (error?: Error) => void,
) {
  const controller = new AbortController()

  ;(async () => {
    try {
      const res = await apiFetch(path, {
        headers: { Accept: "text/event-stream" },
        signal: controller.signal,
      })
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ""
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value
        let index: number
        while ((index = buffer.indexOf("\n\n")) >= 0) {
          const chunk = buffer.slice(0, index)
          buffer = buffer.slice(index + 2)
          let event = "message"
          const data: string[] = []
          for (const line of chunk.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim()
            else if (line.startsWith("data:")) data.push(line.slice(5).trim())
          }
          if (!data.length) continue
          let parsed: unknown = data.join("\n")
          try {
            parsed = JSON.parse(parsed as string)
          } catch {
            // keep text
          }
          onEvent(event, parsed)
        }
      }
      onDone()
    } catch (error) {
      if (controller.signal.aborted) return
      onDone(error instanceof Error ? error : new Error("Stream failed"))
    }
  })()

  return () => controller.abort()
}
