"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { Search, Sparkles, Star, X } from "lucide-react"
import { toast } from "sonner"

import { EligibilityTag } from "@/components/app/match-actions"
import { StartRunButton } from "@/components/app/start-run-button"
import { EmptyState, ErrorState, ListSkeleton, PageHeader, Score, StatusTag, Tag } from "@/components/app/ui-bits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatSalary, timeAgo } from "@/lib/format"
import { useMatches, useSetMatchStatus } from "@/lib/queries"
import type { Match } from "@/lib/types"
import { cn } from "@/lib/utils"

const FILTERS = [
  { key: "open", label: "Open", test: (m: Match) => m.status === "new" || m.status === "shortlisted" },
  { key: "shortlisted", label: "Shortlisted", test: (m: Match) => m.status === "shortlisted" },
  { key: "applied", label: "Applied", test: (m: Match) => m.status === "applied" },
  { key: "rejected", label: "Dismissed", test: (m: Match) => m.status === "rejected" },
  { key: "all", label: "All", test: () => true },
] as const

const MIN_SCORES = [0, 50, 70, 85]

function MatchRow({ match }: { match: Match }) {
  const setStatus = useSetMatchStatus()
  const salary = formatSalary(match.job.salary)
  const actionable = match.status !== "applied"

  const update = (status: "new" | "shortlisted" | "rejected", message: string) =>
    setStatus.mutate(
      { id: match.match_id, status },
      {
        onSuccess: () =>
          toast.success(message, {
            action:
              status !== "new"
                ? { label: "Undo", onClick: () => setStatus.mutate({ id: match.match_id, status: "new" }) }
                : undefined,
          }),
        onError: (e) => toast.error(e.message),
      },
    )

  return (
    <li className="group relative flex items-start gap-4 bg-card px-4 py-4 sm:gap-5 sm:px-5 transition-colors hover:bg-[#fafbfd]">
      <Score value={match.score} />
      <div className="min-w-0 flex-1">
        <Link href={`/matches/${match.match_id}`} className="after:absolute after:inset-0">
          <p className="line-clamp-2 text-[15px] font-medium tracking-[-0.01em] sm:truncate">{match.job.title}</p>
        </Link>
        <p className="mt-0.5 text-[13px] text-muted-foreground sm:truncate">
          {match.job.company ?? "Unknown company"}
          <span className="mx-1.5 text-border">/</span>
          <span className="capitalize">{match.job.source}</span>
          {salary && (
            <>
              <span className="mx-1.5 text-border">/</span>
              {salary}
            </>
          )}
          {match.job.posted_at && (
            <>
              <span className="mx-1.5 text-border">/</span>
              {timeAgo(match.job.posted_at)}
            </>
          )}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {match.status !== "new" && <StatusTag status={match.status} />}
          <EligibilityTag match={match} />
          {match.matched_skills.slice(0, 5).map((s) => (
            <Tag key={s} className="normal-case">
              {s}
            </Tag>
          ))}
          {match.matched_skills.length > 5 && (
            <span className="font-mono text-[11px] text-muted-foreground">+{match.matched_skills.length - 5}</span>
          )}
        </div>
      </div>
      {actionable && (
        <div className="relative z-10 flex shrink-0 gap-1 opacity-100 transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={match.status === "shortlisted" ? "Remove from shortlist" : "Shortlist"}
                  onClick={() =>
                    match.status === "shortlisted"
                      ? update("new", "Removed from shortlist.")
                      : update("shortlisted", "Shortlisted.")
                  }
                />
              }
            >
              <Star className={cn(match.status === "shortlisted" && "fill-current")} />
            </TooltipTrigger>
            <TooltipContent>{match.status === "shortlisted" ? "Remove from shortlist" : "Shortlist"}</TooltipContent>
          </Tooltip>
          {match.status !== "rejected" && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Dismiss"
                    onClick={() => update("rejected", "Dismissed. It won't be suggested again.")}
                  />
                }
              >
                <X />
              </TooltipTrigger>
              <TooltipContent>Dismiss</TooltipContent>
            </Tooltip>
          )}
        </div>
      )}
    </li>
  )
}

export default function MatchesView() {
  const matches = useMatches()
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("open")
  const [query, setQuery] = useState("")
  const [minScore, setMinScore] = useState(0)

  const all = useMemo(() => matches.data?.matches ?? [], [matches.data])
  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.key, all.filter(f.test).length])),
    [all],
  )
  const visible = useMemo(() => {
    const test = FILTERS.find((f) => f.key === filter)!.test
    const q = query.trim().toLowerCase()
    return all.filter(
      (m) =>
        test(m) &&
        m.score >= minScore &&
        (!q ||
          m.job.title.toLowerCase().includes(q) ||
          (m.job.company ?? "").toLowerCase().includes(q) ||
          m.matched_skills.some((s) => s.toLowerCase().includes(q))),
    )
  }, [all, filter, query, minScore])

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Workspace"
        title="Matches"
        description="Ranked by how well each role fits your profile. Shortlist the ones you like, dismiss the rest, and draft an application when you're ready."
        actions={<StartRunButton variant="outline" />}
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter matches">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                "inline-flex h-8 items-center gap-2 rounded-md px-3 font-mono text-xs transition-colors",
                filter === f.key ? "bg-ink text-white" : "text-foreground/65 hover:bg-card hover:text-foreground",
              )}
            >
              {f.label}
              <span className={cn("tabular-nums", filter === f.key ? "text-white/60" : "text-muted-foreground")}>
                {counts[f.key] ?? 0}
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1 lg:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Title, company or skill"
              className="pl-8"
              aria-label="Search matches"
            />
          </div>
          <div className="flex self-start overflow-hidden rounded-md border border-input bg-card" role="group" aria-label="Minimum score">
            {MIN_SCORES.map((s) => (
              <button
                key={s}
                onClick={() => setMinScore(s)}
                aria-pressed={minScore === s}
                className={cn(
                  "h-9 px-2.5 font-mono text-xs transition-colors",
                  minScore === s ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {s === 0 ? "Any" : `${s}+`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {matches.isLoading ? (
        <ListSkeleton rows={5} />
      ) : matches.isError ? (
        <ErrorState error={matches.error} retry={() => matches.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No matches yet"
          description="Start a job search. When it finishes, roles ranked for your active resume show up here."
          action={<StartRunButton label="Start a search" />}
        />
      ) : visible.length === 0 ? (
        <EmptyState title="Nothing here" description="No matches fit these filters." />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {visible.map((m) => (
            <MatchRow key={m.match_id} match={m} />
          ))}
        </ul>
      )}
    </div>
  )
}
