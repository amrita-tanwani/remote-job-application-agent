"use client"

import { useRef, useState } from "react"
import { FileUp, Loader2 } from "lucide-react"
import { toast } from "sonner"

import { useUploadResume } from "@/lib/queries"
import { cn } from "@/lib/utils"

// Uploads pass through Vercel, which refuses requests over 4.5 MB.
const MAX_BYTES = 4 * 1024 * 1024
const ACCEPT = ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"

function validate(file: File) {
  const name = file.name.toLowerCase()
  if (!name.endsWith(".pdf") && !name.endsWith(".docx")) return "Use a PDF or DOCX file."
  if (file.size > MAX_BYTES) return "The file must be 4 MB or smaller."
  if (file.size === 0) return "This file is empty."
  return null
}

export function ResumeDropzone({ compact = false, onUploaded }: { compact?: boolean; onUploaded?: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const upload = useUploadResume()

  const handle = (file: File | undefined) => {
    if (!file || upload.isPending) return
    const problem = validate(file)
    if (problem) {
      toast.error(problem)
      return
    }
    upload.mutate(file, {
      onSuccess: () => {
        toast.success("Resume parsed. Check the profile below.", {
          description: "Then start a new search to see jobs for this resume.",
        })
        onUploaded?.()
      },
      onError: (e) => toast.error(e.message),
    })
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        handle(e.dataTransfer.files?.[0])
      }}
      className={cn(
        "relative flex flex-col items-center justify-center rounded-lg border border-dashed text-center transition-colors",
        compact ? "px-4 py-6" : "px-6 py-16",
        dragging ? "border-ring bg-signal-soft" : "border-input bg-card",
      )}
    >
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          handle(e.target.files?.[0])
          e.target.value = ""
        }}
      />
      {upload.isPending ? (
        <>
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
          <p className="mt-3 text-sm font-medium">Reading your resume…</p>
          <p className="mt-1 text-xs text-muted-foreground">
            The AI model is building your profile. This usually takes 10–30 seconds.
          </p>
        </>
      ) : (
        <>
          <span className="grid size-10 place-items-center rounded-md border border-border bg-muted">
            <FileUp className="size-4.5 text-muted-foreground" />
          </span>
          <p className={cn("font-medium", compact ? "mt-3 text-sm" : "mt-4 text-[15px]")}>
            Drop your resume here, or{" "}
            <button
              type="button"
              onClick={() => input.current?.click()}
              className="underline underline-offset-4 hover:text-ring"
            >
              choose a file
            </button>
          </p>
          <p className="mt-1 font-mono text-[11px] tracking-[0.04em] text-muted-foreground uppercase">
            PDF or DOCX · up to 4 MB
          </p>
        </>
      )}
    </div>
  )
}
