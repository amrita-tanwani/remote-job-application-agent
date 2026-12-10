import { NextResponse, type NextRequest } from "next/server"

import { backendMessage } from "@/lib/server/backend-error"
import {
  ACCESS_COOKIE,
  BACKEND_URL,
  REFRESH_COOKIE,
  forwardedHeaders,
  refreshTokens,
  setSessionCookies,
  type Tokens,
} from "@/lib/server/session"

/**
 * Google sends the browser here after "Connect Gmail" (register this URL as
 * the OAuth client's redirect URI and as GOOGLE_OAUTH_REDIRECT_URI on the
 * backend). The session cookies (SameSite=Lax) come along on this top-level
 * navigation, so the backend sees the signed-in user and checks the OAuth
 * state belongs to them.
 *
 * The outcome goes back to the Settings page in a short-lived cookie rather
 * than the URL, so nobody can craft a link that shows arbitrary text there.
 */

// Read (and cleared) by components/app/mail-settings.tsx.
const RESULT_COOKIE = "relay_gmail_result"

function finish(request: NextRequest, ok: boolean, message: string, tokens?: Tokens | null) {
  const response = NextResponse.redirect(new URL("/settings#email", request.url), 303)
  response.cookies.set(RESULT_COOKIE, JSON.stringify({ ok, message }), {
    path: "/",
    maxAge: 120,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
  })
  if (tokens) setSessionCookies(response, tokens)
  return response
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const code = params.get("code")
  const state = params.get("state")
  const error = params.get("error")

  if (error) {
    const message = error === "access_denied" ? "Gmail wasn't connected: access was declined." : "Gmail sign-in failed."
    return finish(request, false, message)
  }
  if (!code || !state || code.length > 2048 || state.length > 4096) {
    return finish(request, false, "Gmail sign-in failed. Try Connect Gmail again.")
  }

  let accessToken = request.cookies.get(ACCESS_COOKIE)?.value
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value
  let renewed: Tokens | null = null

  if (!accessToken && !refreshToken) {
    return NextResponse.redirect(new URL("/login?next=%2Fsettings", request.url), 303)
  }

  const renew = async () => {
    if (!refreshToken) return false
    const result = await refreshTokens(refreshToken, forwardedHeaders(request))
    if (result.status !== "ok") return false
    renewed = result.tokens
    accessToken = renewed.access_token
    return true
  }

  if (!accessToken && !(await renew())) {
    return NextResponse.redirect(new URL("/login?next=%2Fsettings", request.url), 303)
  }

  const send = (token: string) =>
    fetch(`${BACKEND_URL}/api/v1/mail/google/connect`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...forwardedHeaders(request) },
      body: JSON.stringify({ code, state }),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(45_000),
    })

  let res: Response
  try {
    res = await send(accessToken!)
    if (res.status === 401 && !renewed && (await renew())) {
      res = await send(accessToken!)
    }
  } catch (err) {
    console.error("Gmail connect request failed", err)
    return finish(request, false, "The service is unavailable. Try Connect Gmail again shortly.", renewed)
  }

  if (res.status === 401) {
    return NextResponse.redirect(new URL("/login?next=%2Fsettings", request.url), 303)
  }
  if (!res.ok) {
    return finish(request, false, await backendMessage(res, "Gmail couldn't be connected."), renewed)
  }

  const body = (await res.json().catch(() => null)) as { settings?: { from_email?: string } } | null
  const email = body?.settings?.from_email
  return finish(request, true, email ? `Gmail connected: ${email}.` : "Gmail connected.", renewed)
}
