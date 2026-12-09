"use client"

import { useState } from "react"
import { CheckCircle2, Loader2, Mail, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { Field } from "@/components/app/field"
import { Panel, Tag } from "@/components/app/ui-bits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate } from "@/lib/format"
import {
  type MailProvider,
  type MailSettings,
  useDeleteMailSettings,
  useMailSettings,
  useSaveMailSettings,
  useTestMailSettings,
} from "@/lib/queries"

const PROVIDERS: { value: MailProvider; label: string; help: React.ReactNode }[] = [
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
  const [provider, setProvider] = useState<MailProvider>(current?.provider ?? "gmail")
  const [username, setUsername] = useState(current?.username ?? "")
  const [password, setPassword] = useState("")
  const [fromName, setFromName] = useState(current?.from_name ?? "")
  const [host, setHost] = useState(current?.provider === "custom" ? current.smtp_host : "")
  const [port, setPort] = useState(String(current?.provider === "custom" ? current.smtp_port : 587))
  const [security, setSecurity] = useState<"starttls" | "ssl">(current?.security ?? "starttls")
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
        <select id="mail-provider" className={selectClass} value={provider} onChange={(e) => setProvider(e.target.value as MailProvider)}>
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
        hint={current ? "Leave empty to keep the saved password. It's stored encrypted and never shown again." : "Stored encrypted and never shown again."}
      >
        <Input
          id="mail-pass"
          type="password"
          autoComplete="new-password"
          required={!current}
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

/** Settings: the mailbox email applications are sent from. */
export function MailSettingsPanel() {
  const settings = useMailSettings()
  const test = useTestMailSettings()
  const remove = useDeleteMailSettings()
  const [editing, setEditing] = useState(false)
  const current = settings.data ?? null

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
        <MailForm current={current} onDone={() => setEditing(false)} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
            <span className="font-medium">{current.from_email}</span>
            <Tag>{PROVIDERS.find((p) => p.value === current.provider)?.label ?? current.smtp_host}</Tag>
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
                  onSuccess: () => toast.success("Signed in to your mail server. Nothing was sent."),
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              {test.isPending && <Loader2 className="animate-spin" />}
              Test connection
            </Button>
            <Button variant="outline" onClick={() => setEditing(true)}>
              Change
            </Button>
            <Button
              variant="ghost"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => toast.success("Removed. The saved password was deleted."),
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
