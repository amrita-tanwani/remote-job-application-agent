"use client"

import Link from "next/link"
import { Fragment, useState } from "react"
import { Activity, ChevronRight, Download } from "lucide-react"

import { EmptyState, ErrorState, ListSkeleton, PageHeader, Tag } from "@/components/app/ui-bits"
import { buttonVariants } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { formatDate } from "@/lib/format"
import { useAudit } from "@/lib/queries"
import { cn } from "@/lib/utils"

const TYPES = [
  { value: "all", label: "All events" },
  { value: "workflow_started", label: "Workflow started" },
  { value: "agent_completed", label: "Agent finished" },
  { value: "agent_failed", label: "Agent failed" },
  { value: "approval_requested", label: "Approval requested" },
  { value: "approval_decision_processed", label: "Decisions" },
  { value: "tool_call", label: "Tool calls" },
  { value: "workflow_failed", label: "Workflow failed" },
]

function summary(detail: Record<string, unknown> | null) {
  if (!detail) return ""
  const parts: string[] = []
  if (typeof detail.agent === "string") parts.push(detail.agent.replace(/_agent$/, ""))
  if (typeof detail.tool_name === "string") parts.push(detail.tool_name)
  if (typeof detail.workflow_mode === "string") parts.push(detail.workflow_mode)
  if (typeof detail.duration_seconds === "number") parts.push(`${Math.round(detail.duration_seconds)}s`)
  const result = detail.result as { status?: string } | undefined
  if (result?.status) parts.push(result.status)
  if (typeof detail.error === "string") parts.push(detail.error.slice(0, 80))
  return parts.join(" · ")
}

export default function ActivityView() {
  const [type, setType] = useState("all")
  const audit = useAudit(type === "all" ? undefined : type)
  const [open, setOpen] = useState<number | null>(null)

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Agent"
        title="Audit log"
        description="An append-only record of every agent step, tool call and decision on your account. Newest first."
        actions={
          <a
            href="/api/proxy/audit/events?format=csv&limit=1000"
            download="audit_events.csv"
            className={buttonVariants({ variant: "outline" })}
          >
            <Download /> Export CSV
          </a>
        }
      />

      <Select items={TYPES} value={type} onValueChange={(v) => setType((v as string) ?? "all")}>
        <SelectTrigger className="w-56" aria-label="Event type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {TYPES.map((t) => (
            <SelectItem key={t.value} value={t.value}>
              {t.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {audit.isLoading ? (
        <ListSkeleton rows={6} />
      ) : audit.isError ? (
        <ErrorState error={audit.error} retry={() => audit.refetch()} />
      ) : audit.data!.events.length === 0 ? (
        <EmptyState icon={Activity} title="No events" description="Events appear once you run a search or draft an application." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[720px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-border">
                {["", "Time", "Event", "Actor", "Run", "Detail"].map((h) => (
                  <th key={h} className="eyebrow px-4 py-2.5 text-[10px] font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {audit.data!.events.map((e) => (
                <Fragment key={e.id}>
                  <tr
                    className="cursor-pointer transition-colors hover:bg-muted/40"
                    onClick={() => setOpen(open === e.id ? null : e.id)}
                  >
                    <td className="w-8 pl-4">
                      <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform", open === e.id && "rotate-90")} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[12px] whitespace-nowrap text-muted-foreground">
                      {formatDate(e.created_at, true)}
                    </td>
                    <td className="px-4 py-2.5 font-medium whitespace-nowrap">{e.event_type.replace(/_/g, " ")}</td>
                    <td className="px-4 py-2.5">
                      <Tag tone={e.actor === "user" ? "dark" : "neutral"}>{e.actor}</Tag>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[12px]">
                      {e.run_id ? (
                        <Link href={`/runs/${e.run_id}`} onClick={(ev) => ev.stopPropagation()} className="underline-offset-4 hover:underline">
                          #{e.run_id}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="max-w-[320px] truncate px-4 py-2.5 text-muted-foreground">{summary(e.detail)}</td>
                  </tr>
                  {open === e.id && (
                    <tr className="bg-muted/30">
                      <td colSpan={6} className="px-4 py-3">
                        <pre className="max-h-80 overflow-auto rounded-md border border-border bg-card p-3 font-mono text-[11.5px] leading-relaxed">
                          {JSON.stringify(e.detail, null, 2)}
                        </pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
