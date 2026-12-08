"use client"

import Link from "next/link"
import { ArrowRight, Check, Inbox, Sparkles } from "lucide-react"

import { StartRunButton } from "@/components/app/start-run-button"
import { EmptyState, PageHeader, Panel, Score, StatusTag } from "@/components/app/ui-bits"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { duration, timeAgo } from "@/lib/format"
import {
  useApplications,
  useApprovals,
  useMatches,
  usePreferences,
  useResume,
  useRuns,
} from "@/lib/queries"
import { cn } from "@/lib/utils"

function Stat({
  label,
  value,
  href,
  loading,
}: {
  label: string
  value: number | undefined
  href: string
  loading: boolean
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col justify-between bg-card p-5 transition-colors hover:bg-[#fafbfc]"
    >
      <p className="eyebrow">{label}</p>
      {loading ? (
        <Skeleton className="mt-6 h-10 w-12" />
      ) : (
        <p className="display mt-6 text-[44px] leading-none tabular-nums">{value ?? 0}</p>
      )}
      <ArrowRight className="mt-4 size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
    </Link>
  )
}

function Setup({ hasResume, hasPrefs, hasRun }: { hasResume: boolean; hasPrefs: boolean; hasRun: boolean }) {
  const steps = [
    { done: hasResume, title: "Upload your resume", body: "We turn it into a profile you can edit.", href: "/resume" },
    { done: hasPrefs, title: "Set preferences", body: "Target titles, seniority and a daily cap.", href: "/preferences" },
    { done: hasRun, title: "Run your first search", body: "About two minutes across seven boards.", href: "/runs" },
  ]
  const next = steps.findIndex((s) => !s.done)

  return (
    <section className="relative overflow-hidden rounded-lg bg-ink p-6 text-white md:p-8">
      <div className="ink-grid pointer-events-none absolute inset-0 opacity-50" />
      <div className="relative">
        <p className="font-mono text-[11px] tracking-[0.08em] text-signal uppercase">Get set up</p>
        <h2 className="display mt-3 text-[28px] leading-tight">Three steps to your first matches.</h2>
        <ol className="mt-7 grid gap-3 md:grid-cols-3">
          {steps.map((step, i) => (
            <li key={step.title}>
              <Link
                href={step.href}
                className={cn(
                  "flex h-full flex-col rounded-md border p-4 transition-colors",
                  i === next
                    ? "border-signal/60 bg-signal/10 hover:bg-signal/15"
                    : "border-white/12 bg-white/[0.03] hover:bg-white/[0.06]",
                )}
              >
                <span className="flex items-center justify-between font-mono text-[11px] text-white/50">
                  0{i + 1}
                  {step.done && (
                    <span className="grid size-5 place-items-center rounded-full bg-white text-ink">
                      <Check className="size-3" />
                    </span>
                  )}
                </span>
                <span className={cn("mt-5 text-[15px] font-medium", step.done && "text-white/55 line-through decoration-white/30")}>
                  {step.title}
                </span>
                <span className="mt-1 text-[13px] text-white/50">{step.body}</span>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

export default function DashboardPage() {
  const resume = useResume()
  const prefs = usePreferences()
  const runs = useRuns()
  const matches = useMatches()
  const pending = useApprovals("pending")
  const apps = useApplications()

  const allMatches = matches.data?.matches ?? []
  const fresh = allMatches.filter((m) => m.status === "new" || m.status === "shortlisted")
  const prepared = apps.data?.applications.filter((a) => a.status === "prepared").length
  const submitted = apps.data?.applications.filter((a) => a.status === "submitted").length

  const setupLoading = resume.isLoading || prefs.isLoading || runs.isLoading
  const hasRun = (runs.data?.runs ?? []).some((r) => r.workflow_mode === "discover")
  const needsSetup = !setupLoading && (!resume.data || !prefs.data || !hasRun)

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Overview"
        title="Your search at a glance"
        description="Matches to review, drafts waiting for approval, and applications ready to send."
        actions={<StartRunButton />}
      />

      {needsSetup && <Setup hasResume={!!resume.data} hasPrefs={!!prefs.data} hasRun={hasRun} />}

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-4">
        <Stat label="Open matches" value={fresh.length} href="/matches" loading={matches.isLoading} />
        <Stat label="Awaiting approval" value={pending.data?.approvals.length} href="/approvals" loading={pending.isLoading} />
        <Stat label="Ready to send" value={prepared} href="/applications" loading={apps.isLoading} />
        <Stat label="Submitted" value={submitted} href="/applications" loading={apps.isLoading} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        <Panel
          title="Top matches"
          description="Best scores you haven't acted on."
          action={
            <Link href="/matches" className={buttonVariants({ variant: "ghost", size: "sm" })}>
              All matches <ArrowRight />
            </Link>
          }
          bodyClassName="p-0"
        >
          {matches.isLoading ? (
            <div className="space-y-px p-5">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : fresh.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="No open matches yet"
              description="Run a job search to get ranked remote roles."
              className="m-5 border-0 bg-transparent py-10"
            />
          ) : (
            <ul className="divide-y divide-border">
              {fresh.slice(0, 5).map((m) => (
                <li key={m.match_id}>
                  <Link
                    href={`/matches/${m.match_id}`}
                    className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-muted/50"
                  >
                    <Score value={m.score} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium">{m.job.title}</p>
                      <p className="truncate text-[13px] text-muted-foreground">
                        {m.job.company ?? "Unknown company"} · <span className="capitalize">{m.job.source}</span>
                      </p>
                    </div>
                    {m.status === "shortlisted" && <StatusTag status="shortlisted" />}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="space-y-6">
          <Panel
            title="Waiting for you"
            action={
              <Link href="/approvals" className={buttonVariants({ variant: "ghost", size: "sm" })}>
                Review <ArrowRight />
              </Link>
            }
            bodyClassName="p-0"
          >
            {pending.isLoading ? (
              <div className="p-5">
                <Skeleton className="h-12" />
              </div>
            ) : (pending.data?.approvals.length ?? 0) === 0 ? (
              <div className="flex items-center gap-3 px-5 py-6 text-sm text-muted-foreground">
                <Inbox className="size-4" /> No drafts waiting for approval.
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {pending.data!.approvals.slice(0, 4).map((a) => (
                  <li key={a.approval_id}>
                    <Link
                      href={`/approvals/${a.approval_id}`}
                      className="flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-muted/50"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-medium">{a.job.title}</p>
                        <p className="truncate text-[13px] text-muted-foreground">{a.job.company}</p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground uppercase">
                        expires {timeAgo(a.expires_at)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            title="Recent searches"
            action={
              <Link href="/runs" className={buttonVariants({ variant: "ghost", size: "sm" })}>
                History <ArrowRight />
              </Link>
            }
            bodyClassName="p-0"
          >
            {runs.isLoading ? (
              <div className="p-5">
                <Skeleton className="h-12" />
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {(runs.data?.runs ?? [])
                  .filter((r) => r.workflow_mode !== "prepare")
                  .slice(0, 4)
                  .map((r) => (
                    <li key={r.run_id}>
                      <Link
                        href={`/runs/${r.run_id}`}
                        className="flex items-center justify-between gap-3 px-5 py-3 transition-colors hover:bg-muted/50"
                      >
                        <span className="font-mono text-[13px]">#{r.run_id}</span>
                        <span className="flex-1 text-[13px] text-muted-foreground">
                          {timeAgo(r.started_at)} · {duration(r.started_at, r.finished_at)}
                        </span>
                        <StatusTag status={r.status} />
                      </Link>
                    </li>
                  ))}
                {(runs.data?.runs ?? []).filter((r) => r.workflow_mode !== "prepare").length === 0 && (
                  <li className="px-5 py-6 text-sm text-muted-foreground">No searches yet.</li>
                )}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}
