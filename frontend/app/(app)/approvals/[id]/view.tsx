"use client"

import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useMemo, useRef, useState } from "react"
import { ArrowLeft, ArrowUpRight, Check, Clock, Loader2, ShieldCheck } from "lucide-react"
import { toast } from "sonner"

import { StandardAnswerPicker } from "@/components/app/standard-answer-picker"
import { ErrorState, Panel, Score, StatusTag, Tag } from "@/components/app/ui-bits"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { formatDate, hostname, parseDate, timeAgo } from "@/lib/format"
import { useApplications, useApproval, useDecide, useResume, useSaveStandardAnswers, useStandardAnswers } from "@/lib/queries"
import { KEY_FOR_QUESTION, STANDARD_LABELS, suggestedOption, type StandardAnswers } from "@/lib/standard-answers"
import type { Approval } from "@/lib/types"
import { cn } from "@/lib/utils"

const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0)

function Editor({ approval }: { approval: Approval }) {
  const router = useRouter()
  const decide = useDecide()
  const saved = useStandardAnswers()
  const saveAnswers = useSaveStandardAnswers()
  const resume = useResume()
  const location = resume.data?.parsed_data?.location ?? null
  const [remember, setRemember] = useState(true)
  const draft = approval.draft
  const questions = useMemo(
    () => Array.from(new Set([...Object.keys(draft.answers ?? {}), ...(draft.needs_user ?? [])])),
    [draft],
  )
  const [cover, setCover] = useState(draft.cover_note ?? "")
  const [answers, setAnswers] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      questions.map((q) => {
        const key = KEY_FOR_QUESTION[q]
        // Common questions start from this browser's time zone when unanswered.
        return [q, draft.answers?.[q] || (key ? suggestedOption(key, null) ?? "" : "")]
      }),
    ),
  )
  const standard = questions.filter((q) => KEY_FOR_QUESTION[q])
  const [confirmReject, setConfirmReject] = useState(false)

  const needs = new Set(draft.needs_user ?? [])
  const missing = questions.filter((q) => needs.has(q) && !answers[q]?.trim())
  const coverMissing = !cover.trim()
  const blocked = missing.length > 0 || coverMissing
  const expires = parseDate(approval.expires_at)
  const [openedAt] = useState(() => Date.now())
  const expiringSoon = expires ? expires.getTime() - openedAt < 3 * 3600_000 : false

  // Same decision + same content = same Idempotency-Key, so a retry or a
  // double click is answered from the backend's cache, not processed twice.
  const idempotency = useRef<{ sig: string; key: string } | null>(null)
  const keyFor = (sig: string) => {
    if (idempotency.current?.sig !== sig) idempotency.current = { sig, key: crypto.randomUUID() }
    return idempotency.current.key
  }

  const rememberAnswers = () => {
    if (!remember || !standard.length) return
    const changes: StandardAnswers = {}
    for (const q of standard) {
      const key = KEY_FOR_QUESTION[q]
      const value = answers[q]?.trim()
      if (value && value !== saved.data?.[key]) changes[key] = value
    }
    if (Object.keys(changes).length) {
      saveAnswers.mutate(changes, {
        onSuccess: () => toast.success("Saved. Future drafts will use these answers."),
        onError: (e) => toast.error(`Couldn't save your answers: ${e.message}`),
      })
    }
  }

  const send = (decision: "approved" | "rejected") => {
    if (decide.isPending) return
    const edited =
      decision === "approved"
        ? {
            ...(cover !== draft.cover_note ? { cover_note: cover } : {}),
            answers: Object.fromEntries(Object.entries(answers).map(([q, a]) => [q, a.trim()])),
          }
        : undefined

    decide.mutate(
      {
        id: approval.approval_id,
        decision,
        edited,
        idempotencyKey: keyFor(JSON.stringify({ decision, edited })),
      },
      {
        onSuccess: (res) => {
          setConfirmReject(false)
          if (decision === "approved") rememberAnswers()
          // Not approved yet: the daily limit was reached (edits are kept).
          if (res.final_status === "daily_cap_reached") {
            toast.warning("Daily limit reached", {
              description: res.message,
              duration: 10000,
              action: { label: "Preferences", onClick: () => router.push("/preferences") },
            })
            return
          }
          if (decision === "rejected") {
            toast.success("Rejected. This job won't be suggested again.")
            router.push("/approvals")
            return
          }
          if (res.review) {
            const missing = res.review.missing_information ?? []
            if (missing.length) {
              toast.warning("A few answers are still needed.", { description: missing.join(", ") })
            } else {
              toast.info(res.message)
            }
            return
          }
          const appId = res.application?.application_id
          if (res.final_status === "prepared" || appId) {
            toast.success("Approved. Your application is ready to send.")
            router.push(appId ? `/applications/${appId}` : "/applications")
            return
          }
          toast.info(res.message)
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1fr_330px]">
      <div className="space-y-6">
        <Panel
          title="Cover note"
          description="Written from your resume only. Edit freely."
          action={<span className="font-mono text-[11px] text-muted-foreground uppercase">{words(cover)} words</span>}
        >
          <Textarea
            value={cover}
            onChange={(e) => setCover(e.target.value)}
            rows={12}
            maxLength={10000}
            aria-invalid={coverMissing || undefined}
            className="min-h-64 text-[14.5px] leading-[1.7]"
          />
        </Panel>

        <Panel title="Screening answers" description="Common questions employers ask. Fill in anything marked for you.">
          {questions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No screening questions for this role.</p>
          ) : (
            <div className="space-y-6">
              {questions.map((q, i) => {
                const empty = needs.has(q) && !answers[q]?.trim()
                return (
                  <div key={q} className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <Label htmlFor={`q${i}`} className="text-[13.5px] leading-snug font-medium">
                        {q}
                      </Label>
                      {needs.has(q) && (
                        <Tag tone={empty ? "warning" : "success"} className="shrink-0">
                          {empty ? "Needs you" : "Answered"}
                        </Tag>
                      )}
                    </div>
                    {KEY_FOR_QUESTION[q] ? (
                      <StandardAnswerPicker
                        answerKey={KEY_FOR_QUESTION[q]}
                        label={q}
                        value={answers[q] ?? ""}
                        location={location}
                        invalid={empty}
                        onChange={(value) => setAnswers((a) => ({ ...a, [q]: value }))}
                      />
                    ) : (
                      <Textarea
                        id={`q${i}`}
                        value={answers[q] ?? ""}
                        onChange={(e) => setAnswers((a) => ({ ...a, [q]: e.target.value }))}
                        rows={2}
                        placeholder={needs.has(q) ? "The agent couldn't answer this from your resume." : undefined}
                        className={cn("min-h-16", empty && "border-[#e3c587] bg-[#fffdf8]")}
                      />
                    )}
                  </div>
                )
              })}
              {standard.length > 0 && (
                <label className="flex items-start gap-2.5 border-t border-border pt-4 text-[13px] leading-snug">
                  <Checkbox checked={remember} onCheckedChange={(v) => setRemember(Boolean(v))} className="mt-0.5" />
                  <span>
                    Remember my answers to {standard.map((q) => STANDARD_LABELS[KEY_FOR_QUESTION[q]].toLowerCase()).join(", ")}{" "}
                    <span className="text-muted-foreground">
                      for future applications. You can change them any time in Preferences.
                    </span>
                  </span>
                </label>
              )}
            </div>
          )}
        </Panel>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-8">
        <section className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="border-b border-border bg-ink px-5 py-4 text-white">
            <p className="flex items-center gap-2 font-mono text-[11px] tracking-[0.06em] text-signal uppercase">
              <ShieldCheck className="size-3.5" /> Approval gate
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-white/65">
              Approving saves this exact text as a ready-to-send application. Nothing goes to the employer automatically.
            </p>
          </div>
          <div className="space-y-4 p-5">
            <ul className="space-y-2 text-[13px]">
              <li className="flex items-center gap-2">
                {coverMissing ? <span className="size-3.5 rounded-full border border-warning" /> : <Check className="size-3.5 text-success" />}
                Cover note {coverMissing ? "is empty" : "written"}
              </li>
              <li className="flex items-center gap-2">
                {missing.length ? <span className="size-3.5 rounded-full border border-warning" /> : <Check className="size-3.5 text-success" />}
                {missing.length ? `${missing.length} answer${missing.length > 1 ? "s" : ""} needed` : "All questions answered"}
              </li>
              <li className={cn("flex items-center gap-2", expiringSoon && "text-warning")}>
                <Clock className="size-3.5" /> Expires {timeAgo(approval.expires_at)}
              </li>
            </ul>
            <Button size="lg" className="w-full" disabled={blocked || decide.isPending} onClick={() => send("approved")}>
              {decide.isPending && decide.variables?.decision === "approved" ? <Loader2 className="animate-spin" /> : <Check />}
              Approve application
            </Button>
            {blocked && (
              <p className="text-xs text-muted-foreground">Answer the marked questions to approve.</p>
            )}
            <Button variant="outline" className="w-full" disabled={decide.isPending} onClick={() => setConfirmReject(true)}>
              Reject
            </Button>
          </div>
        </section>

        {approval.job.apply_url && (
          <a
            href={approval.job.apply_url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={buttonVariants({ variant: "ghost", className: "w-full" })}
          >
            View posting on {hostname(approval.job.apply_url) ?? "employer site"} <ArrowUpRight />
          </a>
        )}
      </aside>

      <AlertDialog open={confirmReject} onOpenChange={setConfirmReject}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reject this draft?</AlertDialogTitle>
            <AlertDialogDescription>
              Nothing is sent. The job is marked as rejected and won&apos;t be suggested in future searches.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <Button variant="destructive" disabled={decide.isPending} onClick={() => send("rejected")}>
              {decide.isPending && <Loader2 className="animate-spin" />}
              Reject
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function ReadOnly({ approval }: { approval: Approval }) {
  const apps = useApplications()
  const app = apps.data?.applications.find((a) => a.match_id === approval.match_id)
  const answers = Object.entries(approval.draft.answers ?? {})
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1fr_330px]">
      <div className="space-y-6">
        <Panel title="Cover note">
          <p className="text-[14.5px] leading-[1.7] whitespace-pre-line">{approval.draft.cover_note || "—"}</p>
        </Panel>
        {answers.length > 0 && (
          <Panel title="Screening answers">
            <dl className="space-y-4">
              {answers.map(([q, a]) => (
                <div key={q}>
                  <dt className="text-[13px] font-medium">{q}</dt>
                  <dd className="mt-1 text-[14px] text-foreground/80">{a || "—"}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        )}
      </div>
      <Panel title="Decision">
        <div className="space-y-3 text-[13px]">
          <StatusTag status={approval.status} />
          <p className="text-muted-foreground">
            {approval.status === "expired"
              ? `Expired ${formatDate(approval.expires_at, true)}. Draft the application again from the match to start over.`
              : `Decided ${formatDate(approval.decided_at, true)}.`}
          </p>
          {app && (
            <Link href={`/applications/${app.id}`} className={buttonVariants({ className: "w-full" })}>
              Open application
            </Link>
          )}
          {approval.status === "expired" && (
            <Link href={`/matches/${approval.match_id}`} className={buttonVariants({ variant: "outline", className: "w-full" })}>
              Back to match
            </Link>
          )}
        </div>
      </Panel>
    </div>
  )
}

export default function ApprovalDetailView() {
  const { id } = useParams<{ id: string }>()
  const approval = useApproval(Number(id))

  if (approval.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-28" />
        <Skeleton className="h-96" />
      </div>
    )
  }
  if (approval.isError) return <ErrorState error={approval.error} retry={() => approval.refetch()} />
  const a = approval.data!

  return (
    <div className="space-y-8">
      <div>
        <Link href="/approvals" className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground uppercase hover:text-foreground">
          <ArrowLeft className="size-3.5" /> All approvals
        </Link>
        <div className="mt-4 flex flex-col gap-5 border-b border-border pb-7 md:flex-row md:items-end md:justify-between">
          <div className="flex items-start gap-6">
            {typeof a.match.score === "number" && <Score value={a.match.score} size="lg" />}
            <div className="min-w-0">
              <p className="eyebrow">{a.job.company ?? "Unknown company"}</p>
              <h1 className="display mt-2 text-[30px] leading-[1.12] md:text-[38px]">{a.job.title ?? "Application draft"}</h1>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <StatusTag status={a.status} />
                <Tag>Assisted mode</Tag>
              </div>
            </div>
          </div>
          <Link href={`/matches/${a.match_id}`} className={buttonVariants({ variant: "outline" })}>
            View match
          </Link>
        </div>
      </div>
      {a.status === "pending" ? <Editor approval={a} /> : <ReadOnly approval={a} />}
    </div>
  )
}
