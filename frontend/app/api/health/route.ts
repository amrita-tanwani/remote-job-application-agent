import { NextResponse } from "next/server"

import { BACKEND_URL } from "@/lib/server/session"

/** Public status check used by the footer status line. */
export async function GET() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/v1/ready`, {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    })
    return NextResponse.json({ status: res.ok ? "operational" : "degraded" }, { status: 200 })
  } catch {
    return NextResponse.json({ status: "down" }, { status: 200 })
  }
}
