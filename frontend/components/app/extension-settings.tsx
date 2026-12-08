"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { KeyRound, Loader2, Unplug } from "lucide-react"
import { toast } from "sonner"

import { CopyButton } from "@/components/app/copy-button"
import { Panel, Tag } from "@/components/app/ui-bits"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useExtensionBridge } from "@/lib/extension-bridge"
import { formatDate, parseDate, timeAgo } from "@/lib/format"
import { useCreatePairingCode, useExtensionConnections, useMe, useRevokeConnection } from "@/lib/queries"

function useSecondsLeft(until: string | null) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!until) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [until])
  const end = parseDate(until)?.getTime()
  return end ? Math.max(0, Math.round((end - now) / 1000)) : 0
}

const noSubscribe = () => () => {}

export function ExtensionSettings() {
  const me = useMe()
  const { status } = useExtensionBridge()
  const connections = useExtensionConnections()
  const createCode = useCreatePairingCode()
  const revoke = useRevokeConnection()
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null)
  const secondsLeft = useSecondsLeft(code?.expires_at ?? null)
  const appAddress = useSyncExternalStore(noSubscribe, () => window.location.origin, () => "")

  const newCode = () =>
    createCode.mutate(undefined, {
      onSuccess: (data) => {
        setCode(data)
        createCode.reset()
      },
      onError: (e) => toast.error(e.message),
    })

  let here: React.ReactNode
  if (status.state === "checking") here = <Skeleton className="h-4 w-40" />
  else if (status.state === "missing") here = "Not installed in this browser."
  else if (!status.paired) here = "Installed, not connected yet."
  else if (status.email && me.data?.email && status.email !== me.data.email)
    here = `Connected to another account (${status.email}).`
  else here = "Installed and connected to this account."

  const expired = code !== null && secondsLeft === 0

  return (
    <Panel
      title="Browser extension"
      description="Fills an approved application on the employer's site. You review it and press Submit."
    >
      <div id="extension" className="scroll-mt-24 space-y-6">
        <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
          <span className="font-medium">This browser:</span>
          <span className="text-muted-foreground">{here}</span>
        </div>

        <ol className="list-decimal space-y-2 pl-5 text-[13px] leading-relaxed text-muted-foreground">
          <li>
            In Chrome or Edge, open <span className="font-mono text-foreground">chrome://extensions</span>, turn on
            Developer mode, choose <span className="text-foreground">Load unpacked</span> and select the{" "}
            <span className="font-mono text-foreground">extension/chrome</span> folder of this project.
          </li>
          <li>
            Open the Relay extension, set the app address to{" "}
            <span className="font-mono text-foreground">{appAddress || "this site's address"}</span> and enter a
            one-time code from below.
          </li>
          <li>
            On an approved application, press <span className="text-foreground">Open and fill</span>.
          </li>
        </ol>

        <div className="rounded-md border border-border p-4">
          {code && !expired ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-mono text-[26px] font-medium tracking-[0.18em]">{code.code}</p>
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  One-time code. Expires in {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}.
                </p>
              </div>
              <CopyButton text={code.code} />
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-[13px] text-muted-foreground">
                {expired ? "That code expired." : "Connect a browser with a one-time code (valid 10 minutes)."}
              </p>
              <Button variant="outline" onClick={newCode} disabled={createCode.isPending}>
                {createCode.isPending ? <Loader2 className="animate-spin" /> : <KeyRound />} Create code
              </Button>
            </div>
          )}
        </div>

        <div>
          <p className="text-[13.5px] font-medium">Connected browsers</p>
          {connections.isLoading ? (
            <Skeleton className="mt-3 h-10" />
          ) : !connections.data?.connections.length ? (
            <p className="mt-2 text-[13px] text-muted-foreground">None yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {connections.data.connections.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-[13.5px]">{c.label}</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <Tag>Connected {formatDate(c.created_at)}</Tag>
                      <Tag>{c.last_used_at ? `Used ${timeAgo(c.last_used_at)}` : "Not used yet"}</Tag>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={revoke.isPending}
                    onClick={() =>
                      revoke.mutate(c.id, {
                        onSuccess: () => toast.success("Browser disconnected."),
                        onError: (e) => toast.error(e.message),
                      })
                    }
                  >
                    <Unplug /> Disconnect
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  )
}
