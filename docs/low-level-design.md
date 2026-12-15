# Low Level Design

Module-level design of the backend, agents, frontend BFF and browser
extension. The system view is in [high-level-design.md](high-level-design.md);
tables are in [backend-schema.md](backend-schema.md).

## 1. Repository layout

```
backend/                 FastAPI app, agents, tests (uv project)
  main.py                app factory: middleware, routers, lifespan (maintenance loop)
  core/                  config, middleware, logging, secret_box (Fernet)
  database/              SQLAlchemy engine/session, models
  migrations/            Alembic environment and versions
  routers/               HTTP layer: one module per resource
  schemas/               Pydantic request/response models, AgentState, LLM output schemas
  services/              business logic (auth, answers, learned answers, mail, email apply, extension, maintenance…)
                         and data access in *_repository.py modules (every query filters by user_id)
  agents/                LangGraph graph, supervisor, specialist agents, runner
  tools/                 agent tools: job_sources/, scoring, preparation, application, vector store
  tests/                 unit/, api/, graph/
frontend/                Next.js app
  app/(marketing)        landing page, /privacy
  app/(auth)             /login, /register
  app/(app)              signed-in app pages
  app/api                BFF routes: auth, proxy, ext, health
  components/            app/ (feature components), ui/ (shadcn primitives)
  lib/                   API client, React Query hooks, brand, helpers
extension/chrome         MV3 extension (background.js, content/, lib/fill.js, popup/)
extension/test           node:test + jsdom tests
```

## 2. Backend

### 2.1 Request pipeline

Middleware, outermost first:

| Order | Middleware | Behaviour |
|---|---|---|
| 1 | `BodySizeLimitMiddleware` | Pure ASGI. Rejects bodies over 6 MB on resume uploads and 1 MB elsewhere with 413, while streaming |
| 2 | `RequestContextMiddleware` | Assigns or propagates `X-Request-ID`, writes one JSON access log line per request |
| 3 | `CORSMiddleware` | Origins from `CORS_ORIGINS` |
| 4 | `ProxySecretMiddleware` | When `PROXY_SECRET` is set, requires header `X-Relay-Proxy` (constant-time compare); `/api/v1/health` and `/api/v1/ready` are exempt; returns 403 |
| 5 | `RateLimitMiddleware` | Sliding window per client IP, rules below; `X-Forwarded-For` used when proxy headers are trusted |

Rate-limit rules (`core/middleware.py`, `RULES`; method + path prefix, max requests, window in seconds):

| Method | Path prefix | Max | Window |
|---|---|---|---|
| POST | `/api/v1/auth/login` | 10 | 60 |
| POST | `/api/v1/auth/register` | 5 | 60 |
| POST | `/api/v1/agent/runs` | 5 | 60 |
| POST | `/api/v1/matches/` | 20 | 60 |
| POST | `/api/v1/resumes` | 10 | 60 |
| POST | `/api/v1/extension/client/pair` | 10 | 60 |
| POST | `/api/v1/extension/pairing-codes` | 10 | 60 |
| POST | `/api/v1/extension/client/sessions/` | 30 | 60 |
| POST | `/api/v1/mail/settings/test` | 5 | 60 |
| POST | `/api/v1/mail/google/` | 10 | 60 |
| any | anything else (`DEFAULT`) | 240 | 60 |

Exceeding a limit returns 429 with `Retry-After`.

### 2.2 Authentication (`services/security.py`, `services/auth_service.py`)

- `hash_password` / `verify_password`: pwdlib Argon2.
- Access token: JWT HS256, `sub` = user id, 15 minutes.
- Refresh token: random secret; the SHA-256 hash is stored with a `family_id`. `/auth/refresh` revokes the used token and issues a new one in the same family. Presenting a revoked token revokes the whole family (theft detection).
- Login lockout: 5 failures within 15 minutes per account returns 429 until the window passes.
- `get_current_user` dependency: validates the bearer token and loads an active user. `get_extension_client` validates an extension token (hash lookup, not revoked) and updates `last_used_at`.

### 2.3 API endpoints

