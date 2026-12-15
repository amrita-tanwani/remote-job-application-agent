# UI/UX Brief

## 1. Product feel

Relay should feel like a calm, trustworthy assistant, not a slot machine
for applications. The interface is quiet and editorial: lots of white
space, light display type, monospace for numbers and labels, and one dark
"ink" surface for the marketing hero. Every screen answers two questions:
**what did the agent do?** and **what does it need from me?**

### Brand
| Item | Value (`frontend/lib/brand.ts`) |
|---|---|
| Name | Relay |
| Tagline | Remote jobs, applied with you in the loop. |
| Stage label | Alpha |

### Voice
- Plain and direct. Say what happened and what's next ("Approve to save it as ready to send").
- Second person, short sentences, no hype.
- Honest about the AI: show confidence (sure / check / needs you) and reasons.
- Errors say what the user can do about them.

## 2. Design system

Built with Tailwind CSS 4 and shadcn-style primitives (`components/ui`:
button, card, badge, dialog, alert-dialog, sheet, tabs, table, select,
checkbox, input, textarea, tooltip, progress, skeleton, dropdown-menu,
scroll-area, sonner toasts). Icons: lucide-react.

### Typography
| Token | Use |
|---|---|
| Geist Sans (`--font-sans`) | All UI text |
| Geist Mono (`--font-mono`) | Numbers, scores, ids, eyebrows |
| `.display` | Light weight, tight tracking (−0.035em) for page and hero titles (30–38 px on detail pages) |
| `.eyebrow` | Mono, 11 px, uppercase, 0.08em tracking, muted. Small label above a title |

### Colour (`frontend/app/globals.css`)
| Token | Value | Use |
|---|---|---|
| `--ink` | `#070b16` | Dark hero surface, top score bar |
| `--mist` / `--background` | `#f2f5f8` | App background |
| `--card` | `#ffffff` | Panels and cards |
| `--foreground` / `--primary` | `#0b1220` | Text, primary buttons |
| `--muted-foreground` | `#5b6676` | Secondary text |
| `--border` | `#dce2ea` | Hairlines |
| `--signal` / `--signal-soft` | `#8fb0ff` / `#e7eeff` | Accent, "info" status |
| `--ring` | `#3b63f3` | Focus rings |
| `--success` / `--success-soft` | `#17805a` / `#e4f4ec` | Completed, approved, submitted |
| `--warning` / `--warning-soft` | `#9a6210` / `#fbf0dc` | Pending, needs you |
| `--destructive` | `#c2362b` | Failed, delete |
| `--radius` | `0.5rem` | Corner radius base |

