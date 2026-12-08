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
  email: z.string().trim().min(5).max(255),
  password: z.string().min(8).max(128),
})

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ message: "Cross-site request blocked." }, { status: 403 })
  }

  const parsed = credentials.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ message: "Enter a valid email and password." }, { status: 400 })
  }

  let res: Response
  try {
    res = await fetch(`${BACKEND_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...forwardedHeaders(request) },
      body: JSON.stringify(parsed.data),
      cache: "no-store",
    })
  } catch {
    return NextResponse.json({ message: "The service is unavailable. Try again shortly." }, { status: 503 })
  }

  if (!res.ok) {
    const message = await backendMessage(res, "Sign in failed.")
    return NextResponse.json({ message }, { status: res.status })
  }

  const response = NextResponse.json({ ok: true })
  setSessionCookies(response, (await res.json()) as Tokens)
  return response
}
