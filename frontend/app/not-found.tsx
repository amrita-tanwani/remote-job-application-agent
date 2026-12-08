import Link from "next/link"

import { LogoMark } from "@/components/logo"
import { buttonVariants } from "@/components/ui/button"

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center bg-mist px-6 py-24 text-center">
      <LogoMark className="size-7 text-foreground/70" />
      <p className="eyebrow mt-8">404</p>
      <h1 className="display mt-3 text-4xl">This page doesn&apos;t exist.</h1>
      <p className="mt-3 max-w-sm text-sm text-muted-foreground">
        The link may be old, or the item was deleted.
      </p>
      <div className="mt-8 flex gap-2">
        <Link href="/dashboard" className={buttonVariants()}>
          Go to overview
        </Link>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          Home
        </Link>
      </div>
    </main>
  )
}
