import Link from "next/link"
import { ArrowRight, ArrowUpRight } from "lucide-react"

import { DotField } from "@/components/marketing/dot-field"
import { SiteFooter } from "@/components/marketing/site-footer"
import { SiteHeader } from "@/components/marketing/site-header"
import { buttonVariants } from "@/components/ui/button"
import { brand } from "@/lib/brand"
import { cn } from "@/lib/utils"

const sources = ["Himalayas", "Remotive", "RemoteOK", "Arbeitnow", "Jobicy", "Greenhouse", "Lever"]

const steps = [
  {
    n: "01",
    title: "Upload your resume",
    body: "A PDF or DOCX becomes a structured profile: skills, titles, seniority, location. You can correct anything before a search starts.",
  },
  {
    n: "02",
    title: "Agents search remote boards",
    body: "Seven public sources are searched in parallel, deduplicated, and filtered by title, seniority, excluded companies and whether you can work from your country.",
  },
  {
    n: "03",
    title: "Ranked with reasons",
    body: "Every match gets a 0–100 score, the skills that line up, the gaps, and a short explanation. Dismissed jobs never come back.",
  },
  {
    n: "04",
    title: "You approve, edit or reject",
    body: "A cover note and screening answers are drafted from your resume only. Questions it can't answer are left for you. Nothing is sent without your approval.",
  },
]

const pipeline = [
  { name: "Resume", note: "profile" },
  { name: "Discovery", note: "7 sources" },
  { name: "Matching", note: "score + gaps" },
  { name: "Preparation", note: "draft" },
  { name: "Approval gate", note: "waits for you", gate: true },
  { name: "Application", note: "ready to send" },
]

const safeguards = [
  {
    title: "Approval before anything is sent",
    body: "The workflow pauses at a hard gate in code. An application can only be created from an approval you marked approved.",
  },
  {
    title: "Facts from your resume only",
    body: "Drafts use what your resume states. Salary, notice period and similar questions are left blank for you to answer.",
  },
  {
    title: "Remote eligibility checked",
    body: "Roles limited to regions you can't work from are filtered out, and unclear ones are flagged for you to verify.",
  },
  {
    title: "Daily cap",
    body: "You set how many applications can be approved per day. One application per job, never duplicates.",
  },
  {
    title: "Every step on the record",
    body: "Each agent step, tool call and decision is written to an append-only audit log you can export as CSV.",
  },
  {
    title: "Your data, deletable",
    body: "Delete a resume, all of your data, or the whole account, from settings, whenever you want.",
  },
]

const stats = [
  { value: "7", label: "Remote job sources searched per run" },
  { value: "0", label: "Applications sent without your approval" },
  { value: "24h", label: "Approval window before a draft expires" },
  { value: "100%", label: "Of agent steps written to the audit log" },
]

