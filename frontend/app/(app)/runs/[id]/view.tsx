"use client"

import Link from "next/link"
import { useParams } from "next/navigation"
import { useEffect, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, ArrowRight, Check, Loader2, X } from "lucide-react"

import { ErrorState, Panel, StatusTag, Tag } from "@/components/app/ui-bits"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { streamEvents } from "@/lib/api"
import { duration, formatDate, parseDate } from "@/lib/format"
import { keys, useRun } from "@/lib/queries"
import type { AuditEvent, RunStep } from "@/lib/types"
import { cn } from "@/lib/utils"

type Step = RunStep & { id?: number }

const AGENTS: Record<string, { label: string; doing: string }> = {
  resume_agent: { label: "Resume", doing: "Reading your profile" },
  discovery_agent: { label: "Discovery", doing: "Searching seven job boards" },
  matching_agent: { label: "Matching", doing: "Scoring and explaining matches" },
  preparation_agent: { label: "Preparation", doing: "Drafting cover note and answers" },
  apply_agent: { label: "Approval gate", doing: "Waiting for your decision" },
}

const DISCOVER = ["resume_agent", "discovery_agent", "matching_agent"]
const PREPARE = ["preparation_agent", "apply_agent"]

const EVENT_LABEL: Record<string, string> = {
  workflow_started: "Workflow started",
  supervisor_routed: "Supervisor routed the workflow",
  agent_started: "Started",
  agent_completed: "Finished",
  agent_failed: "Failed",
  agent_paused_for_approval: "Paused for your approval",
  approval_requested: "Approval requested",
  approval_decision_processed: "Decision processed",
  workflow_completed: "Workflow completed",
  workflow_waiting_for_approval: "Waiting for approval",
  workflow_failed: "Workflow failed",
  tool_call: "Tool call",
}

function agentOf(step: Step) {
  return (step.agent ?? (step.detail?.agent as string | undefined)) || null
}

function stageState(agent: string, steps: Step[]) {
  const mine = steps.filter((s) => agentOf(s) === agent).map((s) => s.event_type)
  if (mine.includes("agent_failed")) return "failed"
  if (mine.includes("agent_paused_for_approval")) return "paused"
  if (mine.includes("agent_completed")) return "done"
  if (mine.includes("agent_started")) return "active"
  return "pending"
}

function Num({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="eyebrow text-[10px]">{label}</p>
      <p className="mt-1.5 font-mono text-[22px] font-light tabular-nums">{value ?? "—"}</p>
    </div>
  )
}

type DiscoveryStats = {
  sources?: Record<string, { status: string; fetched?: number; normalized?: number; error?: string }>
  fetched?: number
  unique?: number
  filtered_out?: Record<string, number>
  candidates?: number
  candidate_country?: string | null
}

type MatchingStats = { candidates?: number; llm_scored?: number; saved_matches?: number; skipped_already_decided?: number }

function statsFor(agent: string, steps: Step[]) {
  const done = steps.find((s) => agentOf(s) === agent && s.event_type === "agent_completed")
  return (done?.detail?.stats ?? null) as Record<string, unknown> | null
}

/** Say which filter emptied the search and what to change. */
function filterAdvice(stats: DiscoveryStats): { text: string; href: string; cta: string } | null {
  const filtered = stats.filtered_out ?? {}
  const unique = stats.unique ?? 0
  if (!unique || (stats.candidates ?? 0) >= 10) return null
  const [top, count] = Object.entries(filtered).sort((a, b) => b[1] - a[1])[0] ?? []
  if (!top || count < unique * 0.5) return null
  if (top === "title")
    return {
      text: "Most jobs didn't match your target titles. Use role names employers post, like \"Backend Developer\" or \"AI Engineer\", rather than resume headings.",
      href: "/preferences",
      cta: "Edit titles",
    }
  if (top === "seniority")
    return {
      text: "Most matching jobs were above your seniority. Widen the level if you're open to it.",
      href: "/preferences",
      cta: "Edit seniority",
    }
  if (top === "location")
    return {
      text: `Most matching jobs are office-based or not open to ${stats.candidate_country ?? "your country"}. Check the country on your resume profile.`,
      href: "/resume",
      cta: "Check profile",
    }
  return null
}

