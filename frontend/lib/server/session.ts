import "server-only"

import { createHash } from "node:crypto"
import type { NextRequest, NextResponse } from "next/server"

/** FastAPI base URL, only known to the Next.js server. */
export const BACKEND_URL = (process.env.BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "")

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

/** Headers the backend uses for logging and per-client rate limits. */
export function forwardedHeaders(request: NextRequest): Record<string, string> {
  const headers: Record<string, string> = {}
  const forwarded =
    request.headers.get("x-forwarded-for") ?? request.headers.get("x-real-ip") ?? ""
  if (forwarded) headers["X-Forwarded-For"] = forwarded
  const requestId = request.headers.get("x-request-id")
  if (requestId) headers["X-Request-ID"] = requestId.slice(0, 100)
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
const refreshes = new Map<string, { at: number; promise: Promise<Tokens | null> }>()
const REFRESH_REUSE_MS = 30_000

export function refreshTokens(refreshToken: string, headers: Record<string, string> = {}) {
  const key = createHash("sha256").update(refreshToken).digest("hex")
  const now = Date.now()

  for (const [k, v] of refreshes) if (now - v.at > REFRESH_REUSE_MS) refreshes.delete(k)

  const existing = refreshes.get(key)
  if (existing) return existing.promise

  const promise = fetch(`${BACKEND_URL}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ refresh_token: refreshToken }),
    cache: "no-store",
  })
    .then(async (res) => (res.ok ? ((await res.json()) as Tokens) : null))
    .catch(() => null)

  refreshes.set(key, { at: now, promise })
  return promise
}
