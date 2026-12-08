import Link from "next/link"
import { AlertTriangle, type LucideIcon } from "lucide-react"

import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-5 border-b border-border pb-7 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="display mt-2 text-[32px] leading-[1.1] md:text-[40px]">{title}</h1>
        {description && (
          <p className="mt-2.5 max-w-2xl text-[14.5px] leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Panel({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  children: React.ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section className={cn("rounded-lg border border-border bg-card", className)}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            {title && <h2 className="text-[14px] font-medium tracking-[-0.01em]">{title}</h2>}
            {description && <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={cn("p-5", bodyClassName)}>{children}</div>
    </section>
  )
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon
  title: string
  description?: React.ReactNode
  action?: { href: string; label: string } | React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center rounded-lg border border-dashed border-border bg-card/60 px-6 py-14 text-center",
        className,
      )}
    >
      {Icon && (
        <span className="grid size-10 place-items-center rounded-md border border-border bg-card">
          <Icon className="size-4.5 text-muted-foreground" />
        </span>
      )}
      <p className="mt-4 text-[15px] font-medium tracking-[-0.01em]">{title}</p>
      {description && (
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">{description}</p>
      )}
      {action && (
        <div className="mt-6">
          {typeof action === "object" && action !== null && "href" in action ? (
            <Link href={action.href} className={buttonVariants({ size: "sm" })}>
              {action.label}
            </Link>
          ) : (
            action
          )}
        </div>
      )}
    </div>
  )
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-destructive/25 bg-destructive/5 p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="flex-1">
        <p className="font-medium text-destructive">Couldn&apos;t load this.</p>
        <p className="mt-0.5 text-muted-foreground">
          {error instanceof Error ? error.message : "Unknown error."}
        </p>
      </div>
      {retry && (
        <button onClick={retry} className="font-mono text-xs underline underline-offset-4">
          Retry
        </button>
      )}
    </div>
  )
}

export function ListSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("space-y-2", className)}>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-[72px] w-full rounded-lg" />
      ))}
    </div>
  )
}

type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "dark"

const tones: Record<Tone, string> = {
  neutral: "border-border bg-muted text-foreground/70",
  info: "border-[#cbd8ff] bg-signal-soft text-[#2c47b8]",
  success: "border-[#bfe3d1] bg-success-soft text-success",
  warning: "border-[#ecd7ad] bg-warning-soft text-warning",
  danger: "border-destructive/25 bg-destructive/5 text-destructive",
  dark: "border-ink bg-ink text-white",
}

export function Tag({
  tone = "neutral",
  children,
  className,
  dot,
}: {
  tone?: Tone
  children: React.ReactNode
  className?: string
  dot?: boolean
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center gap-1.5 rounded-[4px] border px-1.5 font-mono text-[10.5px] font-medium tracking-[0.03em] whitespace-nowrap uppercase",
        tones[tone],
        className,
      )}
    >
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}

const statusTone: Record<string, Tone> = {
  running: "info",
  completed: "success",
  failed: "danger",
  waiting_for_approval: "warning",
  new: "info",
  shortlisted: "dark",
  rejected: "neutral",
  applied: "success",
  pending: "warning",
  approved: "success",
  expired: "neutral",
  prepared: "info",
  submitted: "success",
  needs_user: "warning",
}

const statusLabel: Record<string, string> = {
  waiting_for_approval: "Awaiting approval",
  needs_user: "Needs you",
  prepared: "Ready to send",
}

export function StatusTag({ status, className }: { status: string; className?: string }) {
  return (
    <Tag tone={statusTone[status] ?? "neutral"} dot className={className}>
      {statusLabel[status] ?? status.replace(/_/g, " ")}
    </Tag>
  )
}

/** Match score as a number with a thin meter. */
export function Score({ value, size = "md" }: { value: number; size?: "md" | "lg" }) {
  const v = Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div className={cn("flex flex-col", size === "lg" ? "w-24" : "w-14")}>
      <span
        className={cn(
          "font-mono tabular-nums tracking-tight",
          size === "lg" ? "text-4xl font-light" : "text-[17px]",
        )}
      >
        {v}
      </span>
      <span className="mt-1.5 h-[3px] w-full overflow-hidden rounded-full bg-border">
        <span
          className={cn("block h-full rounded-full", v >= 75 ? "bg-ink" : v >= 55 ? "bg-[#5d79e8]" : "bg-[#a9b4c4]")}
          style={{ width: `${v}%` }}
        />
      </span>
    </div>
  )
}
