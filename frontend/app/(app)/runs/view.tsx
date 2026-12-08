"use client"

import Link from "next/link"
import { ArrowRight, Play } from "lucide-react"

import { StartRunButton } from "@/components/app/start-run-button"
import { EmptyState, ErrorState, ListSkeleton, PageHeader, StatusTag } from "@/components/app/ui-bits"
import { buttonVariants } from "@/components/ui/button"
import { duration, formatDate, timeAgo } from "@/lib/format"
import { usePreferences, useResume, useRuns } from "@/lib/queries"

export default function RunsView() {
  const runs = useRuns()
  const resume = useResume()
  const prefs = usePreferences()

  const missing = [
    !resume.isLoading && !resume.data && { href: "/resume", label: "Upload a resume" },
    !prefs.isLoading && !prefs.data && { href: "/preferences", label: "Save your preferences" },
  ].filter(Boolean) as { href: string; label: string }[]

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Agent"
        title="Job searches"
        description="Each search fetches fresh jobs from seven remote boards, filters them with your preferences and ranks what's left. Drafting an application also runs as a short workflow."
        actions={missing.length === 0 ? <StartRunButton /> : null}
      />

      {missing.length > 0 && (
        <div className="flex flex-col gap-3 rounded-lg border border-[#ecd7ad] bg-warning-soft px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-warning">Before your first search:</p>
          <div className="flex flex-wrap gap-2">
            {missing.map((m) => (
              <Link key={m.href} href={m.href} className={buttonVariants({ variant: "outline", size: "sm" })}>
                {m.label} <ArrowRight />
              </Link>
            ))}
          </div>
        </div>
      )}

      {runs.isLoading ? (
        <ListSkeleton rows={3} />
      ) : runs.isError ? (
        <ErrorState error={runs.error} retry={() => runs.refetch()} />
      ) : runs.data!.runs.length === 0 ? (
        <EmptyState
          icon={Play}
          title="No searches yet"
          description="Your first search takes about two minutes. You can leave this page while it runs."
          action={missing.length === 0 ? <StartRunButton label="Start first search" /> : undefined}
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="hidden grid-cols-[80px_1fr_160px_120px_100px] gap-4 border-b border-border px-5 py-2.5 sm:grid">
            {["Run", "Type", "Status", "Started", "Took"].map((h) => (
              <span key={h} className="eyebrow text-[10px]">
                {h}
              </span>
            ))}
          </div>
          <ul className="divide-y divide-border">
            {runs.data!.runs.map((r) => (
              <li key={r.run_id}>
                <Link
                  href={`/runs/${r.run_id}`}
                  className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-5 py-3.5 transition-colors hover:bg-muted/50 sm:grid-cols-[80px_1fr_160px_120px_100px]"
                >
                  <span className="font-mono text-[13px]">#{r.run_id}</span>
                  <span className="text-[14px] sm:order-none">
                    {r.workflow_mode === "prepare" ? "Draft application" : "Job search"}
                    {r.error && (
                      <span className="block truncate text-xs text-destructive">{r.error}</span>
                    )}
                  </span>
                  <span>
                    <StatusTag status={r.status} />
                  </span>
                  <span className="text-[13px] text-muted-foreground" title={formatDate(r.started_at, true)}>
                    {timeAgo(r.started_at)}
                  </span>
                  <span className="font-mono text-[13px] text-muted-foreground">
                    {r.finished_at || r.status === "running" ? duration(r.started_at, r.finished_at) : "—"}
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
