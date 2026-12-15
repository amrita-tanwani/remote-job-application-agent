"use client"

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Controller, useForm } from "react-hook-form"
import { FileText, Loader2, MoreHorizontal, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { Field } from "@/components/app/field"
import { ResumeDropzone } from "@/components/app/resume-dropzone"
import { SenioritySelect } from "@/components/app/seniority-select"
import { TagInput } from "@/components/app/tag-input"
import { ErrorState, PageHeader, Panel, Tag } from "@/components/app/ui-bits"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { formatDate } from "@/lib/format"
import {
  useActivateResume,
  useDeleteResume,
  usePreferences,
  useResume,
  useResumes,
  useSaveProfile,
} from "@/lib/queries"
import type { Profile, Resume } from "@/lib/types"

type FormValues = Omit<Profile, "education" | "projects" | "experience" | "years_experience"> & {
  years_experience: string
  education: string
  projects: string
  experience: string
}

const lines = (v: string) =>
  v
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)

function toForm(p: Profile | undefined): FormValues {
  return {
    name: p?.name ?? "",
    email: p?.email ?? "",
    phone: p?.phone ?? "",
    location: p?.location ?? "",
    country: p?.country ?? "",
    summary: p?.summary ?? "",
    titles: p?.titles ?? [],
    seniority: p?.seniority ?? null,
    years_experience: p?.years_experience != null ? String(p.years_experience) : "",
    skills: p?.skills ?? [],
    links: p?.links ?? [],
    education: (p?.education ?? []).join("\n"),
    projects: (p?.projects ?? []).join("\n"),
    experience: (p?.experience ?? []).join("\n"),
  }
}

function fromForm(v: FormValues): Profile {
  const text = (s: string | null) => (s && s.trim() ? s.trim() : null)
  const years = Number.parseFloat(v.years_experience)
  return {
    name: text(v.name),
    email: text(v.email),
    phone: text(v.phone),
    location: text(v.location),
    country: text(v.country),
    summary: text(v.summary),
    titles: v.titles,
    seniority: v.seniority,
    years_experience: Number.isFinite(years) && years >= 0 ? years : null,
    skills: v.skills,
    links: v.links,
    education: lines(v.education),
    projects: lines(v.projects),
    experience: lines(v.experience),
  }
}

function ProfileForm({ resume }: { resume: Resume }) {
  const save = useSaveProfile()
  const prefs = usePreferences()
  const form = useForm<FormValues>({ defaultValues: toForm(resume.parsed_data) })
  const { register, control, formState } = form

  const onSubmit = form.handleSubmit((values) =>
    save.mutate(fromForm(values), {
      onSuccess: (data) => {
        form.reset(toForm(data.parsed_data))
        toast.success("Profile saved.", {
          description: prefs.data ? undefined : "Next: set your job preferences.",
        })
      },
      onError: (e) => toast.error(e.message),
    }),
  )

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <Panel title="Basics" description="Used to check remote eligibility and in drafts.">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Full name" htmlFor="name">
            <Input id="name" {...register("name")} />
          </Field>
          <Field label="Email" htmlFor="pemail">
            <Input id="pemail" type="email" {...register("email")} />
          </Field>
          <Field label="Phone" htmlFor="phone">
            <Input id="phone" {...register("phone")} />
          </Field>
          <Field label="City / region" htmlFor="location">
            <Input id="location" {...register("location")} />
          </Field>
          <Field
            label="Country of residence"
            htmlFor="country"
            hint="Jobs limited to other regions are filtered out."
          >
            <Input id="country" {...register("country")} />
          </Field>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <Field label="Seniority" htmlFor="seniority">
              <Controller
                control={control}
                name="seniority"
                render={({ field }) => (
                  <SenioritySelect id="seniority" value={field.value} onChange={field.onChange} />
                )}
              />
            </Field>
            <Field label="Years" htmlFor="years">
              <Input id="years" inputMode="decimal" {...register("years_experience")} />
            </Field>
          </div>
          <Field label="Summary" htmlFor="summary" className="sm:col-span-2">
            <Textarea id="summary" rows={3} className="min-h-20" {...register("summary")} />
          </Field>
        </div>
      </Panel>

      <Panel title="Skills & titles" description="Matching compares these with each job.">
        <div className="space-y-5">
          <Field label="Job titles" hint="Titles you've held or target. Press Enter to add.">
            <Controller
              control={control}
              name="titles"
              render={({ field }) => <TagInput value={field.value} onChange={field.onChange} placeholder="e.g. Backend Engineer" />}
            />
          </Field>
          <Field label="Skills">
            <Controller
              control={control}
              name="skills"
              render={({ field }) => <TagInput value={field.value} onChange={field.onChange} max={150} placeholder="e.g. Python" />}
            />
          </Field>
          <Field label="Links" hint="GitHub, LinkedIn, portfolio.">
            <Controller
              control={control}
              name="links"
              render={({ field }) => <TagInput value={field.value} onChange={field.onChange} placeholder="https://" />}
            />
          </Field>
        </div>
      </Panel>

      <Panel title="History" description="One entry per line. Drafts only use facts stated here.">
        <div className="space-y-5">
          <Field label="Experience" htmlFor="experience" hint="Title at Company (dates): highlights">
            <Textarea id="experience" rows={5} className="min-h-28 font-mono text-[13px]" {...register("experience")} />
          </Field>
          <Field label="Projects" htmlFor="projects">
            <Textarea id="projects" rows={4} className="min-h-24 font-mono text-[13px]" {...register("projects")} />
          </Field>
          <Field label="Education" htmlFor="education">
            <Textarea id="education" rows={3} className="min-h-20 font-mono text-[13px]" {...register("education")} />
          </Field>
        </div>
      </Panel>

      <div className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-lg border border-border bg-card/95 px-4 py-3 shadow-[0_8px_30px_-12px_rgba(11,18,32,0.25)] backdrop-blur">
        <p className="text-[13px] text-muted-foreground">
          {formState.isDirty ? "You have unsaved changes." : "All changes saved."}
        </p>
        <div className="flex gap-2">
          {formState.isDirty && (
            <Button type="button" variant="ghost" onClick={() => form.reset()}>
              Discard
            </Button>
          )}
          <Button type="submit" disabled={!formState.isDirty || save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" />}
            Save profile
          </Button>
        </div>
      </div>
    </form>
  )
}