export default function LandingPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden bg-ink text-white">
          <div className="ink-grid pointer-events-none absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent_70%)] opacity-60" />
          <div className="pointer-events-none absolute top-0 right-0 bottom-[93px] hidden w-[56%] lg:block">
            <DotField variant="wave" />
            <div className="absolute inset-y-0 left-0 w-48 bg-gradient-to-r from-ink via-ink/60 to-transparent" />
          </div>
          <div className="relative mx-auto max-w-[1240px] px-5 pt-20 pb-8 md:px-8 md:pt-28 lg:pt-36 lg:pb-44">
            <p className="font-mono text-[11px] tracking-[0.1em] text-signal uppercase">
              {brand.stage} · Human in the loop
            </p>
            <h1 className="display mt-6 max-w-4xl text-[44px] leading-[1.02] sm:text-6xl md:text-[76px] lg:max-w-[720px]">
              Remote jobs, found and drafted.{" "}
              <span className="text-white/45">Sent only when you say so.</span>
            </h1>
            <p className="mt-7 max-w-xl text-[17px] leading-relaxed text-white/65">
              {brand.description}
            </p>
            <div className="mt-10 flex flex-wrap gap-3">
              <Link href="/register" className={buttonVariants({ variant: "light", size: "lg" })}>
                Start applying <ArrowRight />
              </Link>
              <Link href="#how-it-works" className={buttonVariants({ variant: "outline-light", size: "lg" })}>
                See how it works
              </Link>
            </div>
          </div>
          <div className="relative h-[260px] sm:h-[340px] lg:hidden">
            <DotField variant="wave" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-ink to-transparent" />
          </div>

          {/* Sources strip */}
          <div id="sources" className="relative scroll-mt-16 border-t border-ink-line">
            <div className="mx-auto flex max-w-[1240px] flex-col gap-6 px-5 py-8 md:flex-row md:items-center md:gap-12 md:px-8">
              <p className="shrink-0 font-mono text-[11px] tracking-[0.08em] text-white/45 uppercase">
                Searches public boards
              </p>
              <ul className="flex flex-wrap items-center gap-x-10 gap-y-3">
                {sources.map((s) => (
                  <li key={s} className="text-[17px] font-medium tracking-[-0.02em] text-white/55">
                    {s}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="scroll-mt-16 bg-mist">
          <div className="mx-auto max-w-[1240px] px-5 py-24 md:px-8 md:py-32">
            <div className="grid gap-6 md:grid-cols-[1fr_1fr] md:items-end">
              <div>
                <p className="eyebrow">How it works</p>
                <h2 className="display mt-4 text-4xl leading-[1.05] md:text-[56px]">
                  From resume to a reviewed application.
                </h2>
              </div>
              <p className="max-w-md text-[15px] leading-relaxed text-muted-foreground md:justify-self-end">
                A fixed sequence of agents does the searching, ranking and drafting. The order is
                set in code, and the last step is always you.
              </p>
            </div>

            <div className="mt-14 grid overflow-hidden rounded-lg border border-border bg-border gap-px sm:grid-cols-2 lg:grid-cols-4">
              {steps.map((step) => (
                <div key={step.n} className="flex flex-col bg-card p-6 md:p-7">
                  <span className="font-mono text-xs text-muted-foreground">{step.n}</span>
                  <h3 className="mt-10 text-lg font-medium tracking-[-0.02em]">{step.title}</h3>
                  <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
                </div>
              ))}
            </div>

            {/* Pipeline diagram */}
            <div className="relative mt-6 overflow-hidden rounded-lg bg-ink p-6 text-white md:p-10">
              <div className="ink-grid pointer-events-none absolute inset-0 opacity-70" />
              <div className="relative flex items-center justify-between">
                <p className="font-mono text-[11px] tracking-[0.08em] text-white/50 uppercase">
                  Workflow
                </p>
                <p className="font-mono text-[11px] tracking-[0.08em] text-white/50 uppercase">
                  Supervisor · deterministic routing
                </p>
              </div>
              <ol className="relative mt-10 grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:gap-0">
                {pipeline.map((node, i) => (
                  <li key={node.name} className="relative flex items-center lg:pr-6">
                    <div
                      className={cn(
                        "w-full rounded-md border px-4 py-3.5",
                        node.gate
                          ? "border-signal/70 bg-signal/10 shadow-[0_0_0_4px_rgba(143,176,255,0.08)]"
                          : "border-white/12 bg-white/[0.03]",
                      )}
                    >
                      <p className="text-[14px] font-medium tracking-[-0.01em]">{node.name}</p>
                      <p
                        className={cn(
                          "mt-1 font-mono text-[11px] uppercase tracking-[0.04em]",
                          node.gate ? "text-signal" : "text-white/45",
                        )}
                      >
                        {node.note}
                      </p>
                    </div>
                    {i < pipeline.length - 1 && (
                      <span
                        aria-hidden
                        className="absolute top-1/2 right-0 hidden h-px w-6 bg-white/20 lg:block"
                      />
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* Safeguards */}
        <section id="safeguards" className="scroll-mt-16 border-t border-border bg-card">
          <div className="mx-auto max-w-[1240px] px-5 py-24 md:px-8 md:py-32">
            <p className="eyebrow">Safeguards</p>
            <h2 className="display mt-4 max-w-3xl text-4xl leading-[1.05] md:text-[56px]">
              Automation that knows where to stop.
            </h2>
            <div className="mt-14 grid border-t border-l border-border sm:grid-cols-2 lg:grid-cols-3">
              {safeguards.map((item, i) => (
                <div key={item.title} className="border-r border-b border-border p-6 md:p-8">
                  <span className="font-mono text-xs text-muted-foreground">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <h3 className="mt-6 text-[17px] font-medium tracking-[-0.02em]">{item.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Stats */}
        <section className="border-t border-border bg-mist">
          <div className="mx-auto grid max-w-[1240px] gap-y-12 px-5 py-20 sm:grid-cols-2 md:px-8 lg:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="lg:border-l lg:border-border lg:pl-8 lg:first:border-l-0 lg:first:pl-0">
                <p className="display text-6xl md:text-7xl">{s.value}</p>
                <p className="mt-3 max-w-[16rem] text-sm text-muted-foreground">{s.label}</p>
              </div>
            ))}
          </div>
        </section>

        {/* CTA */}
        <section className="relative overflow-hidden bg-ink text-white">
          <div className="mx-auto grid max-w-[1240px] items-center gap-6 px-5 py-20 md:grid-cols-2 md:px-8 md:py-28">
            <div>
              <h2 className="display text-4xl leading-[1.05] md:text-[56px]">
                Your next remote role, with you in the loop.
              </h2>
              <p className="mt-5 max-w-md text-[15px] leading-relaxed text-white/60">
                Free during the {brand.stage.toLowerCase()}. Bring a resume; the first search takes
                about two minutes.
              </p>
              <div className="mt-9 flex flex-wrap gap-3">
                <Link href="/register" className={buttonVariants({ variant: "light", size: "lg" })}>
                  Create an account <ArrowUpRight />
                </Link>
                <Link href="/login" className={buttonVariants({ variant: "outline-light", size: "lg" })}>
                  Sign in
                </Link>
              </div>
            </div>
            <div className="relative mx-auto aspect-square w-full max-w-[460px]">
              <DotField variant="sphere" />
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  )
}
