# High Level Design

## 1. System context

```mermaid
flowchart LR
    U([Candidate]) -->|browser| FE
    X[Chrome extension<br/>Relay Autofill] -->|HTTPS /api/ext| FE
    U -->|reviews & submits| EMP[Employer site<br/>Greenhouse, Lever, Ashby…]
    X -->|fills form in the bound tab| EMP

    subgraph Vercel
      FE[Next.js frontend + BFF]
    end
    subgraph Railway
      BE[FastAPI backend<br/>+ LangGraph agents]
      VOL[(Volume /data<br/>SQLite · checkpoints · Chroma · resumes)]
      BE --- VOL
    end

    FE -->|HTTPS + X-Relay-Proxy secret| BE
    BE -->|LLM calls| LLM[DeepInfra<br/>OpenAI-compatible API]
    BE -->|public APIs| JB[Job boards<br/>Himalayas, Remotive, Arbeitnow,<br/>Jobicy, Greenhouse, Lever]
    BE -->|SMTP, user's own mailbox| MAIL[Mail server]
    MAIL --> EMP2[Employer inbox]
```

## 2. Components

| Component | Runs on | Responsibility |
|---|---|---|
| **Frontend (Next.js)** | Vercel | Marketing pages and the app UI. Acts as a **backend-for-frontend (BFF)**: holds the session in httpOnly cookies, forwards API calls (`/api/proxy/*`), handles sign-in (`/api/auth/*`), relays the extension (`/api/ext/*`) and reports status (`/api/health`). |
| **Backend (FastAPI)** | Railway, one container | REST API, authentication, data access, agent workflows, maintenance sweep, email sending. |
| **Agents (LangGraph)** | inside the backend | Supervisor plus resume, discovery, matching, preparation and apply agents. Checkpointed to SQLite so paused drafts survive restarts. |
| **App database (SQLite)** | Railway volume | Users, resumes, jobs, matches, approvals, applications, runs, audit log, extension, answers, mail settings. See [backend-schema.md](backend-schema.md). |
| **Vector store (Chroma)** | Railway volume | Resume and job embeddings for similarity scoring. |
| **LLM (DeepInfra)** | external | Resume parsing, match assessment, drafting, form answers. Structured outputs only. |
| **Job sources** | external | Public JSON APIs, one module each; fetched in parallel. |
| **Browser extension** | user's Chrome | Pairs with the account, opens the armed application in a bound tab, scans and fills the form, captures the user's own answers at Submit, finds apply-by-email addresses on pages with no form. |
| **Mail server** | user's provider | Sends apply-by-email messages from the user's own account. |

## 3. Key design decisions

1. **BFF instead of calling the API from the browser.** Tokens never reach JavaScript; there's a single origin for the app and the extension; the backend can stay private or be locked with a shared secret.
2. **Deterministic supervisor.** The order of agent steps is fixed in code by `workflow_mode`. The LLM works inside steps, never decides what runs next.
3. **Approval gate in code.** The apply agent pauses with a LangGraph `interrupt()`. Saving an application requires an `approved` approval row, enforced in the repository.
4. **Assisted apply, not auto-submit.** The extension fills and highlights; the user presses Submit. Email is sent only on the user's Send.
5. **Grounded answers with confidence.** Every form answer is `sure`, `check` or `unknown`. Unknown fields stay empty and are shown to the user.
6. **Learning from the user.** Answers the user types at Submit are saved and reused for the same question next time, so fills improve with use.
7. **Single process, SQLite.** Simple to run and back up for an alpha. The trade-off is one replica only (see section 7).

## 4. Main flows

### 4.1 Sign-in and API calls through the BFF

```mermaid
sequenceDiagram
    participant B as Browser
    participant F as Next.js (Vercel)
    participant A as FastAPI (Railway)
    B->>F: POST /api/auth/login {email, password}
    F->>A: POST /api/v1/auth/login (+X-Relay-Proxy, X-Forwarded-For)
    A-->>F: access + refresh token
    F-->>B: Set-Cookie relay_at, relay_rt (httpOnly, SameSite=Lax)
    B->>F: GET /api/proxy/matches (cookie)
    F->>A: GET /api/v1/matches (Authorization: Bearer access)
    alt access token expired
      A-->>F: 401
      F->>A: POST /api/v1/auth/refresh (rotates the refresh token)
      F->>A: retry with the new access token
    end
    A-->>F: JSON
    F-->>B: JSON (+ refreshed cookies)
```

### 4.2 Job search (discover workflow)

```mermaid
sequenceDiagram
    participant U as User
    participant A as API
    participant G as LangGraph (background task)
    participant S as Job sources
    participant L as LLM
    U->>A: POST /agent/runs {mode: discover}
    A-->>U: 202 {run_id}
    A->>G: run in background
    G->>G: resume_agent (active resume profile)
    G->>S: discovery_agent: fetch all sources in parallel
    G->>G: normalise, dedupe, filter (title, seniority, exclusions, remote eligibility)
    G->>G: matching_agent: heuristic score for every job (embeddings + skills + title)
    G->>L: LLM assessment for the top 10
    G->>A: store top 20 matches, audit events
    U->>A: GET /agent/runs/{id}/events (SSE) shows the timeline live
```

