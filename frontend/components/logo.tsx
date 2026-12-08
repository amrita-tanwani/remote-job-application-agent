import Link from "next/link"
import { cn } from "@/lib/utils"
import { brand } from "@/lib/brand"

/** Mark: a signal passing through a gate (the approval step). */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className={cn("size-5", className)}>
      <rect x="1" y="1" width="22" height="22" rx="5" stroke="currentColor" strokeOpacity=".35" />
      <circle cx="6.5" cy="12" r="1.6" fill="currentColor" />
      <circle cx="11" cy="12" r="1.6" fill="currentColor" fillOpacity=".55" />
      <path d="M15 6.5v11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="18.6" cy="12" r="1.6" fill="currentColor" />
    </svg>
  )
}

export function Logo({
  href = "/",
  className,
  showStage = false,
}: {
  href?: string
  className?: string
  showStage?: boolean
}) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark />
      <span className="text-[15px] font-medium tracking-[-0.02em]">{brand.name}</span>
      {showStage && (
        <span className="rounded-[4px] border border-current/20 px-1.5 py-px font-mono text-[10px] tracking-[0.06em] uppercase opacity-70">
          {brand.stage}
        </span>
      )}
    </Link>
  )
}
