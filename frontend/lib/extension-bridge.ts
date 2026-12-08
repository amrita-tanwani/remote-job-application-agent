"use client"

import { useCallback, useEffect, useState } from "react"

/**
 * Talks to the Relay browser extension through window messages. The
 * extension injects a small script into this app's pages only (the address
 * set in its popup); job sites never see these messages.
 *
 * The page never hands the extension a URL or any data: it only asks it to
 * open the application armed on the server. The extension reads the job
 * link from the backend with its own token.
 */

const APP = "relay-app"
const EXT = "relay-extension"

export type ExtensionStatus =
  | { state: "checking" }
  | { state: "missing" }
  | { state: "ready"; paired: boolean; email: string | null; version: string | null }

export type OpenResult = { ok: true; host: string | null } | { ok: false; error: string }

type ExtensionMessage = {
  source: typeof EXT
  type: "status" | "result"
  requestId?: string
  paired?: boolean
  email?: string | null
  version?: string | null
  ok?: boolean
  error?: string
  host?: string | null
}

function fromExtension(event: MessageEvent): ExtensionMessage | null {
  if (event.source !== window || event.origin !== window.location.origin) return null
  const data = event.data as ExtensionMessage | null
  return data && typeof data === "object" && data.source === EXT ? data : null
}

function requestId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function ping() {
  window.postMessage({ source: APP, type: "ping" }, window.location.origin)
}

export function useExtensionBridge() {
  const [status, setStatus] = useState<ExtensionStatus>({ state: "checking" })

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = fromExtension(event)
      if (data?.type !== "status") return
      setStatus({
        state: "ready",
        paired: Boolean(data.paired),
        email: data.email ?? null,
        version: data.version ?? null,
      })
    }
    window.addEventListener("message", onMessage)

    // The extension's script can load after the page: ask twice.
    ping()
    const retry = window.setTimeout(ping, 500)
    const giveUp = window.setTimeout(
      () => setStatus((s) => (s.state === "checking" ? { state: "missing" } : s)),
      1500,
    )
    // Installed or connected in the meantime.
    window.addEventListener("focus", ping)

    return () => {
      window.removeEventListener("message", onMessage)
      window.removeEventListener("focus", ping)
      window.clearTimeout(retry)
      window.clearTimeout(giveUp)
    }
  }, [])

  /** Ask the extension to open the armed application in a new tab. */
  const openJob = useCallback(
    (sessionId: string) =>
      new Promise<OpenResult>((resolve) => {
        const id = requestId()
        const finish = (result: OpenResult) => {
          window.clearTimeout(timer)
          window.removeEventListener("message", onMessage)
          resolve(result)
        }
        const onMessage = (event: MessageEvent) => {
          const data = fromExtension(event)
          if (data?.type !== "result" || data.requestId !== id) return
          finish(
            data.ok
              ? { ok: true, host: data.host ?? null }
              : { ok: false, error: data.error || "The extension couldn't open the job." },
          )
        }
        const timer = window.setTimeout(
          () => finish({ ok: false, error: "The extension didn't answer. Reload this page and try again." }),
          15_000,
        )
        window.addEventListener("message", onMessage)
        window.postMessage({ source: APP, type: "open-job", sessionId, requestId: id }, window.location.origin)
      }),
    [],
  )

  return { status, openJob, recheck: ping }
}
