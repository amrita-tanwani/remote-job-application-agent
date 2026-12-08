import { NextResponse, type NextRequest } from "next/server"

import {
  BACKEND_URL,
  REFRESH_COOKIE,
  clearSessionCookies,
  forwardedHeaders,
  isSameOrigin,
} from "@/lib/server/session"

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ message: "Cross-site request blocked." }, { status: 403 })
  }

  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value

  if (refreshToken) {
    // Revoke server-side; sign out locally even if this fails.
    await fetch(`${BACKEND_URL}/api/v1/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...forwardedHeaders(request) },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
    }).catch(() => undefined)
  }

  const response = NextResponse.json({ ok: true })
  clearSessionCookies(response)
  return response
}
