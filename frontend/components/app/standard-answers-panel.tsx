"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"

import { StandardAnswerPicker } from "@/components/app/standard-answer-picker"
import { ErrorState, Panel } from "@/components/app/ui-bits"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { useResume, useSaveStandardAnswers, useStandardAnswers } from "@/lib/queries"
import {
  STANDARD_LABELS,
  STANDARD_QUESTIONS,
  suggestedOption,
  type StandardAnswers,
  type StandardKey,
} from "@/lib/standard-answers"

const KEYS = Object.keys(STANDARD_QUESTIONS) as StandardKey[]

function Form({ initial, location }: { initial: StandardAnswers; location: string | null }) {
  const save = useSaveStandardAnswers()
  const [values, setValues] = useState<StandardAnswers>(() => ({
    ...initial,
    location_timezone: initial.location_timezone ?? suggestedOption("location_timezone", location) ?? "",
  }))
  const dirty = KEYS.some((k) => (values[k] ?? "").trim() !== (initial[k] ?? ""))

  const submit = () => {
    // "" removes a saved answer.
    const changes = Object.fromEntries(KEYS.map((k) => [k, (values[k] ?? "").trim()])) as StandardAnswers
    save.mutate(changes, {
      onSuccess: () => toast.success("Saved. New drafts and the browser extension will use these answers."),
      onError: (e) => toast.error(e.message),
    })
  }

  return (
    <div className="space-y-6">
      {KEYS.map((key) => (
        <div key={key} className="space-y-2">
          <Label className="text-[13px] font-medium">{STANDARD_LABELS[key]}</Label>
          <p className="text-xs text-muted-foreground">&ldquo;{STANDARD_QUESTIONS[key]}&rdquo;</p>
          <StandardAnswerPicker
            answerKey={key}
            label={STANDARD_LABELS[key]}
            value={values[key] ?? ""}
            location={location}
            onChange={(value) => setValues((v) => ({ ...v, [key]: value }))}
          />
        </div>
      ))}
      <div className="flex items-center gap-3 border-t border-border pt-4">
        <Button onClick={submit} disabled={save.isPending || !dirty}>
          {save.isPending && <Loader2 className="animate-spin" />}
          {dirty ? "Save answers" : "Saved"}
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setValues({ ...initial })}>
            Undo changes
          </Button>
        )}
      </div>
    </div>
  )
}

/** Saved answers to questions most employers ask. */
export function StandardAnswersPanel() {
  const answers = useStandardAnswers()
  const resume = useResume()

  return (
    <Panel
      title="Standard answers"
      description="Answer these once. Drafts use them instead of asking you for every job, and the browser extension uses them on application forms."
    >
      {answers.isLoading || resume.isLoading ? (
        <Skeleton className="h-64" />
      ) : answers.isError ? (
        <ErrorState error={answers.error} retry={() => answers.refetch()} />
      ) : (
        <Form initial={answers.data ?? {}} location={resume.data?.parsed_data?.location ?? null} />
      )}
    </Panel>
  )
}