All paths are under `/api/v1`. "User" = bearer access token; "Ext" = extension token.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/auth/register` | — | Create an account |
| POST | `/auth/login` | — | Access + refresh tokens |
| POST | `/auth/refresh` | refresh token | Rotate tokens |
| POST | `/auth/logout` | refresh token | Revoke this refresh token |
| GET | `/auth/me` | User | Current user |
| GET | `/users/me` | User | Current user |
| DELETE | `/users/me/data` | User | Delete all data, keep account (409 while a search runs) |
| DELETE | `/users/me` | User | Delete account; password required (409 while a search runs) |
| POST | `/resumes` | User | Upload PDF/DOCX (≤ 4 MB), parse; 201 |
| GET | `/resumes` | User | List uploads |
| GET / PUT | `/resumes/me` | User | Active resume profile / correct it |
| GET / PATCH / DELETE | `/resumes/{id}` | User | One resume |
| GET / PUT | `/preferences` | User | Search preferences and daily cap |
| GET / PATCH | `/preferences/answers` | User | Standard answers |
| GET | `/preferences/learned` | User | Learned answers + settings |
| PUT | `/preferences/learned/settings` | User | Learning on/off, personal answers on/off |
| PATCH / DELETE | `/preferences/learned/{id}` | User | Edit / delete one |
| DELETE | `/preferences/learned` | User | Delete all |
| POST | `/agent/runs` | User | Start a discover run; 202 |
| GET | `/agent/runs` | User | List runs |
| GET | `/agent/runs/{id}` | User | Run with steps |
| GET | `/agent/runs/{id}/events` | User | SSE stream of audit events (stops after 15 idle minutes or when the run ends) |
| GET | `/matches` | User | List (filter by status) |
| GET | `/matches/{id}` | User | Match with job |
| PATCH | `/matches/{id}` | User | Status: new / shortlisted / rejected |
| POST | `/matches/{id}/prepare` | User | Start a prepare run (draft + approval) |
| GET | `/approvals` | User | List |
| GET | `/approvals/{id}` | User | Draft |
| POST | `/approvals/{id}/decision` | User | `approved` (with edited draft) or `rejected` |
| GET | `/applications` | User | List |
| GET | `/applications/{id}` | User | One application |
| POST | `/applications/{id}/mark-submitted` | User | Manual submit |
| POST | `/applications/{id}/apply-session` | User | Arm for the extension; 201 |
| GET | `/applications/{id}/email-apply` | User | Email draft and posting analysis |
| POST | `/applications/{id}/send-email` | User | Send from the user's mailbox |
| GET | `/audit/events` | User | Audit log |
| POST | `/extension/pairing-codes` | User | One-time code; 201 |
| GET | `/extension/connections` | User | Paired browsers |
| DELETE | `/extension/connections/{id}` | User | Revoke |
| POST | `/extension/client/pair` | code | Exchange the code for an extension token |
| GET | `/extension/client/me` | Ext | Who is paired |
| POST | `/extension/client/disconnect` | Ext | Revoke own token |
| GET | `/extension/client/session` | Ext | The armed apply session, if any |
| GET | `/extension/client/sessions/{id}/kit` | Ext | Profile, approved answers, standard and learned answers, personal answers when enabled |
| GET | `/extension/client/sessions/{id}/resume` | Ext | Resume file bytes |
| POST | `/extension/client/sessions/{id}/answers` | Ext | Answer form fields |
| POST | `/extension/client/sessions/{id}/apply-email` | Ext | Addresses found on the page |
| POST | `/extension/client/sessions/{id}/learn` | Ext | Save the user's answers; 410 if the session is gone |
| POST | `/extension/client/sessions/{id}/submitted` | Ext | Mark submitted, end session |
| POST | `/extension/client/sessions/{id}/cancel` | Ext | End session |
| GET / PUT / DELETE | `/mail/settings` | User | Outgoing mailbox (DELETE also revokes a connected Gmail at Google) |
| GET | `/mail/options` | User | `{"gmail_api": bool}`: whether Connect Gmail is configured |
| POST | `/mail/google/start` | User | Google consent URL; `state` is a signed 10-minute token bound to the user |
| POST | `/mail/google/connect` | User | Exchange Google's code (called by the frontend callback); stores the encrypted refresh token |
| POST | `/mail/settings/test` | User | Test the SMTP login |
| GET | `/health` | — | Liveness |
| GET | `/ready` | — | Database reachable, checkpointer loaded, LLM configured; 503 otherwise |

Errors are JSON `{"detail": ...}` with standard status codes (400, 401, 403, 404, 409, 410, 413, 422, 429).

## 3. Agents

### 3.1 Graph (`agents/graph.py`)

```mermaid
flowchart LR
    START --> supervisor
    supervisor -->|mode = discover| resume_agent
    supervisor -->|mode = prepare| preparation_agent
    resume_agent --> discovery_agent --> matching_agent --> END1[END]
    preparation_agent --> apply_agent
    apply_agent -->|needs_user / daily cap: wait again| apply_agent
    apply_agent -->|approved / rejected / expired| END2[END]