### 4.3 Drafting and approval (prepare workflow)

```mermaid
sequenceDiagram
    participant U as User
    participant A as API
    participant G as LangGraph
    participant L as LLM
    U->>A: POST /matches/{id}/prepare
    A->>G: preparation_agent: job details + profile
    G->>L: draft cover note and screening answers (facts only)
    G->>G: apply_agent: check_duplicate, open_apply_form
    G-->>A: interrupt() → approval row (pending, 24 h), run waiting_for_approval
    U->>A: POST /approvals/{id}/decision {approved, edited draft}
    A->>G: resume with the decision
    alt missing answers or daily cap reached
      G-->>U: needs_user / daily_cap_reached, still pending
    else approved
      G->>A: save_application (status prepared), match → applied
    end
```

### 4.4 Assisted apply with the extension

```mermaid
sequenceDiagram
    participant U as User
    participant W as Relay web app
    participant E as Extension (service worker)
    participant P as Employer page
    participant F as Next.js /api/ext
    participant A as API
    U->>W: Apply with extension
    W->>A: POST /applications/{id}/apply-session
    W->>E: bridge: open the armed job
    E->>P: open apply URL in a new tab, bind tab to the session
    U->>P: Fill application (panel)
    E->>P: scan all frames, read custom dropdown options
    E->>F: GET sessions/{id}/kit (profile, approved answers, resume info)
    E->>F: POST sessions/{id}/answers (questions not answerable locally)
    F->>A: relay with extension token
    A-->>E: answers {sure | check | unknown}
    E->>P: fill, upload resume, outline fields, list "needs you"
    U->>P: answers the rest, presses the site's Submit
    E->>F: POST sessions/{id}/learn (answers the user typed or changed)
    U->>P: I've submitted it
    E->>F: POST sessions/{id}/submitted → application submitted
```

### 4.5 Apply by email

```mermaid
sequenceDiagram
    participant U as User
    participant A as API
    participant M as User's mail server
    A->>A: analyze_posting: addresses (incl. mailto, Cloudflare-protected), subject, instructions, AI-aimed lines
    Note over A: The extension also reports addresses found on the page (POST sessions/{id}/apply-email)
    U->>A: GET /applications/{id}/email-apply (draft for review)
    U->>A: POST /applications/{id}/send-email (user pressed Send)
    A->>M: SMTP (STARTTLS/SSL), resume attached
    A->>A: application → submitted, audit event
```

## 5. Security model

| Boundary | Control |
|---|---|
| Browser ↔ Next.js | httpOnly `relay_at` / `relay_rt` cookies, SameSite=Lax, Secure in production; Origin check on state-changing requests |
| Next.js ↔ backend | `X-Relay-Proxy` shared secret (`PROXY_SECRET` / `BACKEND_PROXY_SECRET`); without it every route except health checks returns 403; client IP forwarded for rate limits |
| Extension ↔ backend | Paired token (hash stored), valid only on `/extension/client/*`; requests go through the allow-listed relay `/api/ext/*` (16 KB bodies); session-scoped to one armed application and one bound tab |
| Users' secrets | Argon2 passwords; Fernet-encrypted mail passwords and personal answers; refresh-token rotation with reuse detection |
| Untrusted content | Job descriptions and page text never followed as instructions; AI-aimed lines flagged; personal/legal/consent questions never sent to the LLM |
| Abuse | Per-IP rate limits, per-account login lockout, body-size limits |
| Data rights | Delete data / delete account; audit export; privacy policy at `/privacy` |

## 6. Deployment

| Piece | Where | Notes |
|---|---|---|
| Frontend | Vercel, Root Directory `frontend` | Env: `BACKEND_URL`, `BACKEND_PROXY_SECRET`, `TRUSTED_PROXY_COUNT=1`, `COOKIE_SECURE=true` |
| Backend | Railway, Root Directory `/backend`, `backend/Dockerfile` + `backend/railway.json` | One replica, healthcheck `/api/v1/ready`, volume at `/data`, migrations at start |
| Extension | Loaded unpacked (Chrome Web Store not yet) | "Relay address" set to the Vercel URL |

Full steps: [DEPLOY.md](../DEPLOY.md).

## 7. Limits and future work

- **Scale.** One process and SQLite; to scale out, move to Postgres, a hosted vector store, shared rate limiting (e.g. Redis) and a job queue for workflows.
- **Background runs** live in the API process; a redeploy fails a running search (it can be restarted).
- **Extension distribution** via the Chrome Web Store, and support for more ATS form widgets.
- **Observability.** Structured JSON logs only; no metrics or tracing yet.
