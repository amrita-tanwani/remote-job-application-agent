"use client"

import Link from "next/link"
import { useState } from "react"
import { Inbox } from "lucide-react"

import { EmptyState, ErrorState, ListSkeleton, PageHeader, Score, StatusTag } from "@/components/app/ui-bits"
import { formatDate, timeAgo } from "@/lib/format"
import { useApprovals } from "@/lib/queries"
import type { Approval } from "@/lib/types"
import { cn } from "@/lib/utils"

const TABS = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "expired", label: "Expired" },
] as const

function openQuestions(a: Approval) {
  const answers = a.draft.answers ?? {}
  return (a.draft.needs_user ?? []).filter((q) => !answers[q]?.trim()).length
}

export default function ApprovalsView() {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("pending")
  const approvals = useApprovals(tab)
  const pendingCount = useApprovals("pending").data?.approvals.length

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Workspace"
        title="Approvals"
        description="Every drafted application stops here. Read it, fix anything, answer what the agent couldn't, then approve or reject. Drafts expire after 24 hours."
      />

      <div className="flex flex-wrap gap-1" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "inline-flex h-8 items-center gap-2 rounded-md px-3 font-mono text-xs transition-colors",
              tab === t.key ? "bg-ink text-white" : "text-foreground/65 hover:bg-card hover:text-foreground",
            )}
          >
            {t.label}
            {t.key === "pending" && pendingCount ? (
              <span className={tab === t.key ? "text-white/60" : "text-muted-foreground"}>{pendingCount}</span>
            ) : null}
          </button>
        ))}
      </div>

      {approvals.isLoading ? (
        <ListSkeleton rows={3} />
      ) : approvals.isError ? (
        <ErrorState error={approvals.error} retry={() => approvals.refetch()} />
      ) : approvals.data!.approvals.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={tab === "pending" ? "Nothing waiting for you" : `No ${tab} drafts`}
          description={
            tab === "pending" ? "Open a match and choose Draft application to create one." : undefined
          }
          action={tab === "pending" ? { href: "/matches", label: "Go to matches" } : undefined}
        />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {approvals.data!.approvals.map((a) => {
            const open = openQuestions(a)
            return (
              <li key={a.approval_id}>
                <Link
                  href={`/approvals/${a.approval_id}`}
                  className="flex items-center gap-5 px-5 py-4 transition-colors hover:bg-[#fafbfd]"
                >
                  {typeof a.match.score === "number" && <Score value={a.match.score} />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-medium tracking-[-0.01em]">{a.job.title ?? "Untitled role"}</p>
                    <p className="truncate text-[13px] text-muted-foreground">{a.job.company ?? "Unknown company"}</p>
                  </div>
                  <div className="hidden flex-col items-end gap-1.5 sm:flex">
                    <StatusTag status={a.status} />
                    <span className="font-mono text-[11px] text-muted-foreground uppercase">
                      {a.status === "pending"
                        ? open
                          ? `${open} question${open > 1 ? "s" : ""} for you · expires ${timeAgo(a.expires_at)}`
                          : `Expires ${timeAgo(a.expires_at)}`
                        : `Decided ${formatDate(a.decided_at)}`}
                    </span>
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
