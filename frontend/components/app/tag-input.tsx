"use client"

import { useState } from "react"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"

/** Free-text chips: Enter or comma adds, Backspace on empty removes the last. */
export function TagInput({
  id,
  value,
  onChange,
  placeholder,
  max = 50,
  invalid,
}: {
  id?: string
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  max?: number
  invalid?: boolean
}) {
  const [draft, setDraft] = useState("")

  const add = (raw: string) => {
    const items = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    if (!items.length) return
    const seen = new Set(value.map((v) => v.toLowerCase()))
    const next = [...value]
    for (const item of items) {
      if (!seen.has(item.toLowerCase()) && next.length < max) {
        next.push(item.slice(0, 120))
        seen.add(item.toLowerCase())
      }
    }
    onChange(next)
    setDraft("")
  }

  return (
    <div
      aria-invalid={invalid || undefined}
      className={cn(
        "flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-md border border-input bg-card px-2 py-1.5 transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30",
        invalid && "border-destructive",
      )}
    >
      {value.map((tag) => (
        <span
          key={tag}
          className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-border bg-muted pr-1 pl-2 text-[13px]"
        >
          {tag}
          <button
            type="button"
            onClick={() => onChange(value.filter((t) => t !== tag))}
            className="grid size-4 place-items-center rounded-sm text-muted-foreground hover:bg-border hover:text-foreground"
            aria-label={`Remove ${tag}`}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        onChange={(e) => {
          const v = e.target.value
          if (v.endsWith(",")) add(v)
          else setDraft(v)
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            add(draft)
          } else if (e.key === "Backspace" && !draft && value.length) {
            onChange(value.slice(0, -1))
          }
        }}
        onBlur={() => add(draft)}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text")
          if (text.includes(",") || text.includes("\n")) {
            e.preventDefault()
            add(text.replace(/\n/g, ","))
          }
        }}
        placeholder={value.length ? "" : placeholder}
        className="h-6 min-w-[8rem] flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
      />
    </div>
  )
}