// Files are stored under random names, so label them by type and date.
function fileLabel(r: Resume) {
  const ext = r.file_name?.split(".").pop()?.toUpperCase()
  return `Resume${ext ? ` · ${ext}` : ""} #${r.resume_id}`
}

function ResumeFiles({ active }: { active: Resume }) {
  const list = useResumes()
  const activate = useActivateResume()
  const remove = useDeleteResume()

  return (
    <div className="space-y-6">
      <Panel title="Active resume" bodyClassName="p-4">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-muted">
            <FileText className="size-4 text-muted-foreground" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{fileLabel(active)}</p>
            <p className="font-mono text-[11px] text-muted-foreground uppercase">
              Uploaded {formatDate(active.created_at)}
            </p>
          </div>
        </div>
        <div className="mt-4">
          <p className="mb-2 text-[13px] text-muted-foreground">Replace with a new file:</p>
          <ResumeDropzone compact />
        </div>
      </Panel>

      {(list.data?.resumes.length ?? 0) > 1 && (
        <Panel title="Previous uploads" bodyClassName="p-0">
          <ul className="divide-y divide-border">
            {list.data!.resumes
              .filter((r) => r.resume_id !== active.resume_id)
              .map((r) => (
                <li key={r.resume_id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px]">{fileLabel(r)}</p>
                    <p className="font-mono text-[11px] text-muted-foreground uppercase">
                      {formatDate(r.created_at)}
                    </p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Resume actions" />}>
                      <MoreHorizontal />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={() =>
                          activate.mutate(r.resume_id, {
                            onSuccess: () =>
                              toast.success("Resume set as active.", {
                                description: "Start a new search to see jobs for this resume.",
                              }),
                            onError: (e) => toast.error(e.message),
                          })
                        }
                      >
                        Make active
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() =>
                          remove.mutate(r.resume_id, {
                            onSuccess: () => toast.success("Resume deleted."),
                            onError: (e) => toast.error(e.message),
                          })
                        }
                      >
                        <Trash2 /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
          </ul>
        </Panel>
      )}

      <AlertDialog>
        <AlertDialogTrigger render={<Button variant="ghost" size="sm" className="text-destructive" />}>
          <Trash2 /> Delete active resume
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this resume?</AlertDialogTitle>
            <AlertDialogDescription>
              The file and its parsed profile are removed. Matches and applications you already
              have stay. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() =>
                remove.mutate(active.resume_id, {
                  onSuccess: () => toast.success("Resume deleted."),
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

export default function ResumeView() {
  const resume = useResume()
  const welcome = useSearchParams().get("welcome") === "1"

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Profile"
        title="Resume"
        description="Your resume is parsed into the profile the agents use for matching and drafting. Correct anything that's wrong."
        actions={
          resume.data ? (
            <Link href="/preferences" className={buttonVariants({ variant: "outline" })}>
              Preferences
            </Link>
          ) : null
        }
      />

      {resume.isLoading ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
          <Skeleton className="h-[480px]" />
          <Skeleton className="h-[220px]" />
        </div>
      ) : resume.isError ? (
        <ErrorState error={resume.error} retry={() => resume.refetch()} />
      ) : !resume.data ? (
        <div className="mx-auto max-w-2xl">
          {welcome && (
            <div className="mb-6 flex items-center gap-3">
              <Tag tone="dark">Step 1 of 3</Tag>
              <p className="text-sm text-muted-foreground">Welcome. Start with your resume.</p>
            </div>
          )}
          <ResumeDropzone />
          <p className="mt-4 text-center text-[13px] text-muted-foreground">
            Your file is stored privately and you can delete it at any time.
          </p>
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[1fr_300px]">
          <ProfileForm key={resume.data.resume_id} resume={resume.data} />
          <ResumeFiles active={resume.data} />
        </div>
      )}
    </div>
  )
}
