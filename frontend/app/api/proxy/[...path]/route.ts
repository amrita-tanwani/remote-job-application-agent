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
const BLOCKED = /^auth\/(login|register|refresh|logout)$/

type Context = { params: Promise<{ path: string[] }> }

async function handle(request: NextRequest, { params }: Context) {
  const { path } = await params
  const joined = path.map(encodeURIComponent).join("/")

  if (BLOCKED.test(joined) || path.some((part) => part === ".." || part === ".")) {
    return NextResponse.json({ message: "Not found." }, { status: 404 })
  }

  if (!isSameOrigin(request)) {
    return NextResponse.json({ message: "Cross-site request blocked." }, { status: 403 })
  }

  const target = `${BACKEND_URL}/api/v1/${joined}${request.nextUrl.search}`
  const body = ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer()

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
    renewed = await refreshTokens(refreshToken, forwardedHeaders(request))
    if (!renewed) return unauthorized()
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
      renewed = await refreshTokens(refreshToken, forwardedHeaders(request))
      if (!renewed) return unauthorized()
      upstream = await send(renewed.access_token)
    }
  } catch (error) {
    if (request.signal.aborted) return new NextResponse(null, { status: 499 })
    console.error("Backend request failed", error)
    return NextResponse.json(
      { message: "The service is unavailable. Try again shortly." },
      { status: 503 },
    )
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

function unauthorized() {
  const response = NextResponse.json(
    { code: "unauthorized", message: "Your session has ended. Sign in again." },
    { status: 401 },
  )
  clearSessionCookies(response)
  return response
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE }
