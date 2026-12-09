"use client"

import { useRouter } from "next/navigation"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"

import { Field } from "@/components/app/field"
import { SenioritySelect } from "@/components/app/seniority-select"
import { LearnedAnswersPanel } from "@/components/app/learned-answers-panel"
import { StandardAnswersPanel } from "@/components/app/standard-answers-panel"
import { TagInput } from "@/components/app/tag-input"
import { ErrorState, PageHeader, Panel } from "@/components/app/ui-bits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { usePreferences, useResume, useRuns, useSavePreferences } from "@/lib/queries"
import type { Preferences } from "@/lib/types"

const offset = z
  .string()
  .trim()
  .regex(/^$|^UTC[+-]\d{2}:\d{2}$/, "Use the form UTC+05:00.")

const schema = z.object({
  titles: z.array(z.string()).min(1, "Add at least one job title.").max(20, "Up to 20 titles."),
  seniority: z.string().nullable(),
  excluded_companies: z.array(z.string()),
  daily_cap: z.coerce.number<string>().int("Whole numbers only.").min(1, "At least 1.").max(50, "At most 50."),
  salary_floor: z
    .string()
    .trim()
    .regex(/^$|^\d+(\.\d+)?$/, "Numbers only."),
  tz_min: offset,
  tz_max: offset,
})

type FormInput = z.input<typeof schema>
type FormOutput = z.output<typeof schema>

function toForm(p: Preferences | null | undefined, profileTitles: string[], seniority: string | null): FormInput {
  return {
    titles: p?.titles ?? profileTitles.slice(0, 5),
    seniority: p?.seniority ?? seniority,
    excluded_companies: p?.excluded_companies ?? [],
    daily_cap: String(p?.daily_cap ?? 5),
    salary_floor: p?.salary_floor != null ? String(p.salary_floor) : "",
    tz_min: p?.tz_min ?? "",
    tz_max: p?.tz_max ?? "",
  }
}

function PreferencesForm({ initial, firstTime }: { initial: FormInput; firstTime: boolean }) {
  const save = useSavePreferences()
  const router = useRouter()
  const runs = useRuns()
  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: initial,
  })
  const { register, control, formState } = form
  const errors = formState.errors

  const onSubmit = form.handleSubmit((v) => {
    const prefs: Preferences = {
      titles: v.titles,
      seniority: v.seniority,
      excluded_companies: v.excluded_companies,
      daily_cap: v.daily_cap,
      salary_floor: v.salary_floor ? Number(v.salary_floor) : null,
      tz_min: v.tz_min || null,
      tz_max: v.tz_max || null,
    }
    save.mutate(prefs, {
      onSuccess: () => {
        form.reset(form.getValues())
        const noRuns = (runs.data?.runs.length ?? 0) === 0
        toast.success("Preferences saved.", {
          action: noRuns ? { label: "Start a search", onClick: () => router.push("/runs") } : undefined,
        })
      },
      onError: (e) => toast.error(e.message),
    })
  })

  return (
    <form onSubmit={onSubmit} className="grid items-start gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-6">
        <Panel title="What you're looking for" description="Jobs must match one of these titles.">
          <div className="space-y-5">
            <Field
              label="Target titles"
              error={errors.titles?.message}
              hint="Press Enter after each. Close variants are matched too."
            >
              <Controller
                control={control}
                name="titles"
                render={({ field }) => (
                  <TagInput
                    value={field.value}
                    onChange={field.onChange}
                    max={20}
                    invalid={!!errors.titles}
                    placeholder="e.g. Backend Developer"
                  />
                )}
              />
            </Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Seniority" htmlFor="seniority" hint="Roles far above this level are skipped.">
                <Controller
                  control={control}
                  name="seniority"
                  render={({ field }) => (
                    <SenioritySelect id="seniority" value={field.value} onChange={field.onChange} />
                  )}
                />
              </Field>
              <Field
                label="Minimum salary"
                htmlFor="salary"
                error={errors.salary_floor?.message}
                hint="Yearly, any currency. Stored for later; not used to filter yet."
              >
                <Input id="salary" inputMode="numeric" placeholder="Optional" {...register("salary_floor")} />
              </Field>
            </div>
          </div>
        </Panel>

        <Panel title="Exclusions" description="Companies you never want to see.">
          <Controller
            control={control}
            name="excluded_companies"
            render={({ field }) => (
              <TagInput value={field.value} onChange={field.onChange} max={200} placeholder="Company name" />
            )}
          />
        </Panel>

        <Panel title="Working hours" description="Saved with your profile. Not used to filter jobs yet.">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Earliest time zone" htmlFor="tzmin" error={errors.tz_min?.message}>
              <Input id="tzmin" placeholder="UTC-05:00" {...register("tz_min")} />
            </Field>
            <Field label="Latest time zone" htmlFor="tzmax" error={errors.tz_max?.message}>
              <Input id="tzmax" placeholder="UTC+05:00" {...register("tz_max")} />
            </Field>
          </div>
        </Panel>
      </div>

      <div className="space-y-6 lg:sticky lg:top-8">
        <Panel title="Daily cap" description="Most applications you can approve per day.">
          <Field label="Applications per day" htmlFor="cap" error={errors.daily_cap?.message}>
            <Input id="cap" type="number" min={1} max={50} {...register("daily_cap")} />
          </Field>
        </Panel>
        <Button type="submit" size="lg" className="w-full" disabled={save.isPending || (!firstTime && !formState.isDirty)}>
          {save.isPending && <Loader2 className="animate-spin" />}
          {firstTime ? "Save preferences" : formState.isDirty ? "Save changes" : "Saved"}
        </Button>
      </div>
    </form>
  )
}

export default function PreferencesView() {
  const prefs = usePreferences()
  const resume = useResume()
  const loading = prefs.isLoading || resume.isLoading

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Profile"
        title="Preferences"
        description="These filters decide which jobs the discovery agent keeps. Changes apply to your next search."
      />
      {loading ? (
        <Skeleton className="h-[420px]" />
      ) : prefs.isError ? (
        <ErrorState error={prefs.error} retry={() => prefs.refetch()} />
      ) : (
        <PreferencesForm
          firstTime={!prefs.data}
          initial={toForm(
            prefs.data,
            resume.data?.parsed_data?.titles ?? [],
            resume.data?.parsed_data?.seniority ?? null,
          )}
        />
      )}
      <StandardAnswersPanel />
      <LearnedAnswersPanel />
    </div>
  )
}
