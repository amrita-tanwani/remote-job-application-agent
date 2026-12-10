import "server-only"

import { createHash } from "node:crypto"
import type { NextRequest, NextResponse } from "next/server"

/** FastAPI base URL, only known to the Next.js server. */
export const BACKEND_URL = (process.env.BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "")

// Proves to a publicly reachable backend (PROXY_SECRET there) that the
// request comes from this server. Must match the backend's value.
const PROXY_SECRET = process.env.BACKEND_PROXY_SECRET ?? ""

export const ACCESS_COOKIE = "relay_at"
export const REFRESH_COOKIE = "relay_rt"

// Slightly shorter than the backend lifetimes (15 min / 7 days).
const ACCESS_MAX_AGE = 14 * 60
const REFRESH_MAX_AGE = 7 * 24 * 60 * 60

const secureCookies =
  process.env.COOKIE_SECURE !== undefined
    ? process.env.COOKIE_SECURE === "true"
    : process.env.NODE_ENV === "production"

export type Tokens = { access_token: string; refresh_token: string }

export function setSessionCookies(response: NextResponse, tokens: Tokens) {
  const base = { httpOnly: true, secure: secureCookies, sameSite: "lax" as const, path: "/" }
  response.cookies.set(ACCESS_COOKIE, tokens.access_token, { ...base, maxAge: ACCESS_MAX_AGE })
  response.cookies.set(REFRESH_COOKIE, tokens.refresh_token, { ...base, maxAge: REFRESH_MAX_AGE })
}

export function clearSessionCookies(response: NextResponse) {
  response.cookies.set(ACCESS_COOKIE, "", { path: "/", maxAge: 0 })
  response.cookies.set(REFRESH_COOKIE, "", { path: "/", maxAge: 0 })
}

// Reverse proxies in front of Next.js that append to X-Forwarded-For
// (nginx, Caddy, a platform load balancer). Next.js keeps a client-supplied
// X-Forwarded-For as is, so only the entry the nearest trusted proxy wrote
// can be believed: the TRUSTED_PROXY_COUNT-th from the right. With 0, no
// client IP is forwarded and the backend rate-limits by the Next.js address.
const TRUSTED_PROXY_COUNT = Math.max(0, Number.parseInt(process.env.TRUSTED_PROXY_COUNT ?? "1", 10) || 0)

export function clientIp(request: NextRequest): string | null {
  if (TRUSTED_PROXY_COUNT === 0) return null
  const chain = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
  const ip = chain[chain.length - TRUSTED_PROXY_COUNT]
  return ip && /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : null
}

/** Headers the backend uses for logging and per-client rate limits. */
export function forwardedHeaders(request: NextRequest): Record<string, string> {
  const headers: Record<string, string> = {}
  if (PROXY_SECRET) headers["X-Relay-Proxy"] = PROXY_SECRET
  const ip = clientIp(request)
  if (ip) headers["X-Forwarded-For"] = ip
  const requestId = request.headers.get("x-request-id")
  if (requestId && /^[\w.-]{1,100}$/.test(requestId)) headers["X-Request-ID"] = requestId
  return headers
}

/**
 * Reject cross-site state-changing requests. SameSite=Lax already keeps the
 * cookies off most of them; this also covers same-site subdomains.
 */
export function isSameOrigin(request: NextRequest) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return true
  const origin = request.headers.get("origin")
  if (!origin) return request.headers.get("sec-fetch-site") !== "cross-site"
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host")
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

// Refresh tokens rotate, so parallel requests must share one refresh call.
// Results are kept briefly so requests that still carry the old cookie
// get the same new pair (single Node process; see README).
//
// Only a definite answer is cached. When the backend is down or returns a
// 5xx the refresh token is still valid, so the caller answers 503 and keeps
// the cookies; the next request tries again.
export type RefreshResult =
  | { status: "ok"; tokens: Tokens }
  | { status: "unauthorized" }
  | { status: "unavailable" }

const refreshes = new Map<string, { at: number; promise: Promise<RefreshResult> }>()
const REFRESH_REUSE_MS = 30_000

export function refreshTokens(
  refreshToken: string,
  headers: Record<string, string> = {},
): Promise<RefreshResult> {
  const key = createHash("sha256").update(refreshToken).digest("hex")
  const now = Date.now()

  for (const [k, v] of refreshes) if (now - v.at > REFRESH_REUSE_MS) refreshes.delete(k)

  const existing = refreshes.get(key)
  if (existing) return existing.promise

  const promise: Promise<RefreshResult> = fetch(`${BACKEND_URL}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ refresh_token: refreshToken }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  })
    .then(async (res): Promise<RefreshResult> => {
      if (res.ok) return { status: "ok", tokens: (await res.json()) as Tokens }
      // 401/403: the token is revoked, expired or reused. 422: malformed.
      if (res.status === 401 || res.status === 403 || res.status === 422) {
        return { status: "unauthorized" }
      }
      return { status: "unavailable" }
    })
    .catch((): RefreshResult => ({ status: "unavailable" }))

  refreshes.set(key, { at: now, promise })
  // Let in-flight callers share the attempt, but don't remember a failure.
  promise.then((result) => {
    if (result.status === "unavailable" && refreshes.get(key)?.promise === promise) {
      refreshes.delete(key)
    }
  })
  return promise
}
