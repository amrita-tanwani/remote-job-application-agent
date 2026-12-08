"use client"

import Link from "next/link"
import { useState } from "react"
import { Loader2, Puzzle, Wand2 } from "lucide-react"
import { toast } from "sonner"

import { Panel } from "@/components/app/ui-bits"
import { Button, buttonVariants } from "@/components/ui/button"
import { useExtensionBridge } from "@/lib/extension-bridge"
import { useMe, useStartApplySession } from "@/lib/queries"

/**
 * "Fill with extension": arms this one application on the server, then asks
 * the extension to open its posting. The extension fills only that tab; the
 * user reviews the form and presses the site's Submit button.
 */
export function ExtensionApplyPanel({ applicationId }: { applicationId: number }) {
  const { status, openJob } = useExtensionBridge()
  const me = useMe()
  const start = useStartApplySession()
  const [opening, setOpening] = useState(false)

  const otherAccount =
    status.state === "ready" && status.paired && status.email && me.data?.email && status.email !== me.data.email
      ? status.email
      : null

  const run = async () => {
    setOpening(true)
    try {
      const session = await start.mutateAsync(applicationId)
      const result = await openJob(session.session_id)
      if (result.ok) {
        toast.success(`Opened ${result.host ?? "the posting"}`, {
          description: "Press “Fill application” on that page, check every field, then submit it there.",
        })
      } else {
        toast.error(result.error)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't start the extension.")
    } finally {
      setOpening(false)
    }
  }

  const setup = (
    <Link href="/settings#extension" className={buttonVariants({ variant: "outline", className: "w-full" })}>
      <Puzzle /> Set up the extension
    </Link>
  )

  let body: React.ReactNode
  if (status.state === "checking") {
    body = (
      <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" /> Looking for the extension…
      </p>
    )
  } else if (status.state === "missing") {
    body = (
      <>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          The Relay extension isn&apos;t in this browser. It fills this application&apos;s form on the employer&apos;s
          site for you.
        </p>
        <div className="mt-4">{setup}</div>
      </>
    )
  } else if (!status.paired) {
    body = (
      <>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          The extension is installed but not connected to your account yet.
        </p>
        <div className="mt-4">{setup}</div>
      </>
    )
  } else if (otherAccount) {
    body = (
      <>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          The extension is connected to <span className="font-medium text-foreground">{otherAccount}</span>, not this
          account. Connect it again from Settings.
        </p>
        <div className="mt-4">{setup}</div>
      </>
    )
  } else {
    body = (
      <>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          Opens the posting in a new tab. The extension fills only that tab, with this application&apos;s approved
          answers and your resume, for the next 30 minutes. You check the form and press Submit.
        </p>
        <Button className="mt-4 w-full" onClick={run} disabled={opening}>
          {opening ? <Loader2 className="animate-spin" /> : <Wand2 />} Open and fill
        </Button>
      </>
    )
  }

  return (
    <Panel title="Fill with the extension" description="Autofill on the employer's site. Nothing is sent without you.">
      {body}
    </Panel>
  )
}
