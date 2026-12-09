import type { Metadata } from "next";
import Link from "next/link";

import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import { brand } from "@/lib/brand";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: `What ${brand.name} stores about you, who it is shared with, and how to delete it.`,
};

const UPDATED = "December 9, 2026";

function Section({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-border pt-8">
      <h2 className="text-xl font-medium tracking-[-0.01em]">{title}</h2>
      <div className="mt-4 space-y-3 text-[15px] leading-relaxed text-foreground/80 [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1.5">
        {children}
      </div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <div className="mx-auto max-w-3xl space-y-10 px-5 py-16 md:px-8 md:py-24">
          <header>
            <p className="eyebrow">Your data</p>
            <h1 className="display mt-4 text-4xl md:text-5xl">
              Privacy policy
            </h1>
            <p className="mt-4 text-[15px] text-muted-foreground">
              Last updated {UPDATED}
            </p>
            <p className="mt-6 text-[17px] leading-relaxed text-foreground/80">
              {brand.name} finds remote jobs for you and helps you apply. This
              page explains what it stores, why, who else sees it, and how you
              delete it. Nothing is sent to an employer until you approve or
              submit it yourself.
            </p>
          </header>

          <Section title="What we store">
            <ul>
              <li>
                <strong>Your account:</strong> your email address and a hashed
                password (never the password itself).
              </li>
              <li>
                <strong>Your resumes:</strong> the files you upload and the
                profile read from them (name, contact details, skills,
                experience, education, links).
              </li>
              <li>
                <strong>Your job search:</strong> preferences, matched jobs,
                dismissed jobs, and applications with the cover notes and
                answers drafted for them.
              </li>
              <li>
                <strong>Saved answers:</strong> standard answers you choose
                (time zone, salary, notice period, how you heard about the job)
                and the learned answers described below.
              </li>
              <li>
                <strong>Mail settings</strong>, if you set them up to apply by
                email: your mail server details, with the password stored
                encrypted.
              </li>
              <li>
                <strong>An activity log</strong> of what was done on your
                account (searches, approvals, submissions), which you can see
                under Activity.
              </li>
            </ul>
          </Section>

          <Section
            id="learned-answers"
            title="Learned answers from application forms"
          >
            <p>
              When the {brand.name} browser extension fills an application form
              in the tab {brand.name} opened, some questions may be left for
              you. When you press the form&apos;s Submit button (or
              &quot;I&apos;ve submitted it&quot; in the extension), the
              extension sends the answers you typed or changed, and {brand.name}{" "}
              saves them to fill the same or a similar question on your later
              applications.
            </p>
            <ul>
              <li>
                Only the tab {brand.name} opened for an application is read, and
                only when you submit.
              </li>
              <li>
                Not saved: details that come from your resume, files, consent or
                &quot;I agree&quot; boxes, answers {brand.name} filled that you
                left unchanged.
              </li>
              <li>
                <strong>Never saved:</strong> ID numbers (social security,
                national ID, passport) and questions about criminal records,
                background checks or drug tests.
              </li>
              <li>
                You can see, edit and delete each learned answer, or switch
                learning off, in Preferences.
              </li>
            </ul>
            <p>
              <strong>Personal questions</strong> (gender, pronouns, ethnicity,
              nationality, citizenship, veteran and disability status, and
              similar self-identification questions) are saved only if you
              switch on &quot;Also save my answers to personal questions&quot;
              in Preferences. It is off unless you turn it on. When it is on:
            </p>
            <ul>
              <li>these answers are stored encrypted;</li>
              <li>
                they are used only to fill the same question on your own later
                applications, which you review before submitting;
              </li>
              <li>
                they are never sent to the AI model, and the AI never guesses an
                answer to a personal question;
              </li>
              <li>turning the setting off deletes all of them at once.</li>
            </ul>
          </Section>

          <Section title="Who else sees your data">
            <ul>
              <li>
                <strong>The AI model provider</strong> (DeepInfra, running an
                open model): your resume profile, the job description and the
                questions on a form are sent to draft cover notes, rank jobs and
                answer questions. Personal-question answers and your mail
                password are never sent.
              </li>
              <li>
                <strong>Employers</strong>: only what you approve or submit, on
                their own application form or in an email you choose to send.
              </li>
              <li>
                <strong>Your mail server</strong>, if you apply by email: the
                email you send goes through the server you set up.
              </li>
              <li>
                <strong>Job boards</strong> are searched with your search terms
                only; no personal details are sent to them.
              </li>
            </ul>
            <p>
              We don&apos;t sell your data, show ads, or use advertising or
              analytics trackers.
            </p>
          </Section>

          <Section title="Cookies and the extension">
            <p>
              {brand.name} uses two sign-in cookies (they keep you signed in and
              are not readable by scripts). The browser extension stores a
              connection token in your browser; disconnecting it in Settings
              revokes the token.
            </p>
          </Section>

          <Section title="Deleting your data">
            <p>
              In{" "}
              <Link href="/settings" className="underline underline-offset-2">
                Settings
              </Link>{" "}
              you can delete a resume, all of your data, or your whole account.
              Learned answers can also be deleted one by one or all at once in{" "}
              <Link
                href="/preferences"
                className="underline underline-offset-2"
              >
                Preferences
              </Link>
              . Deleted data is removed from our database right away; it
              can&apos;t be recovered.
            </p>
            <p>
              Applications you already sent to employers are held by those
              employers under their own privacy policies.
            </p>
          </Section>

          <Section title="Changes">
            <p>
              {brand.name} is in {brand.stage.toLowerCase()}. If this policy
              changes, the date at the top changes too, and anything that
              affects saved personal answers will be shown in the app before it
              applies.
            </p>
          </Section>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
