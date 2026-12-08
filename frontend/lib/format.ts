import type { Salary } from "@/lib/types"

// Backend timestamps are naive UTC ("2026-01-01T10:00:00"); read them as UTC.
export function parseDate(value: string | null | undefined) {
  if (!value) return null
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" })

export function timeAgo(value: string | null | undefined) {
  const date = parseDate(value)
  if (!date) return "—"
  const seconds = Math.round((date.getTime() - Date.now()) / 1000)
  const abs = Math.abs(seconds)
  if (abs < 45) return seconds <= 0 ? "just now" : "in a moment"
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute")
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour")
  if (abs < 86400 * 30) return rtf.format(Math.round(seconds / 86400), "day")
  return formatDate(value)
}

export function formatDate(value: string | null | undefined, withTime = false) {
  const date = parseDate(value)
  if (!date) return "—"
  return date.toLocaleString("en", {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  })
}

export function duration(start: string | null | undefined, end: string | null | undefined) {
  const a = parseDate(start)
  const b = parseDate(end) ?? new Date()
  if (!a) return "—"
  const s = Math.max(0, Math.round((b.getTime() - a.getTime()) / 1000))
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`
}

export function formatSalary(salary: Salary) {
  if (!salary) return null
  if (salary.text) return salary.text
  if (!salary.min && !salary.max) return null
  const fmt = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : n.toLocaleString("en"))
  const cur = salary.currency ? `${salary.currency} ` : ""
  const range =
    salary.min && salary.max
      ? `${fmt(salary.min)}–${fmt(salary.max)}`
      : fmt((salary.min ?? salary.max) as number)
  return `${cur}${range}${salary.period ? ` / ${salary.period}` : ""}`
}

export const humanize = (value: string | null | undefined) =>
  value ? value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "—"

export function hostname(url: string | null | undefined) {
  if (!url) return null
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return null
  }
}
