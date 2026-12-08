"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Loader2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { authRequest } from "@/lib/api"

const loginSchema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(8, "Passwords have at least 8 characters."),
})

const registerSchema = loginSchema.extend({
  password: z
    .string()
    .min(8, "Use at least 8 characters.")
    .max(128, "Use at most 128 characters."),
})

type Values = z.infer<typeof loginSchema>

/** Only allow same-site relative redirects after sign in. */
/** Only same-origin paths; anything else (//evil, /%09/evil, javascript:) goes to the dashboard. */
function safeNext(value: string | null) {
  const fallback = "/dashboard"
  if (!value || !value.startsWith("/") || /[\\\u0000-\u001f]/.test(value)) return fallback
  try {
    const url = new URL(value, window.location.origin)
    if (url.origin !== window.location.origin) return fallback
    if (url.pathname.startsWith("//") || /^\/(login|register)(\/|$)/.test(url.pathname)) return fallback
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter()
  const params = useSearchParams()
  const [error, setError] = useState<string | null>(null)
  const expired = params.get("expired") === "1"

  const form = useForm<Values>({
    resolver: zodResolver(mode === "login" ? loginSchema : registerSchema),
    defaultValues: { email: "", password: "" },
  })

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null)
    try {
      const result = await authRequest(mode, values)
      if (mode === "register" && result.signedIn === false) {
        router.replace("/login")
        return
      }
      router.replace(mode === "register" ? "/resume?welcome=1" : safeNext(params.get("next")))
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.")
    }
  })

  const { errors, isSubmitting } = form.formState

  return (
    <div>
      <p className="eyebrow">{mode === "login" ? "Sign in" : "Create account"}</p>
      <h1 className="display mt-3 text-[34px] leading-tight">
        {mode === "login" ? "Welcome back." : "Start your search."}
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {mode === "login"
          ? "Pick up your matches and pending approvals."
          : "Free during the alpha. You'll upload your resume next."}
      </p>

      {expired && !error && (
        <p className="mt-6 rounded-md border border-border bg-muted px-3 py-2.5 text-sm text-muted-foreground">
          Your session ended. Sign in again to continue.
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="mt-6 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            autoFocus
            aria-invalid={!!errors.email}
            {...form.register("email")}
          />
          {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            aria-invalid={!!errors.password}
            {...form.register("password")}
          />
          {errors.password ? (
            <p className="text-xs text-destructive">{errors.password.message}</p>
          ) : (
            mode === "register" && (
              <p className="text-xs text-muted-foreground">At least 8 characters.</p>
            )
          )}
        </div>
        <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="animate-spin" />}
          {mode === "login" ? "Sign in" : "Create account"}
        </Button>
      </form>

      <p className="mt-8 text-sm text-muted-foreground">
        {mode === "login" ? (
          <>
            New here?{" "}
            <Link href="/register" className="font-medium text-foreground underline-offset-4 hover:underline">
              Create an account
            </Link>
          </>
        ) : (
          <>
            Already have an account?{" "}
            <Link href="/login" className="font-medium text-foreground underline-offset-4 hover:underline">
              Sign in
            </Link>
          </>
        )}
      </p>
    </div>
  )
}
