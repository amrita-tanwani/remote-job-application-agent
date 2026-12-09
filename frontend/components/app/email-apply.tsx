"use client"

import Link from "next/link"
import { useState } from "react"
import { AlertTriangle, Loader2, Mail, Paperclip, Send } from "lucide-react"
import { toast } from "sonner"

import { Panel, Tag } from "@/components/app/ui-bits"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { formatDate } from "@/lib/format"
import { type EmailApply, useEmailApply, useSendApplicationEmail } from "@/lib/queries"
import { cn } from "@/lib/utils"

const OTHER = "__other__"
const validEmail = (v: string) => /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(v.trim())

function Composer({ data, onClose }: { data: EmailApply; onClose?: () => void }) {
  const send = useSendApplicationEmail()
  const [choice, setChoice] = useState(data.candidates[0]?.email ?? OTHER)
  const [otherTo, setOtherTo] = useState("")
  const [subject, setSubject] = useState(data.subject)
  const [body, setBody] = useState(data.body)
  const [attach, setAttach] = useState(data.attachment.available)
  const [confirm, setConfirm] = useState(false)

  const to = choice === OTHER ? otherTo.trim() : choice
  const ready = Boolean(data.mail) && validEmail(to) && subject.trim() && body.trim()

  const submit = () =>
    send.mutate(
      { id: data.application_id, to, subject: subject.trim(), body, attach_resume: attach },
      {
        onSuccess: () => {
          setConfirm(false)
          toast.success(`Sent to ${to}. Marked as submitted.`)
        },
        onError: (e) => {
          setConfirm(false)
          toast.error(e.message)
        },
      },
    )

  return (
    <div className="space-y-5">
      {!data.mail && (
        <div className="flex items-start gap-3 rounded-md border border-[#e3c587] bg-[#fffdf8] p-3 text-[13px]">
          <Mail className="mt-0.5 size-4 shrink-0" />
          <p>
            Connect your mailbox first, so the email comes from you.{" "}
            <Link href="/settings#email" className="font-medium underline">
              Set up email sending
            </Link>
          </p>
        </div>
      )}

      <div className="space-y-2">
        <Label className="text-[13px] font-medium">To</Label>
        <div role="radiogroup" aria-label="Recipient" className="space-y-2">
          {data.candidates.map((c) => (
            <label
              key={c.email}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-md border p-3 text-[13px]",
                choice === c.email ? "border-primary bg-primary/5" : "border-border",
              )}
            >
              <input type="radio" name="to" className="mt-1" checked={choice === c.email} onChange={() => setChoice(c.email)} />
              <span className="min-w-0">
                <span className="font-medium">{c.email}</span>{" "}
                <Tag className="ml-1">{c.source === "page" ? `Found on ${c.page_host ?? "the posting page"}` : "From the job description"}</Tag>
                {c.context && <span className="mt-1 block text-muted-foreground">&ldquo;{c.context}&rdquo;</span>}
              </span>
            </label>
          ))}
          <label className="flex cursor-pointer items-center gap-3 text-[13px]">
            <input type="radio" name="to" checked={choice === OTHER} onChange={() => setChoice(OTHER)} />
            {data.candidates.length ? "Another address" : "Address from the posting"}
          </label>
          {choice === OTHER && (
            <Input
              type="email"
              aria-label="Recipient address"
              placeholder="jobs@company.com"
              value={otherTo}
              onChange={(e) => setOtherTo(e.target.value)}
              aria-invalid={(otherTo && !validEmail(otherTo)) || undefined}
            />
          )}
        </div>
      </div>

      {data.instructions.length > 0 && (
        <div className="rounded-md border border-border bg-muted/40 p-3 text-[13px]">
          <p className="font-medium">The posting says</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-foreground/80">
            {data.instructions.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">Relay doesn&apos;t change your email for these. Edit the subject or text below if you want to follow them.</p>
        </div>
      )}

      {data.ai_traps.length > 0 && (
        <div className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-[13px]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div>
            <p className="font-medium">Lines aimed at AI tools, ignored</p>
            <ul className="mt-1 space-y-1 text-foreground/80">
              {data.ai_traps.map((line) => (
                <li key={line}>&ldquo;{line}&rdquo;</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="email-subject" className="text-[13px] font-medium">
          Subject {data.subject_from_posting && <Tag className="ml-1">As the posting asks</Tag>}
        </Label>
        <Input id="email-subject" value={subject} maxLength={250} onChange={(e) => setSubject(e.target.value)} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="email-body" className="text-[13px] font-medium">
          Email
        </Label>
        <Textarea id="email-body" rows={12} maxLength={20000} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-64 text-[14px] leading-[1.65]" />
      </div>

      <label className="flex items-center gap-2.5 text-[13px]">
        <Checkbox checked={attach} disabled={!data.attachment.available} onCheckedChange={(v) => setAttach(Boolean(v))} />
        <Paperclip className="size-3.5" />
        {data.attachment.available ? `Attach my resume (${data.attachment.file_name})` : "Your resume file isn't available. Upload it on the Resume page."}
      </label>

      <div className="flex gap-2">
        <Button disabled={!ready || send.isPending} onClick={() => setConfirm(true)}>
          <Send /> Send application
        </Button>
        {onClose && (
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        )}
      </div>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send this application?</AlertDialogTitle>
            <AlertDialogDescription>
              From {data.mail?.from_email} to {to}
              {attach ? `, with ${data.attachment.file_name} attached` : ", without your resume"}. It can&apos;t be unsent. The application is then
              marked as submitted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <Button disabled={send.isPending} onClick={submit}>
              {send.isPending && <Loader2 className="animate-spin" />}
              Send
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** Apply by email, for jobs whose posting gives an address instead of a form. */
export function EmailApplyPanel({ applicationId, canSend }: { applicationId: number; canSend: boolean }) {
  const info = useEmailApply(applicationId)
  const [open, setOpen] = useState(false)

  if (info.isLoading) return <Skeleton className="h-24" />
  if (info.isError || !info.data) return null
  const data = info.data

  if (data.sent) {
    return (
      <Panel title="Sent by email">
        <p className="text-[13.5px]">
          To <strong>{data.sent.to}</strong> from {data.sent.from} on {formatDate(data.sent.at, true)}
          {data.sent.resume_attached ? ", resume attached" : ""}.
        </p>
        <p className="mt-1 text-[13px] text-muted-foreground">Subject: {data.sent.subject}</p>
      </Panel>
    )
  }
  if (!canSend) return null

  const found = data.candidates.length > 0
  if (!found && !open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={buttonVariants({ variant: "ghost", className: "w-full justify-start" })}>
        <Mail /> This job takes applications by email? Send it from Relay
      </button>
    )
  }

  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Mail className="size-4" /> Apply by email
        </span>
      }
      description={
        found
          ? "This posting asks for applications by email. Review it, then send it from your own mailbox."
          : "Enter the address from the posting. The email goes out from your own mailbox."
      }
    >
      <Composer data={data} onClose={found ? undefined : () => setOpen(false)} />
    </Panel>
  )
}
