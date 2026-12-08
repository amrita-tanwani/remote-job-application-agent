"use client"

import { useRouter } from "next/navigation"
import { Loader2, Play } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { ApiError } from "@/lib/api"
import { useStartRun } from "@/lib/queries"

export function StartRunButton({
  size = "default",
  label = "New job search",
  variant = "default",
}: {
  size?: "default" | "sm" | "lg"
  label?: string
  variant?: "default" | "light" | "outline"
}) {
  const router = useRouter()
  const start = useStartRun()

  const onClick = () =>
    start.mutate(undefined, {
      onSuccess: (data) => router.push(`/runs/${data.run_id}`),
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409) {
          const id = /run_id=(\d+)/.exec(error.message)?.[1]
          toast.info("A search is already running.", {
            action: id ? { label: "View", onClick: () => router.push(`/runs/${id}`) } : undefined,
          })
          return
        }
        toast.error(error.message)
      },
    })

  return (
    <Button size={size} variant={variant} onClick={onClick} disabled={start.isPending}>
      {start.isPending ? <Loader2 className="animate-spin" /> : <Play />}
      {label}
    </Button>
  )
}
