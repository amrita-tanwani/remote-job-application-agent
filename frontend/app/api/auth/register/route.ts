import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"

import { backendMessage } from "@/lib/server/backend-error"
import {
  BACKEND_URL,
  forwardedHeaders,
  isSameOrigin,
  setSessionCookies,
  type Tokens,
} from "@/lib/server/session"

const credentials = z.object({
  email: z.email().max(255),
  password: z.string().min(8).max(128),
})

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ message: "Cross-site request blocked." }, { status: 403 })
  }

  const parsed = credentials.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { message: "Use a valid email and a password of at least 8 characters." },
      { status: 400 },
    )
  }

  const headers = { "Content-Type": "application/json", ...forwardedHeaders(request) }
  const body = JSON.stringify(parsed.data)

  try {
    const created = await fetch(`${BACKEND_URL}/api/v1/auth/register`, {
      method: "POST",
      headers,
      body,
      cache: "no-store",
    })
    if (!created.ok) {
      const message = await backendMessage(created, "Could not create the account.")
      return NextResponse.json({ message }, { status: created.status })
    }

    const login = await fetch(`${BACKEND_URL}/api/v1/auth/login`, {
      method: "POST",
      headers,
      body,
      cache: "no-store",
    })
    if (!login.ok) {
      return NextResponse.json({ ok: true, signedIn: false })
    }

    const response = NextResponse.json({ ok: true, signedIn: true })
    setSessionCookies(response, (await login.json()) as Tokens)
    return response
  } catch {
    return NextResponse.json({ message: "The service is unavailable. Try again shortly." }, { status: 503 })
  }
}
