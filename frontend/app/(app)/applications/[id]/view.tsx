"use client"

import Link from "next/link"
import { useParams } from "next/navigation"
import { useState } from "react"
import { ArrowLeft, ArrowUpRight, Check, Loader2 } from "lucide-react"
import { toast } from "sonner"

import { CopyButton } from "@/components/app/copy-button"
import { EmailApplyPanel } from "@/components/app/email-apply"
import { ExtensionApplyPanel } from "@/components/app/extension-apply"
import { ErrorState, Panel, StatusTag, Tag } from "@/components/app/ui-bits"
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
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate, hostname, humanize } from "@/lib/format"
import { useApplication, useMarkSubmitted } from "@/lib/queries"
import { cn } from "@/lib/utils"

export default function ApplicationDetailView() {
  const { id } = useParams<{ id: string }>()
  const app = useApplication(Number(id))
  const mark = useMarkSubmitted()
  const [confirm, setConfirm] = useState(false)

  if (app.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-28" />
        <Skeleton className="h-96" />
      </div>
    )
  }
  if (app.isError) return <ErrorState error={app.error} retry={() => app.refetch()} />

  const a = app.data!
  const cover = a.payload?.cover_note ?? ""
  const answers = Object.entries(a.payload?.answers ?? {})
  const submitted = a.status === "submitted"
  const host = hostname(a.apply_url)

  const steps = [
    { title: "Open the posting", done: submitted },
    { title: "Paste your approved text", done: submitted },
    { title: "Mark it submitted", done: submitted },
  ]

  return (
    <div className="space-y-8">
      <div>
        <Link href="/applications" className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground uppercase hover:text-foreground">
          <ArrowLeft className="size-3.5" /> All applications
        </Link>
        <div className="mt-4 flex flex-col gap-5 border-b border-border pb-7 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <p className="eyebrow">{a.company ?? "Unknown company"}</p>
            <h1 className="display mt-2 text-[30px] leading-[1.12] md:text-[38px]">{a.job_title}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StatusTag status={a.status} />
              <Tag>{humanize(a.mode)} mode</Tag>
              {a.submitted_at && <Tag>Submitted {formatDate(a.submitted_at)}</Tag>}
            </div>
          </div>
          <Link href={`/matches/${a.match_id}`} className={buttonVariants({ variant: "outline" })}>
            View match
          </Link>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_330px]">
        <div className="space-y-6">
          <EmailApplyPanel applicationId={a.id} canSend={a.status === "prepared"} />
          <Panel title="Cover note" action={cover ? <CopyButton text={cover} /> : null}>
            <p className="text-[14.5px] leading-[1.7] whitespace-pre-line">{cover || "—"}</p>
          </Panel>
          {answers.length > 0 && (
            <Panel title="Screening answers" bodyClassName="p-0">
              <dl className="divide-y divide-border">
                {answers.map(([q, ans]) => (
                  <div key={q} className="px-5 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-[13px] font-medium">{q}</dt>
                      {ans && <CopyButton text={ans} />}
                    </div>
                    <dd className="mt-1 text-[14px] text-foreground/80">{ans || "—"}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
          )}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-8">
          {!submitted && a.status === "prepared" && a.apply_url && <ExtensionApplyPanel applicationId={a.id} />}
          <Panel title={submitted ? "Submitted" : "Send it yourself"} description={submitted ? undefined : "Assisted mode: you submit on the employer's site."}>
            <ol className="space-y-3">
              {steps.map((s, i) => (
                <li key={s.title} className="flex items-center gap-3 text-[13.5px]">
                  <span
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-full border font-mono text-[11px]",
                      s.done ? "border-ink bg-ink text-white" : "border-border text-muted-foreground",
                    )}
                  >
                    {s.done ? <Check className="size-3" /> : i + 1}
                  </span>
                  {s.title}
                </li>
              ))}
            </ol>
            <div className="mt-5 space-y-2">
              {a.apply_url && (
                <a
                  href={a.apply_url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className={buttonVariants({ variant: submitted ? "outline" : "default", className: "w-full" })}
                >
                  Open {host ?? "posting"} <ArrowUpRight />
                </a>
              )}
              {!submitted && (
                <Button variant="outline" className="w-full" onClick={() => setConfirm(true)}>
                  <Check /> Mark as submitted
                </Button>
              )}
            </div>
          </Panel>
        </aside>
      </div>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Did you submit this application?</AlertDialogTitle>
            <AlertDialogDescription>
              Only confirm once you&apos;ve sent it on the employer&apos;s site.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <Button
              disabled={mark.isPending}
              onClick={() =>
                mark.mutate(a.id, {
                  onSuccess: () => {
                    setConfirm(false)
                    toast.success("Marked as submitted. Good luck!")
                  },
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              {mark.isPending && <Loader2 className="animate-spin" />}
              Yes, I submitted it
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