function DiscoveryPanel({ stats }: { stats: DiscoveryStats }) {
  const filtered = stats.filtered_out ?? {}
  const advice = filterAdvice(stats)
  return (
    <Panel title="Discovery" description={stats.candidate_country ? `Remote eligibility checked for ${stats.candidate_country}.` : undefined}>
      <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
        <Num label="Fetched" value={stats.fetched} />
        <Num label="Unique" value={stats.unique} />
        <Num label="Filtered out" value={Object.values(filtered).reduce((a, b) => a + b, 0)} />
        <Num label="Candidates" value={stats.candidates} />
      </div>
      {Object.keys(filtered).length > 0 && (
        <div className="mt-5 flex flex-wrap gap-2">
          {Object.entries(filtered).map(([k, v]) => (
            <Tag key={k}>
              {k.replace(/_/g, " ")} · {v}
            </Tag>
          ))}
        </div>
      )}
      {advice && (
        <div className="mt-5 flex flex-col gap-3 rounded-md border border-border bg-muted/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[13px] leading-relaxed text-muted-foreground">{advice.text}</p>
          <Link href={advice.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0")}>
            {advice.cta} <ArrowRight />
          </Link>
        </div>
      )}
      {stats.sources && (
        <ul className="mt-5 grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2 sm:[&>li:last-child:nth-child(odd)]:col-span-2">
          {Object.entries(stats.sources).map(([name, s]) => (
            <li key={name} className="flex items-center justify-between bg-card px-3 py-2 text-[13px]">
              <span className="capitalize">{name}</span>
              {s.status === "ok" ? (
                <span className="font-mono text-xs text-muted-foreground">{s.normalized ?? s.fetched} jobs</span>
              ) : (
                <span className="font-mono text-xs text-destructive" title={s.error}>
                  unavailable
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

export default function RunDetailView() {
  const { id } = useParams<{ id: string }>()
  const runId = Number(id)
  const qc = useQueryClient()
  const run = useRun(Number.isFinite(runId) ? runId : null)
  const [live, setLive] = useState<Step[] | null>(null)
  const [streamError, setStreamError] = useState<string | null>(null)
  const status = run.data?.status

  // Live progress. The stream can end early (server time limit, a proxy
  // cutting idle connections, a network blip): reconnect while the run is
  // still running. useRun also polls as a fallback.
  const [attempt, setAttempt] = useState(0)
  const seenRef = useRef<{ runId: number; ids: Set<number>; steps: Step[] }>({ runId, ids: new Set(), steps: [] })

  useEffect(() => {
    if (status !== "running") return
    if (seenRef.current.runId !== runId) seenRef.current = { runId, ids: new Set(), steps: [] }
    const seen = seenRef.current
    let finished = false
    let closed = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const stop = streamEvents(
      `agent/runs/${runId}/events`,
      (event, data) => {
        if (event === "run_finished") {
          finished = true
          qc.invalidateQueries({ queryKey: keys.run(runId) })
          qc.invalidateQueries({ queryKey: keys.runs })
          qc.invalidateQueries({ queryKey: ["matches"] })
          qc.invalidateQueries({ queryKey: ["approvals"] })
          return
        }
        const e = data as AuditEvent
        if (!e || typeof e.id !== "number" || seen.ids.has(e.id)) return
        seen.ids.add(e.id)
        seen.steps.push({
          id: e.id,
          event_type: e.event_type,
          agent: (e.detail?.agent as string) ?? null,
          detail: e.detail,
          created_at: e.created_at,
        })
        setLive([...seen.steps])
        setStreamError(null)
      },
      (error) => {
        if (closed) return
        qc.invalidateQueries({ queryKey: keys.run(runId) })
        if (finished) return
        if (error) setStreamError(error.message)
        retry = setTimeout(() => setAttempt((n) => n + 1), error ? 5000 : 1000)
      },
    )
    return () => {
      closed = true
      clearTimeout(retry)
      stop()
    }
  }, [status, runId, qc, attempt])

  const steps: Step[] = useMemo(() => {
    const base = run.data?.steps ?? []
    return status === "running" && live && live.length >= base.length ? live : base
  }, [run.data, live, status])

  const mode =
    (steps.find((s) => s.event_type === "workflow_started")?.detail?.workflow_mode as string | undefined) ??
    run.data?.result?.workflow_mode ??
    "discover"
  const stages = mode === "prepare" ? PREPARE : DISCOVER
  const start = parseDate(run.data?.started_at)

  if (run.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-24" />
        <Skeleton className="h-64" />
      </div>
    )
  }
  if (run.isError) return <ErrorState error={run.error} retry={() => run.refetch()} />
  const data = run.data!

  const discovery = statsFor("discovery_agent", steps) as DiscoveryStats | null
  const matching = statsFor("matching_agent", steps) as MatchingStats | null
  const saved = matching?.saved_matches ?? data.result?.matches?.length

  return (
    <div className="space-y-8">
      <div>
        <Link
          href={mode === "prepare" ? "/activity" : "/runs"}
          className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground uppercase hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" /> {mode === "prepare" ? "Audit log" : "All searches"}
        </Link>
        <div className="mt-4 flex flex-col gap-4 border-b border-border pb-7 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="eyebrow">Run #{data.run_id}</p>
            <h1 className="display mt-2 text-[32px] leading-[1.1] md:text-[40px]">
              {mode === "prepare" ? "Drafting an application" : "Job search"}
            </h1>
            <p className="mt-2.5 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              <StatusTag status={data.status} />
              <span>Started {formatDate(data.started_at, true)}</span>
              <span className="font-mono">· {duration(data.started_at, data.finished_at ?? (data.status === "running" ? null : steps.at(-1)?.created_at))}</span>
            </p>
          </div>
          {data.status === "completed" && mode === "discover" && (
            <Link href="/matches" className={buttonVariants({ size: "lg" })}>
              View {saved ?? ""} matches <ArrowRight />
            </Link>
          )}
          {data.status === "waiting_for_approval" && data.result?.approval_id && (
            <Link href={`/approvals/${data.result.approval_id}`} className={buttonVariants({ size: "lg" })}>
              Review draft <ArrowRight />
            </Link>
          )}
        </div>
      </div>

      {/* Stage rail */}
      <ol
        className={cn(
          "grid gap-px overflow-hidden rounded-lg border border-border bg-border",
          stages.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3",
        )}
      >
        {stages.map((agent, i) => {
          const state = stageState(agent, steps)
          return (
            <li key={agent} className={cn("bg-card p-5", state === "active" && "bg-[#fbfcfe]")}>
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] text-muted-foreground">0{i + 1}</span>
                <span
                  className={cn(
                    "grid size-5 place-items-center rounded-full border",
                    state === "done" && "border-ink bg-ink text-white",
                    state === "active" && "border-ring text-ring",
                    state === "failed" && "border-destructive bg-destructive text-white",
                    state === "paused" && "border-warning bg-warning-soft text-warning",
                    state === "pending" && "border-border",
                  )}
                >
                  {state === "done" && <Check className="size-3" />}
                  {state === "active" && <Loader2 className="size-3 animate-spin" />}
                  {state === "failed" && <X className="size-3" />}
                  {state === "paused" && <span className="size-1.5 rounded-full bg-current" />}
                </span>
              </div>
              <p className="mt-6 text-[15px] font-medium">{AGENTS[agent]?.label ?? agent}</p>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {state === "active" ? AGENTS[agent]?.doing + "…" : state === "pending" ? "Waiting" : state === "paused" ? "Waiting for you" : state === "failed" ? "Stopped with an error" : "Done"}
              </p>
            </li>
          )
        })}
      </ol>

      {data.error && (
        <div className="rounded-lg border border-destructive/25 bg-destructive/5 px-5 py-4 text-sm">
          <p className="font-medium text-destructive">This run failed.</p>
          <p className="mt-1 font-mono text-xs break-words text-muted-foreground">{data.error}</p>
        </div>
      )}
      {streamError && data.status === "running" && (
        <p className="text-sm text-muted-foreground">Live updates interrupted ({streamError}). Reconnecting…</p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          {discovery && <DiscoveryPanel stats={discovery} />}
          {matching && (
            <Panel title="Matching">
              <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
                <Num label="Considered" value={matching.candidates} />
                <Num label="Already decided" value={matching.skipped_already_decided} />
                <Num label="AI-reviewed" value={matching.llm_scored} />
                <Num label="Saved" value={matching.saved_matches} />
              </div>
            </Panel>
          )}
          {!discovery && !matching && data.status === "running" && (
            <Panel>
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Working. A full search usually takes one to three minutes; you can leave this page.
              </div>
            </Panel>
          )}
        </div>

        <Panel title="Timeline" description="Every step is also in your audit log." bodyClassName="p-0">
          {steps.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">No events yet.</p>
          ) : (
            <ol className="max-h-[560px] overflow-y-auto py-2">
              {steps.map((s, i) => {
                const at = parseDate(s.created_at)
                const offset = start && at ? Math.max(0, Math.round((at.getTime() - start.getTime()) / 1000)) : null
                const agent = agentOf(s)
                const failed = s.event_type.includes("failed")
                return (
                  <li key={s.id ?? i} className="relative flex gap-3 px-5 py-2">
                    <span className="w-10 shrink-0 pt-px text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                      {offset != null ? `+${offset}s` : ""}
                    </span>
                    <span
                      className={cn(
                        "mt-1.5 size-1.5 shrink-0 rounded-full",
                        failed ? "bg-destructive" : s.event_type === "agent_completed" ? "bg-ink" : "bg-[#b3bdcc]",
                      )}
                    />
                    <span className="min-w-0 text-[13px]">
                      {agent && <span className="font-medium">{AGENTS[agent]?.label ?? agent} · </span>}
                      <span className={cn(failed ? "text-destructive" : "text-foreground/75")}>
                        {EVENT_LABEL[s.event_type] ?? s.event_type.replace(/_/g, " ")}
                      </span>
                      {typeof s.detail?.duration_seconds === "number" && (
                        <span className="font-mono text-[11px] text-muted-foreground"> · {Math.round(s.detail.duration_seconds as number)}s</span>
                      )}
                      {typeof s.detail?.error === "string" && (
                        <span className="mt-0.5 block font-mono text-[11px] break-words text-destructive">{s.detail.error as string}</span>
                      )}
                    </span>
                  </li>
                )
              })}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  )
}
