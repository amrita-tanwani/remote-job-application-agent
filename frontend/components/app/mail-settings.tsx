"use client"

import { useEffect, useState } from "react"
import { CheckCircle2, Loader2, Mail, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { Field } from "@/components/app/field"
import { Panel, Tag } from "@/components/app/ui-bits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate } from "@/lib/format"
import { useQueryClient } from "@tanstack/react-query"

import {
  type MailSettings,
  type SmtpProvider,
  useDeleteMailSettings,
  useMailOptions,
  useMailSettings,
  useSaveMailSettings,
  useStartGmail,
  useTestMailSettings,
} from "@/lib/queries"

// Set by app/api/mail/google/callback after Google sends the user back.
const GMAIL_RESULT_COOKIE = "relay_gmail_result"

function takeGmailResult(): { ok: boolean; message: string } | null {
  const entry = document.cookie.split("; ").find((c) => c.startsWith(`${GMAIL_RESULT_COOKIE}=`))
  if (!entry) return null
  document.cookie = `${GMAIL_RESULT_COOKIE}=; path=/; max-age=0; samesite=lax`
  try {
    const value = JSON.parse(decodeURIComponent(entry.slice(GMAIL_RESULT_COOKIE.length + 1)))
    return typeof value?.message === "string" ? { ok: Boolean(value.ok), message: value.message } : null
  } catch {
    return null
  }
}

const PROVIDERS: { value: SmtpProvider; label: string; help: React.ReactNode }[] = [
  {
    value: "gmail",
    label: "Gmail",
    help: (
      <>
        Gmail needs an <strong>App Password</strong>, not your normal password: turn on 2-Step Verification, then
        create one at{" "}
        <a className="underline" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">
          myaccount.google.com/apppasswords
        </a>
        .
      </>
    ),
  },
  { value: "outlook", label: "Outlook / Microsoft 365", help: "Use an app password if your account has two-step verification." },
  { value: "zoho", label: "Zoho Mail", help: "Use an app-specific password from Zoho's security settings." },
  { value: "custom", label: "Other (SMTP)", help: "Your provider's SMTP server details." },
]

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"

function MailForm({ current, onDone }: { current: MailSettings | null; onDone: () => void }) {
  const save = useSaveMailSettings()
  const smtpCurrent = current && current.provider !== "gmail_api" ? current : null
  const [provider, setProvider] = useState<SmtpProvider>((smtpCurrent?.provider as SmtpProvider | undefined) ?? "gmail")
  const [username, setUsername] = useState(smtpCurrent?.username ?? "")
  const [password, setPassword] = useState("")
  const [fromName, setFromName] = useState(current?.from_name ?? "")
  const [host, setHost] = useState(current?.provider === "custom" ? current.smtp_host : "")
  const [port, setPort] = useState(String(current?.provider === "custom" ? current.smtp_port : 587))
  const [security, setSecurity] = useState<"starttls" | "ssl">(
    smtpCurrent?.security === "ssl" ? "ssl" : "starttls",
  )
  const info = PROVIDERS.find((p) => p.value === provider)!

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    save.mutate(
      {
        provider,
        username: username.trim(),
        ...(password ? { password } : {}),
        from_email: username.trim(),
        from_name: fromName.trim() || undefined,
        ...(provider === "custom" ? { smtp_host: host.trim(), smtp_port: Number(port), security } : {}),
      },
      {
        onSuccess: () => {
          setPassword("")
          toast.success("Saved. Use Test connection to check it.")
          onDone()
        },
        onError: (error) => toast.error(error.message),
      },
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Mail provider" htmlFor="mail-provider" hint={info.help}>
        <select id="mail-provider" className={selectClass} value={provider} onChange={(e) => setProvider(e.target.value as SmtpProvider)}>
          {PROVIDERS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Email address" htmlFor="mail-user">
          <Input id="mail-user" type="email" autoComplete="email" required value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="Your name (shown to employers)" htmlFor="mail-name">
          <Input id="mail-name" autoComplete="name" value={fromName} maxLength={120} onChange={(e) => setFromName(e.target.value)} />
        </Field>
      </div>
      <Field
        label={provider === "gmail" ? "App Password" : "Password"}
        htmlFor="mail-pass"
        hint={smtpCurrent ? "Leave empty to keep the saved password. It's stored encrypted and never shown again." : "Stored encrypted and never shown again."}
      >
        <Input
          id="mail-pass"
          type="password"
          autoComplete="new-password"
          required={!smtpCurrent}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      {provider === "custom" && (
        <div className="grid gap-4 sm:grid-cols-[1fr_100px_140px]">
          <Field label="SMTP server" htmlFor="mail-host">
            <Input id="mail-host" required placeholder="smtp.example.com" value={host} onChange={(e) => setHost(e.target.value)} />
          </Field>
          <Field label="Port" htmlFor="mail-port">
            <Input id="mail-port" required type="number" value={port} onChange={(e) => setPort(e.target.value)} />
          </Field>
          <Field label="Security" htmlFor="mail-sec">
            <select id="mail-sec" className={selectClass} value={security} onChange={(e) => setSecurity(e.target.value as "starttls" | "ssl")}>
              <option value="starttls">STARTTLS</option>
              <option value="ssl">SSL/TLS</option>
            </select>
          </Field>
        </div>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" />}
          Save
        </Button>
        {current && (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}

/** "Connect Gmail": Google OAuth, sends through the Gmail API (works where SMTP is blocked). */
function ConnectGmail({ fromName, reconnect = false }: { fromName?: string | null; reconnect?: boolean }) {
  const start = useStartGmail()
  const [leaving, setLeaving] = useState(false)

  return (
    <Button
      type="button"
      variant={reconnect ? "outline" : "default"}
      disabled={start.isPending || leaving}
      onClick={() =>
        start.mutate(fromName ?? undefined, {
          onSuccess: ({ url }) => {
            setLeaving(true)
            window.location.assign(url)
          },
          onError: (e) => toast.error(e.message),
        })
      }
    >
      {(start.isPending || leaving) && <Loader2 className="animate-spin" />}
      {reconnect ? "Reconnect Gmail" : "Connect Gmail"}
    </Button>
  )
}

/** Settings: the mailbox email applications are sent from. */
export function MailSettingsPanel() {
  const qc = useQueryClient()
  const settings = useMailSettings()
  const options = useMailOptions()
  const test = useTestMailSettings()
  const remove = useDeleteMailSettings()
  const [editing, setEditing] = useState(false)
  const current = settings.data ?? null
  const gmailOffered = options.data?.gmail_api ?? false
  const isGmailApi = current?.provider === "gmail_api"

  // Back from Google: show how Connect Gmail went.
  useEffect(() => {
    const result = takeGmailResult()
    if (!result) return
    if (result.ok) toast.success(result.message)
    else toast.error(result.message)
    qc.invalidateQueries({ queryKey: ["mail-settings"] })
    qc.invalidateQueries({ queryKey: ["email-apply"] })
  }, [qc])

  return (
    <Panel
      title={
        <span id="email" className="flex items-center gap-2">
          <Mail className="size-4" /> Email sending
        </span>
      }
      description="Some jobs take applications by email. Relay sends them from your own mailbox, only when you press Send."
    >
      {settings.isLoading ? (
        <Skeleton className="h-24" />
      ) : !current || editing ? (
        <div className="space-y-5">
          {gmailOffered && (
            <div className="space-y-3 rounded-md border border-border bg-muted/40 p-4">
              <div className="text-[13.5px]">
                <div className="font-medium">Use your Gmail account</div>
                <p className="mt-1 text-muted-foreground">
                  Sign in with Google and allow Relay to send email for you. Relay can&apos;t read your mailbox, and
                  you can remove access at any time.
                </p>
              </div>
              <ConnectGmail fromName={current?.from_name} />
            </div>
          )}
          {gmailOffered && <div className="eyebrow">Or use a mail server (SMTP)</div>}
          <MailForm current={current} onDone={() => setEditing(false)} />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
            <span className="font-medium">{current.from_email}</span>
            <Tag>
              {isGmailApi
                ? "Gmail (connected with Google)"
                : (PROVIDERS.find((p) => p.value === current.provider)?.label ?? current.smtp_host)}
            </Tag>
            {current.verified_at ? (
              <Tag tone="success">
                <CheckCircle2 className="size-3" /> Checked {formatDate(current.verified_at)}
              </Tag>
            ) : (
              <Tag tone="warning">Not checked yet</Tag>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={test.isPending}
              onClick={() =>
                test.mutate(undefined, {
                  onSuccess: () =>
                    toast.success(
                      isGmailApi ? "Gmail access works. Nothing was sent." : "Signed in to your mail server. Nothing was sent.",
                    ),
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              {test.isPending && <Loader2 className="animate-spin" />}
              Test connection
            </Button>
            {isGmailApi && gmailOffered && <ConnectGmail fromName={current.from_name} reconnect />}
            <Button variant="outline" onClick={() => setEditing(true)}>
              Change
            </Button>
            <Button
              variant="ghost"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () =>
                    toast.success(
                      isGmailApi
                        ? "Removed. Relay's access to your Gmail was revoked."
                        : "Removed. The saved password was deleted.",
                    ),
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              <Trash2 /> Remove
            </Button>
          </div>
        </div>
      )}
    </Panel>
  )
}
