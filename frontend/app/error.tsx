"use client"

import { useEffect } from "react"

import { Button } from "@/components/ui/button"

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <main className="flex flex-1 flex-col items-center justify-center bg-mist px-6 py-24 text-center">
      <p className="eyebrow">Error</p>
      <h1 className="display mt-3 text-4xl">Something went wrong.</h1>
      <p className="mt-3 max-w-sm text-sm text-muted-foreground">
        Try again. If it keeps happening, sign out and back in.
        {error.digest && <span className="mt-2 block font-mono text-xs">Reference: {error.digest}</span>}
      </p>
      <Button className="mt-8" onClick={reset}>
        Try again
      </Button>
    </main>
  )
}
