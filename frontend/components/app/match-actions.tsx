"use client"

import { useRouter } from "next/navigation"
import { Loader2, PenLine } from "lucide-react"
import { toast } from "sonner"

import { Tag } from "@/components/app/ui-bits"
import { Button } from "@/components/ui/button"
import { usePrepareMatch } from "@/lib/queries"
import type { Match } from "@/lib/types"

export function PrepareButton({ matchId, size = "default" }: { matchId: number; size?: "default" | "lg" | "sm" }) {
  const router = useRouter()
  const prepare = usePrepareMatch()

  return (
    <Button
      size={size}
      disabled={prepare.isPending}
      onClick={() => {
        const pending = toast.loading("Drafting your application…", {
          description: "Writing a cover note and screening answers from your resume. Usually under a minute.",
        })
        prepare.mutate(matchId, {
          onSuccess: (data) => {
            toast.dismiss(pending)
            if (data.approval_id) {
              toast.success("Draft ready for review.")
              router.push(`/approvals/${data.approval_id}`)
            } else {
              toast.info(data.message)
            }
          },
          onError: (e) => {
            toast.dismiss(pending)
            toast.error(e.message)
          },
        })
      }}
    >
      {prepare.isPending ? <Loader2 className="animate-spin" /> : <PenLine />}
      {prepare.isPending ? "Drafting…" : "Draft application"}
    </Button>
  )
}

export function EligibilityTag({ match }: { match: Match }) {
  if (match.location_verification_required || match.remote_eligibility === "unknown") {
    return <Tag tone="warning">Check location</Tag>
  }
  if (match.remote_eligibility === "worldwide") return <Tag tone="success">Worldwide</Tag>
  if (match.remote_eligibility === "eligible") return <Tag tone="success">Eligible</Tag>
  return null
}