```

- State: `schemas/state.AgentState` (user id, run id, mode, resume data, job refs, stats, match id, draft, approval id, result).
- Checkpointer: `SqliteSaver` on `CHECKPOINT_DB_PATH` (WAL mode), keyed by `thread_id`.
- `supervisor_node` routes deterministically by `workflow_mode`. `_run_step` wraps each specialist with started/completed/failed audit events.

### 3.2 Runner (`agents/runner.py`)

| Function | Behaviour |
|---|---|
| `start_workflow` | Invokes the graph until it ends or pauses. Run status becomes `waiting_for_approval` when paused at the interrupt, otherwise `completed` |
| `run_workflow_in_background` | FastAPI `BackgroundTasks` entry; errors are stored on the run (`failed`), never raised |
| `resume_workflow` | `Command(resume=decision)` on the paused thread; raises `WorkflowBusyError` if the thread is already resuming |
| `get_workflow_state` | Current checkpoint state |

### 3.3 Specialist agents

| Agent | Steps | Notes |
|---|---|---|
| `resume_agent` | `extract_text` → `parse_profile` | pypdf / python-docx; LLM structured output validated as `ResumeData` |
| `discovery_agent` | `search_jobs` → `normalize_job` → `deduplicate_jobs` → `filter_jobs` → store | Sources fetched in parallel (thread pool). Filters: `title_matches_preferences` (title families, technical vs. non-technical), `matches_seniority`, excluded companies, `classify_remote_eligibility` = worldwide / eligible / unknown / restricted / non_remote for the candidate's country (`get_candidate_country`; country and region aliases) |
| `matching_agent` | `embed_text` → `vector_search` → `score_job` | Pass 1: `heuristic_score` for all. Pass 2: `llm_assess_job` for the top `LLM_RATIONALE_TOP_N` (10), up to 4 in parallel, within `MATCHING_LLM_BUDGET_SECONDS` (180). Stores the top `MATCH_TOP_N` (20). Skips jobs the user rejected or applied to |
| `preparation_agent` | `get_job_details` → `get_profile` → `draft_answers` | Facts only from the profile, preferences and saved answers; unanswerable questions go to `needs_user` |
| `apply_agent` | `check_duplicate` → `open_apply_form` → `submit_application` (interrupt) → `save_application` | See 3.4 |

### 3.4 Scoring (`tools/scoring.py`)

```
similarity = clamp((cosine - 0.15) / 0.40)          # MiniLM cosine is usually 0.1–0.6
skills     = clamp(matched_skills / target)          # target = min(8, max(3, round(0.4 × resume skills)))
title      = clamp(shared title words / 2)           # 0.5 when the user has no target titles
score      = 100 × (0.45 × similarity + 0.35 × skills + 0.20 × title)
```

Then adjusted for seniority (preferences, else the resume). `find_skills`
matches whole terms (handles `C++`, `Node.js`). The LLM assessment
(`LLMMatchAssessment`) returns a score, rationale, matched skills and gaps;
job text is passed as untrusted data. `deterministic_rationale` is used
when the LLM isn't reached.

### 3.5 Approval gate (`tools/application_tools.submit_application`)

1. `interrupt(review)` pauses the graph; an approval row is created (`pending`, expires in 24 h).
2. On resume with the user's decision:
   - Approval missing → `invalid`. Not pending → returns its status, nothing submitted.
   - `rejected` → approval and match become `rejected`.
   - Apply the user's edits (`apply_draft_edits`). If questions are still missing → `needs_user` (stays pending; graph loops back to `apply_agent`).
   - If `daily_cap_reached` → `daily_cap_reached` (stays pending; answers kept).
   - Otherwise approval `approved` → `save_application` (status `prepared`, mode `assisted`), match `applied`.
3. `save_application` refuses without an `approved` approval (repository check) and when the user already applied to the job (`UNIQUE(user_id, job_id)`).

### 3.6 Maintenance (`services/maintenance.py`)

- `recover_after_restart`: at startup, every `running` run → `failed`.
- `sweep` (every 60 s): runs running for more than 30 min → `failed`; pending approvals past `expires_at` → `expired`, their checkpoint deleted, run → `expired`; in-memory caches trimmed.

## 4. Job sources (`tools/job_sources/`)

| Module | Source | Notes |
|---|---|---|
| `himalayas` | Himalayas public jobs API | |
| `remotive` | Remotive API | |
| `arbeitnow` | Arbeitnow job board API | |
| `jobicy` | Jobicy API | |
| `greenhouse` | Greenhouse board API | boards from `GREENHOUSE_BOARDS` |
| `lever` | Lever postings API | sites from `LEVER_SITES` |
| `remoteok` | RemoteOK API | disabled by default (`DISABLED_JOB_SOURCES`); its matches are hidden unless already applied |

Each module returns raw postings; `services/job_normalizer.normalize_job`
maps them to one schema (HTML stripped by `clean_text`, salary parsed,
`content_hash` from title + company). `services/job_deduplicator` drops
repeats by `(source, id)` or same title + company. Responses are cached for
`JOB_SOURCE_CACHE_MINUTES` (60) and requested with `JOB_SOURCE_USER_AGENT`.
A failing source is logged and skipped.

## 5. Form answers

### 5.1 Answer pipeline (`services/form_answer_service.answer_fields`)

Input: fields from the extension (`id`, label/question, type, options,
required, current value). For each field, in order:

1. **Blocked check** (`_blocked`). Three patterns:
   - `PERSONAL`: gender, sex, race, ethnicity, veteran, disability, pronouns, sexual orientation, date of birth, age, nationality, citizenship, religion, marital status.
   - `NEVER_SAVE`: social security / national ID / passport numbers, criminal history, background checks, drug tests.
   - `CONSENT`: consent, agreements, privacy policy, terms, attestations, GDPR, SMS / WhatsApp / marketing opt-ins.

   A personal question gets only the user's own learned personal answer, and only when personal answers are enabled. Everything else blocked is `unknown` (the user answers). Blocked fields are never sent to the LLM.
2. **Approved answers.** A question similar (≥ 0.8) to one in the approved draft → that answer, `sure`.
3. **Learned answers.** `question_key` (normalised, company name → "company"). Exact key → `sure`; similar key (≥ 0.85) → `check`; long free-text answers → `check`. Options must match the field's choices.
4. **LLM.** The remaining fields go to the LLM in one structured call with facts: resume profile, cover note, approved answers, standard answers, and `previous_form_answers` (non-personal learned answers). The model must answer only from these facts and give `sure`, `check` or `unknown`.

Output per field: `value` (or choices), `status`, `reason`.

### 5.2 Learned answers (`services/learned_answer_service`)

| Function | Behaviour |
|---|---|
| `question_key(question, company)` | Lower-case, strip punctuation and filler, replace the employer name with "company" |
| `save_learned(user_id, items, company, source_host)` | Skips blocked (`NEVER_SAVE`, consent) questions and empty values. Personal questions saved only if `_personal_enabled`, encrypted as `{"enc": …}`. Upserts by `(user_id, question_key)`; values ≤ 3000 chars; keeps at most 300 rows per user (least recently updated dropped) |
| `learned_for_matching(user_id)` | The user's answers, decrypted, for the answer pipeline (matched there by `_learned_match` with `key_similarity`) |
| `list_learned`, `update_learned`, `delete_learned` | Preferences page |
| `mark_used(ids)` | `use_count += 1`, `used_at = now` |
| settings | `_learning_disabled` stops saving; turning `_personal_enabled` off deletes all personal rows |

### 5.3 Standard answers (`services/answer_profile_service`)

Keys: `location_timezone`, `salary`, `notice_period`, `referral_source`.
`QUESTION_KEYS` maps draft question text to these keys so drafts reuse them.

### 5.4 Encryption (`core/secret_box.py`)

Fernet with `SECRETS_ENCRYPTION_KEY`, or a key derived from `JWT_SECRET_KEY`
with HKDF-SHA256 when none is set. Used for `mail_settings.password_encrypted`
and personal learned answers.

### 5.5 Email apply and mail

- `email_apply_service.analyze_posting(description)`: converts HTML to text, decodes Cloudflare-protected addresses (`decode_cloudflare`), finds addresses and `mailto:` links, the requested subject, instructions, and lines aimed at AI tools (`_is_ai_trap`).
- `record_page_emails`: stores addresses the extension found on the posting page.
- `send_application_email`: builds the message (cover note + signature, resume attached), sends with `mail_service.send_mail`, marks the application `submitted`, writes an audit event.
- `gmail_api` (Connect Gmail): Google OAuth with scopes `openid email gmail.send`; the refresh token is stored encrypted; mail goes out through the Gmail API over HTTPS (works where outbound SMTP is blocked, e.g. Railway Trial/Hobby). `mail_service` uses it when `provider = gmail_api` for test and send, and revokes the token on remove or reconnect.
- `mail_service`: presets for Gmail (`smtp.gmail.com:587`, STARTTLS; App Password required), Outlook (`smtp.office365.com:587`, STARTTLS) and Zoho (`smtp.zoho.com:465`, SSL); custom servers allowed; private/loopback hosts refused unless `SMTP_ALLOW_PRIVATE_HOSTS`; header values cleaned; timeout 20 s.

## 6. Frontend BFF (`frontend/app/api`)

| Route | Behaviour |
|---|---|
| `api/auth/login`, `register` | Calls the backend, sets `relay_at` (access) and `relay_rt` (refresh) httpOnly cookies |
| `api/auth/logout` | Revokes the refresh token, clears cookies |
| `api/proxy/[...path]` | Forwards to `BACKEND_URL/api/v1/<path>` with `Authorization: Bearer <relay_at>`, `X-Relay-Proxy`, `X-Forwarded-For` (client IP chosen by `TRUSTED_PROXY_COUNT`). On 401 refreshes once and retries. Same-origin check (`isSameOrigin`) on state-changing requests. Refuses `auth/*` token routes and `extension/client/*` (those go through `api/auth` and `api/ext`). Streams SSE responses |
| `api/ext/[...path]` | Extension relay. Only allow-listed paths: `pair`, `me`, `disconnect`, `session`, and `sessions/<uuid>/(kit|resume|submitted|cancel|answers|apply-email|learn)`. Forwards the extension's bearer token to `/api/v1/extension/client/*`. Small bodies only |
| `api/mail/google/callback` | Google redirects here after Connect Gmail; forwards `code` + `state` with the user's session to `/mail/google/connect`, then redirects to `/settings#email` with the outcome in a short-lived cookie |
| `api/health` | Frontend status and backend reachability |

Data fetching on pages uses TanStack Query hooks in `lib/queries.ts`. The
runs list polls every 4 s while a run is running; a run page polls every 5 s
while running, alongside the SSE stream.

## 7. Browser extension (`extension/chrome`)

### 7.1 Parts

| File | Role |
|---|---|
| `manifest.json` | MV3, Chrome ≥ 116. Permissions `storage`, `scripting`, `webNavigation`; host permissions `<all_urls>` (forms can be on any employer site) |
| `background.js` | Service worker: storage, API calls, pairing, tab binding, filling, answer learning, messaging |
| `content/bridge.js` | Injected on Relay's own pages only: tells the app whether the extension is installed and paired, and opens the armed job |
| `content/panel.js` | In-page panel in a closed shadow root: **Fill application**, **I've submitted it** (two-step confirm), **Stop**; shows the fill summary and "needs you" list |
| `lib/fill.js` | `RelayFill`: form scanning and filling, injected into every frame of the bound tab |
| `popup/` | Pairing (Relay address + one-time code), status, open the armed job, disconnect |

### 7.2 Tab binding

`openArmedJob` fetches the armed session, opens the apply URL in a new tab
and stores the binding (`tabId`, session id, job title, company, expiry).
`webNavigation.onCreatedNavigationTarget` follows an "Apply" button that opens
a new tab. `webNavigation.onCommitted` unbinds the tab when the user types a
new address or uses a bookmark there. Only the bound tab can fill.

### 7.3 `RelayFill` (`lib/fill.js`)

| Function | Behaviour |
|---|---|
| `scan(doc)` | Finds visible inputs, textareas, selects, radio/checkbox groups, comboboxes and file inputs; derives each question from labels, `aria-*`, legends and nearby text |
| `loadChoices(fields)` | Opens custom dropdowns (React-Select style comboboxes) to read their options |
| `localPlan(fields, kit)` | Answers identity fields (name, email, phone, links, location) from the profile and attaches the resume file input. Personal fields are sent to the server only when `kit.personal_answers` is on |
| `forAI(fields)` | The fields left for the server, trimmed for the request |
| `apply(plan)` | Sets values with native setters and input/change events, picks options, uploads the resume; marks each field (`data-relay-set`, outline by status) |
| `captureAnswers(doc, {personal})` | Collects the answers the user typed or changed (not ones Relay set and the user left), skipping passwords, files and blocked questions |
| `watchSubmit(doc, send, {personal})` | On a trusted Submit click or Enter in the form, captures answers and sends them |
| `findApplyEmail(doc)` | Addresses on a page with no form (mailto links and text) |

### 7.4 Fill sequence (`background.fillBoundTab`)

1. Flush the pending learn queue.
2. `GET kit`, then inject `fill.js` in all frames and `scan` + `loadChoices`.
3. `localPlan`; remaining fields → `POST answers` (field ids prefixed `f{frameId}_` so answers return to the right frame).
4. `apply` per frame; start `watchSubmit`.
5. No form found → `findApplyEmail` → `POST apply-email`.
6. Return a summary (filled, to check, needs you) to the panel.

### 7.5 Learning queue

`learnFromTab` posts captured answers to `POST learn`. On a network or 5xx
error the entry is stored in `chrome.storage.local` (`pendingLearn`, at most
20 entries), kept for 24 hours, and retried on the next fill (at most 3
entries per fill, so retries never use up the rate limit).
400, 409, 410 and 422 are permanent and the entry is dropped.

### 7.6 Messages

| Message | From | Action |
|---|---|---|
| `bridge-status`, `bridge-open-job` | Relay page (bridge) | Report pairing; open the armed job |
| `panel-state`, `panel-fill`, `panel-submitted`, `panel-stop` | Panel in the bound tab | Show job; fill; capture + mark submitted; cancel the session |
| `frame-learn` | `watchSubmit` in any frame of the bound tab | Save captured answers |
| `popup-state`, `popup-pair`, `popup-disconnect`, `popup-open-job`, `popup-show-tab` | Popup | Status, pairing, open/show the job tab |

Senders are checked: popup messages only from the extension's own page,
bridge messages only from the configured Relay origin, panel and frame
messages only from the bound tab.

## 8. Testing

| Area | Location | Notes |
|---|---|---|
| Backend unit | `backend/tests/unit` | scoring, eligibility, normalisation, answer pipeline, learned answers, secret box, email analysis |
| Backend API | `backend/tests/api` | every router incl. auth rotation, lockout, rate limits, proxy secret, extension flow |
| Graph | `backend/tests/graph` | discover and prepare workflows with a fake LLM, approval loop, expiry |
| Extension | `extension/test` | jsdom fixtures for Greenhouse/Lever/Ashby-style forms |

Run: `cd backend; uv run pytest` and `cd extension; npm test`.
