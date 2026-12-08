"use client"

import Link from "next/link"
import { useParams } from "next/navigation"
import { useState } from "react"
import { ArrowLeft, ArrowUpRight, Check, Minus, Star, X } from "lucide-react"
import { toast } from "sonner"

import { EligibilityTag, PrepareButton } from "@/components/app/match-actions"
import { ErrorState, Panel, Score, StatusTag, Tag } from "@/components/app/ui-bits"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate, formatSalary, hostname, humanize } from "@/lib/format"
import { useMatch, useSetMatchStatus } from "@/lib/queries"

/** Job descriptions arrive as plain text or light HTML; show them as text. */
function toText(html: string) {
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const clean = toText(text)
  const long = clean.length > 1400
  return (
    <div>
      <div className="relative">
        <p className="text-[14px] leading-[1.7] whitespace-pre-line text-foreground/80">
          {open || !long ? clean : `${clean.slice(0, 1400)}…`}
        </p>
        {!open && long && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-card" />}
      </div>
      {long && (
        <button onClick={() => setOpen(!open)} className="mt-3 font-mono text-xs underline underline-offset-4">
          {open ? "Show less" : "Show full description"}
        </button>
      )}
    </div>
  )
}

export default function MatchDetailView() {
  const { id } = useParams<{ id: string }>()
  const match = useMatch(Number(id))
  const setStatus = useSetMatchStatus()

  if (match.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-28" />
        <Skeleton className="h-72" />
      </div>
    )
  }
  if (match.isError) return <ErrorState error={match.error} retry={() => match.refetch()} />

  const m = match.data!
  const salary = formatSalary(m.job.salary)
  const host = hostname(m.job.apply_url)

  const update = (status: "new" | "shortlisted" | "rejected", message: string) =>
    setStatus.mutate({ id: m.match_id, status }, { onSuccess: () => toast.success(message), onError: (e) => toast.error(e.message) })

  return (
    <div className="space-y-8">
      <div>
        <Link href="/matches" className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground uppercase hover:text-foreground">
          <ArrowLeft className="size-3.5" /> All matches
        </Link>
        <div className="mt-4 flex flex-col gap-6 border-b border-border pb-7 md:flex-row md:items-end md:justify-between">
          <div className="flex items-start gap-6">
            <Score value={m.score} size="lg" />
            <div className="min-w-0">
              <p className="eyebrow">{m.job.company ?? "Unknown company"}</p>
              <h1 className="display mt-2 text-[30px] leading-[1.12] md:text-[38px]">{m.job.title}</h1>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <StatusTag status={m.status} />
                <EligibilityTag match={m} />
                {m.job.remote_scope && <Tag>{m.job.remote_scope}</Tag>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {m.status !== "applied" && (
              <>
                {m.status === "shortlisted" ? (
                  <Button variant="outline" onClick={() => update("new", "Removed from shortlist.")}>
                    <Star className="fill-current" /> Shortlisted
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => update("shortlisted", "Shortlisted.")}>
                    <Star /> Shortlist
                  </Button>
                )}
                {m.status !== "rejected" ? (
                  <Button variant="outline" onClick={() => update("rejected", "Dismissed.")}>
                    <X /> Dismiss
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => update("new", "Restored.")}>
                    Restore
                  </Button>
                )}
                {m.status !== "rejected" && <PrepareButton matchId={m.match_id} />}
              </>
            )}
            {m.status === "applied" && (
              <Link href="/applications" className={buttonVariants()}>
                View application
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Panel title="Why it fits">
            <p className="text-[15px] leading-relaxed">{m.rationale || "No explanation was generated for this match."}</p>
            {m.location_verification_required && (
              <p className="mt-4 rounded-md border border-[#ecd7ad] bg-warning-soft px-3 py-2.5 text-[13px] text-warning">
                The posting doesn&apos;t say clearly where you can work from. Check the location rules on the employer&apos;s page before applying.
              </p>
            )}
          </Panel>

          <div className="grid gap-6 md:grid-cols-2">
            <Panel title="Skills that match">
              {m.matched_skills.length ? (
                <ul className="space-y-2">
                  {m.matched_skills.map((s) => (
                    <li key={s} className="flex items-center gap-2.5 text-[14px]">
                      <Check className="size-3.5 text-success" /> {s}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">None listed.</p>
              )}
            </Panel>
            <Panel title="Gaps">
              {m.gaps.length ? (
                <ul className="space-y-2">
                  {m.gaps.map((s) => (
                    <li key={s} className="flex items-start gap-2.5 text-[14px]">
                      <Minus className="mt-1 size-3.5 shrink-0 text-muted-foreground" /> {s}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No gaps found.</p>
              )}
            </Panel>
          </div>

          {m.job.description && (
            <Panel title="Job description">
              <Description text={m.job.description} />
            </Panel>
          )}
        </div>

        <aside className="space-y-6 lg:sticky lg:top-8">
          <Panel title="Details" bodyClassName="p-0">
            <dl className="divide-y divide-border text-[13px]">
              {[
                ["Company", m.job.company ?? "—"],
                ["Source", humanize(m.job.source)],
                ["Salary", salary ?? "Not listed"],
                ["Posted", formatDate(m.job.posted_at)],
                ["Remote", humanize(m.remote_eligibility)],
                ["Matched", formatDate(m.created_at)],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 px-5 py-2.5">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          {m.job.apply_url && (
            <a
              href={m.job.apply_url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className={buttonVariants({ variant: "outline", className: "w-full" })}
            >
              Open posting{host ? ` on ${host}` : ""} <ArrowUpRight />
            </a>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            Drafting creates a cover note and answers for you to review. Nothing is sent until you approve it.
          </p>
        </aside>
      </div>
    </div>
  )
}
