"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Download, Loader2, LogOut, Trash2, UserX } from "lucide-react"
import { toast } from "sonner"

import { ExtensionSettings } from "@/components/app/extension-settings"
import { MailSettingsPanel } from "@/components/app/mail-settings"
import { PageHeader, Panel } from "@/components/app/ui-bits"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { authRequest } from "@/lib/api"
import { useDeleteAccount, useDeleteMyData, useMe } from "@/lib/queries"

function Row({ title, body, action }: { title: string; body: React.ReactNode; action: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="max-w-lg">
        <p className="text-[14px] font-medium">{title}</p>
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{body}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  )
}

export default function SettingsView() {
  const me = useMe()
  const router = useRouter()
  const qc = useQueryClient()
  const remove = useDeleteMyData()
  const [open, setOpen] = useState(false)
  const [confirmText, setConfirmText] = useState("")
  const [signingOut, setSigningOut] = useState(false)
  const removeAccount = useDeleteAccount()
  const [accountOpen, setAccountOpen] = useState(false)
  const [password, setPassword] = useState("")

  const deleteAccount = () =>
    removeAccount.mutate(password, {
      onSuccess: async () => {
        // The backend account is gone; clear the session cookies here.
        await authRequest("logout").catch(() => undefined)
        qc.clear()
        toast.success("Your account has been deleted.")
        router.replace("/")
        router.refresh()
      },
      onError: (e) => toast.error(e.message),
    })

  const signOut = async () => {
    setSigningOut(true)
    await authRequest("logout").catch(() => undefined)
    qc.clear()
    router.replace("/login")
    router.refresh()
  }

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Account" title="Settings" />

      <Panel title="Account">
        <div className="divide-y divide-border">
          <Row
            title="Email"
            body={me.isLoading ? <Skeleton className="h-4 w-48" /> : me.data?.email}
            action={null}
          />
          <Row
            title="Sign out"
            body="Ends this session and revokes its refresh token."
            action={
              <Button variant="outline" onClick={signOut} disabled={signingOut}>
                {signingOut ? <Loader2 className="animate-spin" /> : <LogOut />} Sign out
              </Button>
            }
          />
        </div>
      </Panel>

      <ExtensionSettings />

      <MailSettingsPanel />

      <Panel title="Your data">
        <div className="divide-y divide-border">
          <Row
            title="Export audit log"
            body="Every agent step, tool call and decision on your account, as CSV."
            action={
              <a
                href="/api/proxy/audit/events?format=csv&limit=1000"
                download="audit_events.csv"
                className={buttonVariants({ variant: "outline" })}
              >
                <Download /> Download CSV
              </a>
            }
          />
          <Row
            title="Delete my data"
            body="Removes your resumes and their files, preferences, matches, approvals, applications and saved workflow state. Your account stays; the audit log keeps its entries with drafts and answers removed."
            action={
              <Button variant="destructive" onClick={() => setOpen(true)}>
                <Trash2 /> Delete data
              </Button>
            }
          />
          <Row
            title="Delete account"
            body="Deletes your account and everything in it, including the audit log. You will be signed out."
            action={
              <Button variant="destructive" onClick={() => setAccountOpen(true)}>
                <UserX /> Delete account
              </Button>
            }
          />
        </div>
      </Panel>

      <AlertDialog
        open={accountOpen}
        onOpenChange={(v) => {
          setAccountOpen(v)
          if (!v) setPassword("")
        }}
      >
        <AlertDialogContent>
          <form
            className="contents"
            onSubmit={(e) => {
              e.preventDefault()
              if (password && !removeAccount.isPending) deleteAccount()
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your account?</AlertDialogTitle>
              <AlertDialogDescription>
                Your account, resumes, matches, approvals, applications and audit log are deleted permanently. This can&apos;t be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-2">
              <Label htmlFor="confirm-password" className="text-[13px]">
                Enter your password to confirm
              </Label>
              <Input
                id="confirm-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
              <Button type="submit" variant="destructive" disabled={!password || removeAccount.isPending}>
                {removeAccount.isPending && <Loader2 className="animate-spin" />}
                Delete account
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v)
          if (!v) setConfirmText("")
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all of your data?</AlertDialogTitle>
            <AlertDialogDescription>
              Resumes, files, preferences, matches, approvals and applications are deleted permanently. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="confirm-delete" className="text-[13px]">
              Type <span className="font-mono font-medium">DELETE</span> to confirm
            </Label>
            <Input id="confirm-delete" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={confirmText !== "DELETE" || remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => {
                    setOpen(false)
                    setConfirmText("")
                    toast.success("Your data has been deleted.")
                    router.push("/resume")
                  },
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              {remove.isPending && <Loader2 className="animate-spin" />}
              Delete permanently
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
