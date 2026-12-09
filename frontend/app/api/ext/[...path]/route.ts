import { NextResponse, type NextRequest } from "next/server"

import { BACKEND_URL, forwardedHeaders } from "@/lib/server/session"

/**
 * Relay for the browser extension (/api/ext/<path> ->
 * /api/v1/extension/client/<path>), so the extension only needs the app's
 * address and the backend stays private.
 *
 * The extension sends its own token (Authorization: Bearer rxt_...).
 * Session cookies are never forwarded: this route can't act as the
 * signed-in user, and the extension token works nowhere else.
 */

const RESPONSE_HEADERS = ["content-type", "content-disposition", "cache-control", "x-request-id", "retry-after"]

// Requests from the extension are tiny JSON bodies.
const MAX_BODY_BYTES = 16 * 1024

const ALLOWED = [
  /^pair$/,
  /^me$/,
  /^disconnect$/,
  /^session$/,
  /^sessions\/[0-9a-f-]{36}\/(kit|resume|submitted|cancel|answers|apply-email|learn)$/,
]

type Context = { params: Promise<{ path: string[] }> }

async function handle(request: NextRequest, { params }: Context) {
  const { path } = await params
  const joined = path.join("/")

  if (!ALLOWED.some((pattern) => pattern.test(joined))) {
    return NextResponse.json({ message: "Not found." }, { status: 404 })
  }

  const headers: Record<string, string> = { ...forwardedHeaders(request), Accept: "application/json" }
  const authorization = request.headers.get("authorization")
  if (authorization) headers.Authorization = authorization

  let body: string | undefined
  if (request.method === "POST") {
    if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) {
      return NextResponse.json({ message: "The request is too large." }, { status: 413 })
    }
    body = await request.text()
    if (body.length > MAX_BODY_BYTES) {
      return NextResponse.json({ message: "The request is too large." }, { status: 413 })
    }
    headers["Content-Type"] = "application/json"
  }

  let upstream: Response
  try {
    upstream = await fetch(`${BACKEND_URL}/api/v1/extension/client/${joined}`, {
      method: request.method,
      headers,
      body: body || undefined,
      cache: "no-store",
      redirect: "manual",
      signal: request.signal,
    })
  } catch (error) {
    if (request.signal.aborted) return new NextResponse(null, { status: 499 })
    console.error("Backend request failed", error)
    return NextResponse.json(
      { code: "unavailable", message: "The service is unavailable. Try again shortly." },
      { status: 503, headers: { "Retry-After": "5" } },
    )
  }

  const out = new Headers({ "Cache-Control": "no-store" })
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) out.set(name, value)
  }
  return new NextResponse(upstream.body, { status: upstream.status, headers: out })
}

export { handle as GET, handle as POST }
