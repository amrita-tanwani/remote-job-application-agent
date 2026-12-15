# Product Requirements

**Product:** Relay, an AI remote job application agent
**Stage:** Alpha
**Tagline:** Remote jobs, applied with you in the loop.

Requirement IDs in brackets (e.g. `DISC-1`) are the ones used in the original
PRD and referenced in the code.

## 1. Problem

Applying to remote jobs is slow and repetitive. Candidates search several
boards, filter out roles they can't legally take from their country, rewrite
the same cover note, and fill the same screening questions on every
employer's form. Fully automatic "auto-apply" tools save time but send
low-quality, unreviewed applications in the candidate's name.

## 2. Goal

Do the searching, ranking and drafting for the candidate, and make
submitting fast, while **nothing is sent without the candidate's explicit
approval**.

### Success measures (proposed; not instrumented yet)
- Time from opening an approved application to submitting it.
- Share of form fields filled automatically, and the share the user changes.
- Share of drafts approved without edits.
- Matches the user dismisses vs. shortlists (ranking quality).

## 3. Users

| Persona | Needs |
|---|---|
| Remote job seeker (primary) | Find roles open to their country, apply to more of them with better applications, keep control of what is sent |
| Career switcher / junior | Honest drafts that don't invent experience; clear gaps per job |

## 4. Principles

1. **Human in the loop.** Agents draft; the user approves, edits or rejects every application. Approvals expire after 24 hours.
2. **Grounded drafts.** Answers come only from the user's resume, saved answers and their own previous answers. Unknowns are left empty and flagged, never guessed.
3. **Never submit on the user's behalf.** The extension fills the form; the user presses Submit. Email applications are sent only when the user presses Send.
4. **Personal data stays the user's.** Personal and legal questions are never answered by the AI. The user can see, export and delete their data.
5. **Respect sources.** Public job APIs with a descriptive User-Agent and caching. RemoteOK is disabled because applicants hit a paid wall.

## 5. Scope and features

### 5.1 Account and access
- Register and sign in with email and password; stay signed in for 7 days (rotating refresh tokens). [AUTH-4: rate limits and lockout after 5 failed sign-ins in 15 minutes]
- Settings: sign out, delete all data, delete the account, export the audit log.

### 5.2 Resume [RES-2..4]
- Upload a PDF or DOCX (up to 4 MB). The AI parses it into a profile: name, contact details, links, location and country, skills, titles, seniority, years of experience, education, history.
- The user can correct the profile. The newest active resume is used everywhere.
- Previous uploads are listed and can be deleted.

### 5.3 Preferences
- Target titles, seniority, excluded companies, working-hours window, salary floor.
- **Daily cap:** the maximum number of applications approved per day.
- **Standard answers:** time zone/location, salary expectations, notice period, how you heard about the job. Each picked from predefined options or typed in ("Other").
- **Learned answers:** answers captured from forms the user submitted, with edit, delete, delete all, and an on/off switch.
- **Personal answers (opt-in, off by default):** also save answers to gender, pronouns, ethnicity, nationality, citizenship, veteran and disability questions. Stored encrypted, never sent to the AI; turning it off deletes them.

### 5.4 Job search [DISC-1..3]
- "Start a search" runs the agents in the background; progress is shown live.
- Sources: Himalayas, Remotive, Arbeitnow, Jobicy, plus optional company boards on Greenhouse and Lever.
- Jobs are normalised, deduplicated across sources, and filtered by title fit, seniority, excluded companies and **remote eligibility for the candidate's country** (worldwide, eligible, unknown, restricted, non-remote).

### 5.5 Matching [MATCH-1..3]
- Every candidate job gets a 0–100 score: embedding similarity (45%), skill overlap (35%) and title fit (20%), adjusted for seniority.
- The top 10 get an AI assessment: plain-language reason, matched skills and gaps.
- The top 20 are kept per search. Jobs the user dismissed or applied to never come back.
- Users can shortlist, dismiss (with undo) and open each match.

### 5.6 Drafting and approval [PREP-1..2, HITL-1..3]
- "Prepare application" drafts a cover note and answers to the screening questions, from the profile, standard answers and learned answers only.
- Questions it can't answer are listed as "needs you" and must be filled before approving.
- The approval page lets the user edit everything, pick standard answers, and remember answers for next time.
- Approve, or reject (the match is dismissed). Pending drafts expire after 24 hours.
- Approving past the daily cap is refused with a clear message; answers are kept.

### 5.7 Applying [APPLY-1..4, REC-1..3]
- **Assisted apply with the browser extension (Chrome).**
  - The user pairs the extension once with a one-time code from Settings.
  - "Apply with extension" opens the employer's page in a tab bound to that one application. A panel on the page offers **Fill application**.
  - Relay fills identity fields from the resume, uploads the active resume file, and answers the questions with the approved answers, learned answers or the AI.
  - Every filled field is outlined: indigo = sure, amber = check, red dashed = needs you (with the reason).
  - Personal, legal and consent questions are left to the user unless personal answers are enabled and saved.
  - The user reviews and presses the site's Submit. Relay captures the answers the user typed and remembers them, and the user confirms with "I've submitted it".
- **Apply by email.**
  - When a posting asks for applications by email, Relay finds the address in the description or on the page.
  - It drafts the email, shows any instructions in the posting, and flags lines aimed at AI tools.
  - It sends from the user's own mailbox (Connect Gmail with Google sign-in, or SMTP: Gmail, Outlook or Zoho presets, or a custom server) only when the user presses Send.
- **Manual:** "Mark as submitted" for applications sent another way.
- Never apply to the same job twice [APPLY-4].

### 5.8 Transparency
- **Job searches:** a timeline of each run (resume → discovery → matching, or preparation → approval gate).
- **Audit log:** every agent step, tool call and decision, filterable and exportable.
- **Privacy policy** page describing storage, sharing and deletion.

## 6. Out of scope (current release)
- Submitting forms automatically without the user pressing Submit.
- Browsers other than Chrome (and Chromium-based browsers with MV3).
- Paid job boards and scraping sites that forbid it.
- Teams and recruiter accounts.
- Mobile apps.

## 7. Constraints
- **Hosting:** Vercel (frontend) and Railway (backend). See [DEPLOY.md](../DEPLOY.md).
- **Vercel Hobby** is personal / non-commercial; charging users requires Vercel Pro.
- **LLM:** DeepInfra (OpenAI-compatible API), pay per use.

## 8. Risks

| Risk | Mitigation |
|---|---|
| AI invents facts in answers | Facts limited to profile and the user's own answers; unknowns flagged; user approves everything |
| Prompt injection in job descriptions | Job text treated as untrusted data; AI-aimed lines flagged; no instructions followed automatically |
| Forms vary by site (Greenhouse, Lever, Ashby, Workday…) | Generic field scanner, custom-dropdown support, learned answers improve over time |
| Sensitive personal data | Opt-in, encryption at rest, never sent to the AI, one-click delete |
| Source APIs change or block | Per-source modules; failures don't stop other sources; caching |

## 9. Release status
Feature complete for alpha. Tested with backend unit/API tests, extension
jsdom tests and a real-Chrome end-to-end test. Not yet load-tested.
