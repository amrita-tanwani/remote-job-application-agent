"use client"

import { useQuery } from "@tanstack/react-query"
import { cn } from "@/lib/utils"

const labels = {
  operational: "All systems operational",
  degraded: "Some systems degraded",
  down: "Service unavailable",
} as const

/** Live status from /api/health (checks the backend's readiness probe). */
export function StatusLine({ className }: { className?: string }) {
  const { data } = useQuery({
    queryKey: ["health"],
    queryFn: async () => {
      const res = await fetch("/api/health", { cache: "no-store" })
      return (await res.json()) as { status: keyof typeof labels }
    },
    refetchInterval: 60_000,
  })

  const status = data?.status
  return (
    <span className={cn("inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.04em] uppercase", className)}>
      <span
        className={cn(
          "size-1.5 rounded-full",
          !status && "bg-current opacity-40",
          status === "operational" && "bg-emerald-500",
          status === "degraded" && "bg-amber-500",
          status === "down" && "bg-red-500",
        )}
      />
      {status ? labels[status] : "Checking status"}
    </span>
  )
}
