"use client"

import Link from "next/link"
import { useState } from "react"
import { BriefcaseBusiness } from "lucide-react"

import { EmptyState, ErrorState, ListSkeleton, PageHeader, StatusTag } from "@/components/app/ui-bits"
import { formatDate, humanize } from "@/lib/format"
import { useApplications } from "@/lib/queries"
import { cn } from "@/lib/utils"

const TABS = [
  { key: "all", label: "All" },
  { key: "prepared", label: "Ready to send" },
  { key: "submitted", label: "Submitted" },
] as const

export default function ApplicationsView() {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("all")
  const apps = useApplications(tab === "all" ? undefined : tab)

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Workspace"
        title="Applications"
        description="Approved applications, with the exact text you approved. Open the posting, paste it in, then mark it submitted."
      />

      <div className="flex flex-wrap gap-1" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "inline-flex h-8 items-center rounded-md px-3 font-mono text-xs transition-colors",
              tab === t.key ? "bg-ink text-white" : "text-foreground/65 hover:bg-card hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {apps.isLoading ? (
        <ListSkeleton rows={3} />
      ) : apps.isError ? (
        <ErrorState error={apps.error} retry={() => apps.refetch()} />
      ) : apps.data!.applications.length === 0 ? (
        <EmptyState
          icon={BriefcaseBusiness}
          title="No applications yet"
          description="Applications appear here once you approve a draft."
          action={{ href: "/approvals", label: "Review drafts" }}
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="hidden grid-cols-[1fr_140px_140px_130px] gap-4 border-b border-border px-5 py-2.5 md:grid">
            {["Role", "Source", "Status", "Submitted"].map((h) => (
              <span key={h} className="eyebrow text-[10px]">
                {h}
              </span>
            ))}
          </div>
          <ul className="divide-y divide-border">
            {apps.data!.applications.map((a) => (
              <li key={a.id}>
                <Link
                  href={`/applications/${a.id}`}
                  className="grid items-center gap-x-4 gap-y-1.5 px-5 py-4 transition-colors hover:bg-[#fafbfd] md:grid-cols-[1fr_140px_140px_130px]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium tracking-[-0.01em]">{a.job_title}</p>
                    <p className="truncate text-[13px] text-muted-foreground">{a.company ?? "Unknown company"}</p>
                  </div>
                  <span className="text-[13px] text-muted-foreground">{humanize(a.source)}</span>
                  <span>
                    <StatusTag status={a.status} />
                  </span>
                  <span className="font-mono text-[12px] text-muted-foreground">
                    {a.submitted_at ? formatDate(a.submitted_at) : "—"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
