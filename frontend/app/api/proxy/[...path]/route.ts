import { NextResponse, type NextRequest } from "next/server"

import {
  ACCESS_COOKIE,
  BACKEND_URL,
  REFRESH_COOKIE,
  clearSessionCookies,
  forwardedHeaders,
  isSameOrigin,
  refreshTokens,
  setSessionCookies,
  type Tokens,
} from "@/lib/server/session"

/**
 * Same-origin proxy to the FastAPI backend (/api/proxy/<path> -> /api/v1/<path>).
 * The browser only holds httpOnly cookies; this handler attaches the bearer
 * token, refreshes it when it expires and streams the response back
 * (JSON, CSV downloads and server-sent events alike).
 */

const REQUEST_HEADERS = ["content-type", "accept", "idempotency-key", "x-request-id"]
const RESPONSE_HEADERS = [
  "content-type",
  "content-disposition",
  "cache-control",
  "x-request-id",
  "retry-after",
]

// Token endpoints are handled by /api/auth/* so tokens never reach the browser.
// Extension client endpoints take an extension token, not the session; a
// 401 from them must not end the session here (/api/ext/* serves them).
const BLOCKED = /^(auth\/(login|register|refresh|logout)|extension\/client(\/.*)?)$/

type Context = { params: Promise<{ path: string[] }> }

// Same limits as the backend. The body is buffered (a 401 retry has to
// resend it), so stop reading as soon as it is too large.
const MAX_UPLOAD_BYTES = 6 * 1024 * 1024
const MAX_BODY_BYTES = 1 * 1024 * 1024

async function readCapped(request: NextRequest, limit: number): Promise<ArrayBuffer | null> {
  const declared = Number(request.headers.get("content-length") ?? "0")
  if (declared > limit) return null
  if (!request.body) return new ArrayBuffer(0)

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out.buffer
}

async function handle(request: NextRequest, { params }: Context) {
  const { path } = await params
  const joined = path.map(encodeURIComponent).join("/")

  // Check the decoded form too: the backend decodes %2F back into "/".
  if (
    BLOCKED.test(joined) ||
    BLOCKED.test(path.join("/")) ||
    path.some((part) => part === ".." || part === "." || part.includes("/") || part.includes("\\"))
  ) {
    return NextResponse.json({ message: "Not found." }, { status: 404 })
  }

  if (!isSameOrigin(request)) {
    return NextResponse.json({ message: "Cross-site request blocked." }, { status: 403 })
  }

  const target = `${BACKEND_URL}/api/v1/${joined}${request.nextUrl.search}`
  let body: ArrayBuffer | undefined
  if (!["GET", "HEAD"].includes(request.method)) {
    const limit = request.method === "POST" && joined === "resumes" ? MAX_UPLOAD_BYTES : MAX_BODY_BYTES
    body = (await readCapped(request, limit)) ?? undefined
    if (!body) {
      return NextResponse.json(
        { code: "payload_too_large", message: `The request is larger than ${limit / 1024 / 1024} MB.` },
        { status: 413 },
      )
    }
  }

  const baseHeaders: Record<string, string> = forwardedHeaders(request)
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name)
    if (value) baseHeaders[name] = value
  }

  let accessToken = request.cookies.get(ACCESS_COOKIE)?.value
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value
  let renewed: Tokens | null = null

  if (!accessToken && !refreshToken) {
    return unauthorized()
  }

  if (!accessToken && refreshToken) {
    const result = await refreshTokens(refreshToken, forwardedHeaders(request))
    if (result.status === "unauthorized") return unauthorized()
    if (result.status === "unavailable") return unavailable()
    renewed = result.tokens
    accessToken = renewed.access_token
  }

  const send = (token: string) =>
    fetch(target, {
      method: request.method,
      headers: { ...baseHeaders, Authorization: `Bearer ${token}` },
      body,
      cache: "no-store",
      redirect: "manual",
      signal: request.signal,
    })

  let upstream: Response
  try {
    upstream = await send(accessToken!)

    // Expired access token: refresh once and retry.
    if (upstream.status === 401 && refreshToken && !renewed) {
      const result = await refreshTokens(refreshToken, forwardedHeaders(request))
      if (result.status === "unauthorized") return unauthorized()
      if (result.status === "unavailable") return unavailable()
      renewed = result.tokens
      upstream = await send(renewed.access_token)
    }
  } catch (error) {
    if (request.signal.aborted) return new NextResponse(null, { status: 499 })
    console.error("Backend request failed", error)
    return unavailable()
  }

  if (upstream.status === 401) return unauthorized()

  const headers = new Headers()
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) headers.set(name, value)
  }
  if (headers.get("content-type")?.includes("text/event-stream")) {
    headers.set("Cache-Control", "no-cache, no-transform")
    headers.set("X-Accel-Buffering", "no")
  }

  const response = new NextResponse(upstream.body, { status: upstream.status, headers })
  if (renewed) setSessionCookies(response, renewed)
  return response
}

/** Backend down or failing: keep the session cookies so nobody is signed out. */
function unavailable() {
  return NextResponse.json(
    { code: "unavailable", message: "The service is unavailable. Try again shortly." },
    { status: 503, headers: { "Retry-After": "5" } },
  )
}

function unauthorized() {
  const response = NextResponse.json(
    { code: "unauthorized", message: "Your session has ended. Sign in again." },
    { status: 401 },
  )
  clearSessionCookies(response)
  return response
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE }
