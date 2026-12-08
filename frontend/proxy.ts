import { NextResponse, type NextRequest } from "next/server"

// Cookie presence only gates navigation; the API proxy validates the tokens.
const SESSION_COOKIE = "relay_rt"

const APP_PREFIXES = [
  "/dashboard",
  "/resume",
  "/preferences",
  "/runs",
  "/matches",
  "/approvals",
  "/applications",
  "/activity",
  "/settings",
]

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  const signedIn = Boolean(request.cookies.get(SESSION_COOKIE)?.value)

  const isApp = APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))

  if (isApp && !signedIn) {
    const url = new URL("/login", request.url)
    url.searchParams.set("next", `${pathname}${search}`)
    return NextResponse.redirect(url)
  }

  if ((pathname === "/login" || pathname === "/register") && signedIn) {
    return NextResponse.redirect(new URL("/dashboard", request.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/resume/:path*",
    "/preferences/:path*",
    "/runs/:path*",
    "/matches/:path*",
    "/approvals/:path*",
    "/applications/:path*",
    "/activity/:path*",
    "/settings/:path*",
    "/login",
    "/register",
  ],
}