Light theme only (a `dark` variant exists in CSS but isn't switched on).

### Shared components (`components/app/ui-bits.tsx`)
| Component | Purpose |
|---|---|
| `PageHeader` | Eyebrow + display title + description + actions |
| `Panel` | Titled white card for a section |
| `EmptyState` | Icon, title, explanation and the next action |
| `ErrorState` | What went wrong + Retry |
| `ListSkeleton` | Loading rows |
| `Tag` / `StatusTag` | Coloured pill with a dot; status → tone below |
| `Score` | 0–100 in mono with a thin meter: ink ≥ 75, blue ≥ 55, grey below |

### Status language
| Status | Label | Tone |
|---|---|---|
| running | running | info |
| completed | completed | success |
| failed | failed | danger |
| waiting_for_approval | Awaiting approval | warning |
| new | new | info |
| shortlisted | shortlisted | dark |
| rejected | rejected | neutral |
| applied | applied | success |
| pending | pending | warning |
| approved | approved | success |
| expired | expired | neutral |
| prepared | Ready to send | info |
| submitted | submitted | success |
| needs_user | Needs you | warning |

## 3. Information architecture

```
Marketing        /            Landing: hero, sources, how it works, safeguards
                 /privacy     Privacy policy
Auth             /login, /register
App (signed in)
  Workspace      /dashboard     Overview
                 /matches       Matches        → /matches/[id]
                 /approvals     Approvals      → /approvals/[id]   (badge: pending count)
                 /applications  Applications   → /applications/[id]
  Agent          /runs          Job searches   → /runs/[id]
                 /activity      Audit log
  Profile        /resume        Resume
                 /preferences   Preferences
                 /settings      Settings (account menu)
```

Layout: a 248 px left sidebar on large screens (`lg` and up), grouped as
Workspace / Agent / Profile; below `lg`, a sticky top bar with a menu
button that opens the same navigation in a sheet.

## 4. Screens

| Screen | Purpose | Key content and actions |
|---|---|---|
| **Landing** | Explain and convert | Dark ink hero with a faint grid; job sources; "How it works"; "Safeguards"; sign up / sign in |
| **Register / Login** | Access | Email + password, inline errors, lockout message |
| **Overview** | Where things stand | "Your search at a glance" stats, Top matches, "Waiting for you" (pending approvals), Recent searches; start a search |
| **Matches** | Pick jobs worth applying to | Tabs Open / Shortlisted / Applied / Dismissed / All; score, title, company, remote scope; shortlist, dismiss with Undo toast |
| **Match detail** | Decide | Score (large), "Why it fits", "Skills that match", "Gaps", job description, details (source, salary, eligibility, posted); Prepare application |
| **Approvals** | The inbox of drafts | Tabs Pending / Approved / Rejected / Expired; expiry countdown |
| **Approval detail** | Review and approve | Editable cover note and screening answers; "needs you" questions highlighted; standard-answer picker; remember answers; Approve / Reject with confirm; daily-cap message |
| **Applications** | Send approved applications | Tabs All / Ready to send / Submitted |
| **Application detail** | Submit | Cover note and answers with copy buttons; **Apply with extension** (or install/pair prompt); **Apply by email** panel when the posting takes email; Mark as submitted |
| **Job searches** | Run history | Start a search (needs a resume and preferences, shown as steps when missing); list with status |
| **Run detail** | What the agents did | Step rail Resume → Discovery → Matching (or Preparation → Approval gate); discovery and matching stats; live timeline |
| **Audit log** | Full transparency | Filter: All, Workflow started, Agent finished/failed, Approval requested, Decisions, Tool calls, Workflow failed; export |
| **Resume** | Profile the agents use | Drag-and-drop upload (PDF/DOCX, 4 MB); Basics, Skills & titles, History (editable); Active resume; Previous uploads |
| **Preferences** | Steer the search | What you're looking for (titles, seniority), Exclusions, Working hours, Daily cap; Standard answers; Learned answers (search, edit, delete, on/off, personal opt-in) |
| **Settings** | Account and connections | Account; Browser extension (pair code, connections); Email (SMTP setup + test); Sign out; Your data: export audit log, delete my data, delete account (typed confirmation) |

## 5. Key interaction patterns

1. **Human in the loop everywhere.** Destructive or outward actions (approve, reject, send email, delete) use a confirm dialog. Nothing is sent automatically.
2. **Always show the next step.** Empty states link to the action that fills them (e.g. "No matches yet" → Start a search; "No applications yet" → Review drafts).
3. **Live progress.** Running searches update in place (SSE plus polling); toasts confirm saves.
4. **Confidence is visible.** In drafts and on employer forms, AI answers carry sure / check / needs you, with the reason on hover or in the list.
5. **Undo over confirm** for low-risk actions (dismissing a match).
6. **Copy buttons** on every generated text so users can paste into any form.

## 6. Browser extension UX

### Popup
- Not paired: Relay address + one-time code (from Settings) → Pair.
- Paired: account, the armed job (title, company, time left), **Open job** / **Show tab**, Disconnect.

### In-page panel (on the employer's site, bound tab only)
- Small floating card in a closed shadow root (site styles can't break it), showing the job it's bound to.
- **Fill application** → progress → summary: filled, check, needs you (list of fields; clicking one scrolls to it).
- Field outlines on the page:

  | Outline | Meaning |
  |---|---|
  | solid indigo | **sure**: from your resume or your own saved answer |
  | solid amber | **check**: a likely answer, please read it |
  | dashed red | **needs you**: Relay won't guess (personal, legal, consent, or unknown) |

- After the user presses the site's Submit: "Saved N answers for next time."
- **I've submitted it** (click twice to confirm) marks the application submitted; **Stop** ends the session.

## 7. Accessibility

- Semantic headings and landmarks; icon-only buttons have `aria-label`s (e.g. "Open menu").
- Visible focus rings (`--ring`), keyboard-reachable dialogs and menus (Radix-based primitives).
- Status never by colour alone: tags carry text; form outlines are paired with the panel's list.
- Body text contrast meets WCAG AA on the light theme (inferred from the token values; not audited).
- Respect `prefers-reduced-motion` for animations (recommended; verify).

## 8. Responsive behaviour

- ≥ 1024 px: sidebar + content.
- < 1024 px: top bar + sheet navigation; panels stack in one column; tables become lists.
- The extension panel is fixed-size and sits in a corner of the employer page.
