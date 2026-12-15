# Backend Schema

Relay's relational data lives in one SQLite database (`DATABASE_URL`,
`/data/job_agent.db` in production), defined with SQLAlchemy 2 in
[`backend/database/models.py`](../backend/database/models.py) and versioned
with Alembic. Two more stores sit beside it:

| Store | Location (production) | Holds |
|---|---|---|
| App database (SQLite) | `/data/job_agent.db` | Every table below |
| LangGraph checkpoints (SQLite) | `/data/checkpoints.db` | Paused workflow state, keyed by `thread_id`. Kept in a separate file so app migrations never touch it |
| Vector store (Chroma) | `/data/chroma` | Embeddings of resumes and jobs (all-MiniLM-L6-v2 via Chroma's default ONNX function) used by matching |
| Files | `/data/uploads/resumes/<user_id>/<uuid>.pdf\|docx` | Uploaded resumes |

All timestamps are stored as naive UTC `DateTime`.

## Entity relationship diagram

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "signs in with"
    users ||--o{ resumes : uploads
    users ||--o| preferences : has
    users ||--o{ job_matches : receives
    users ||--o{ approvals : decides
    users ||--o{ applications : owns
    users ||--o{ agent_runs : starts
    users ||--o{ audit_events : "is subject of"
    users ||--o{ extension_tokens : pairs
    users ||--o{ extension_pairing_codes : creates
    users ||--o{ apply_sessions : arms
    users ||--o| answer_profiles : has
    users ||--o| mail_settings : has
    users ||--o{ learned_answers : teaches
    jobs ||--o{ job_matches : "is matched in"
    jobs ||--o{ applications : "is applied to in"
    resumes ||--o{ job_matches : "scored against"
    job_matches ||--o{ approvals : "drafted for"
    job_matches ||--o{ applications : "becomes"
    agent_runs ||--o{ audit_events : logs
    applications ||--o{ apply_sessions : "armed by"
```

## Tables

### `users`
| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `email` | String(255) | unique, not null |
| `password_hash` | String(255) | Argon2 (pwdlib `PasswordHash.recommended()`) |
| `created_at` | DateTime | |
| `is_active` | Boolean | default true |

### `refresh_tokens`
Rotating refresh tokens. Only a hash is stored.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | not null |
| `token_hash` | String(255) | unique, indexed |
| `family_id` | String(36) | indexed. All tokens from one sign-in share a family; reusing an already-rotated token revokes the whole family |
| `expires_at` | DateTime | `REFRESH_TOKEN_EXPIRE_DAYS` (7) after issue |
| `revoked_at` | DateTime | nullable |
| `revoked_reason` | String(20) | nullable |

### `resumes`
| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | |
| `file_path` | String(500) | path under `UPLOAD_DIR`; set to `"deleted"` when the file is removed |
| `raw_text` | Text | extracted text |
| `parsed_json` | JSON | LLM-parsed profile (name, email, phone, location, country, links, skills, titles, seniority, years_experience, education, experience) |
| `is_active` | Boolean | the newest active resume is the one used everywhere |
| `created_at` | DateTime | |

### `preferences`
One row per user (`user_id` is the primary key).

| Column | Type | Notes |
|---|---|---|
| `user_id` | FK → users.id, PK | |
| `titles_json` | JSON list | target job titles |
| `seniority` | String(100) | nullable |
| `tz_min`, `tz_max` | String(50) | working-hours window, nullable |
| `salary_floor` | Float | nullable |
| `excluded_companies_json` | JSON list | nullable |
| `daily_cap` | Integer | max applications approved per day |

### `jobs`
Normalised postings from all sources. Shared across users.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `source` | String(100) | `himalayas`, `remotive`, `arbeitnow`, `jobicy`, `greenhouse`, `lever`, `remoteok` |
| `source_job_id` | String(255) | id at the source |
| `title`, `company` | String(255) | |
| `description` | Text | HTML stripped |
| `apply_url` | String(1000) | the employer's own apply link |
| `remote_scope` | String(255) | e.g. "Worldwide", "Europe" |
| `salary_json` | JSON | min/max/currency when known |
| `posted_at` | DateTime | |
| `content_hash` | String(255) | indexed; same title + company = same job across sources |

Constraint: `UNIQUE(source, source_job_id)`.

### `job_matches`
A job scored for a user against a resume.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | |
| `job_id` | FK → jobs.id | |
| `resume_id` | FK → resumes.id | |
| `score` | Float | 0–100 |
| `rationale` | Text | plain-language reason |
| `details_json` | JSON | matched skills, gaps, remote eligibility, score parts |
| `status` | String(50) | see vocabulary below |
| `created_at` | DateTime | |

Index: `ix_job_matches_user_job (user_id, job_id)`.

### `approvals`
The human-in-the-loop gate: one draft waiting for the user's decision.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | |
| `match_id` | FK → job_matches.id | |
| `thread_id` | String(255) | LangGraph thread of the paused "prepare" workflow |
| `draft_json` | JSON | cover note, screening questions and answers, missing questions |
| `status` | String(50) | see vocabulary |
| `decided_at` | DateTime | nullable |
| `expires_at` | DateTime | created + `APPROVAL_EXPIRY_HOURS` (24) |

Constraint: `uq_approval_user_match_thread (user_id, match_id, thread_id)`.

### `applications`
An approved application, ready to send or already submitted.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | |
| `match_id` | FK → job_matches.id | |
| `job_id` | FK → jobs.id | |
| `mode` | String(50) | `assisted`: the user submits on the employer's site (via the extension) or by email |
| `status` | String(50) | see vocabulary |
| `submitted_at` | DateTime | nullable |
| `payload_json` | JSON | approved cover note and answers |
| `evidence_path` | String | nullable |
| `error` | Text | nullable |
| `apply_email_json` | JSON | apply-by-email details: addresses found, subject, page host, sent message info |

Constraint: `UNIQUE(user_id, job_id)`. A user never applies to the same job twice.

### `agent_runs`
| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | |
| `thread_id` | String(255) | LangGraph thread |
| `workflow_mode` | String(20) | `discover` (job search) or `prepare` (one draft); indexed |
| `status` | String(50) | see vocabulary |
| `started_at`, `finished_at` | DateTime | |
| `error` | Text | nullable |

### `audit_events`
Append-only record of everything the agents and the user did.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | |
| `run_id` | FK → agent_runs.id | nullable |
| `event_type` | String(100) | e.g. workflow started, agent finished/failed, approval requested, decision, tool call |
| `actor` | String(50) | which agent, or the user |
| `detail_json` | JSON | event details (never resume text, tokens or passwords) |
| `created_at` | DateTime | |

### `extension_tokens`
A paired browser extension. Only the SHA-256 of the token is stored; the
token works on `/api/v1/extension/client/*` only.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | |
| `token_hash` | String | unique |
| `label` | String(100) | e.g. browser name |
| `created_at`, `last_used_at`, `revoked_at` | DateTime | |

### `extension_pairing_codes`
One-time codes shown in Settings and typed into the extension popup.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | |
| `code_hash` | String | hash of the code |
| `expires_at` | DateTime | `EXTENSION_PAIRING_CODE_MINUTES` (10) |
| `used_at` | DateTime | nullable |

### `apply_sessions`
Arms one approved application for autofill. Arming another one ends the
previous session.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `public_id` | String | UUID used in extension URLs |
| `user_id` | FK → users.id | |
| `application_id` | FK → applications.id | |
| `created_at`, `expires_at` | DateTime | `APPLY_SESSION_MINUTES` (30) |
| `ended_at` | DateTime | nullable |
| `end_reason` | String(20) | `submitted`, `replaced`, `cancelled` |

### `answer_profiles`
One row per user (`user_id` is the primary key).

| Column | Type | Notes |
|---|---|---|
| `user_id` | FK → users.id, PK | |
| `answers_json` | JSON | standard answers keyed `location_timezone`, `salary`, `notice_period`, `referral_source`, plus settings flags `_learning_disabled` and `_personal_enabled` |
| `updated_at` | DateTime | |

### `mail_settings`
The user's own outgoing mailbox for apply-by-email. One row per user.

| Column | Type | Notes |
|---|---|---|
| `user_id` | FK → users.id, PK | |
| `provider` | String(20) | SMTP: `gmail`, `outlook`, `zoho` or `custom`. `gmail_api`: Gmail connected with Google OAuth, sent over HTTPS |
| `smtp_host`, `smtp_port`, `security` | | `security`: `starttls` or `ssl`; for `gmail_api`: `gmail.googleapis.com`, 443, `https` |
| `username`, `from_email`, `from_name` | | |
| `password_encrypted` | Text | Fernet-encrypted SMTP password, or the Gmail refresh token (`gmail.send` scope only) for `gmail_api`; never returned by the API |
| `updated_at`, `verified_at` | DateTime | |

### `learned_answers`
Answers the user typed on employer forms, captured by the extension when
they submit and reused for matching questions.

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `user_id` | FK → users.id | indexed |
| `question` | String(400) | as shown on the form |
| `question_key` | String(400) | normalised: lower case, punctuation removed, the employer's name replaced by "company" |
| `field_type` | String(20) | text, textarea, select, radio, combobox… |
| `answer_json` | JSON | `{"value": …}` or `{"choices": […]}`; for personal questions `{"enc": "<Fernet token>"}` |
| `source_host` | String(255) | site the answer came from |
| `personal` | Boolean | gender, ethnicity, nationality… Saved only with the user's opt-in, encrypted, never sent to the LLM |
| `use_count`, `used_at` | | reuse statistics |
| `created_at`, `updated_at` | DateTime | |

Constraint: `UNIQUE(user_id, question_key)`. At most 300 rows per user; the
oldest are dropped first.

## Status vocabularies

| Entity | Values | Transitions |
|---|---|---|
| `job_matches.status` | `new`, `shortlisted`, `rejected`, `applied` | new ⇄ shortlisted; new/shortlisted → rejected (dismissed, undoable); → applied when an application is approved |
| `approvals.status` | `pending`, `approved`, `rejected`, `expired` | pending → approved / rejected by the user; pending → expired by the maintenance sweep after 24 h |
| `applications.status` | `prepared`, `submitted` | prepared → submitted (extension "I've submitted it", email sent, or "Mark as submitted") |
| `agent_runs.status` | `running`, `waiting_for_approval`, `completed`, `failed`, `expired` | running → completed (discover) or waiting_for_approval (prepare); waiting → completed / expired; running → failed (error, timeout after 30 min, or server restart) |
| `apply_sessions.end_reason` | `submitted`, `replaced`, `cancelled` | null while live |

## Migrations

Alembic revisions in [`backend/migrations/versions`](../backend/migrations/versions),
oldest first:

| Revision | Change |
|---|---|
| `d22d3f65005f` | Create the base tables |
| `a7c1e9b2f4d3` | `job_matches.details_json` |
| `b3d8f1a6c2e9` | Refresh-token families and extra constraints |
| `c5e2a9d47b10` | `agent_runs.workflow_mode` |
| `d7f3b1c8e4a2` | Browser extension: tokens, pairing codes, apply sessions |
| `e8a4c2f9b6d1` | `answer_profiles`, `mail_settings`, `applications.apply_email_json` |
| `f3c9d2a7e1b4` | `learned_answers` |
| `a7d2c5e8f103` | `learned_answers.personal` |

The app refuses to start
while the database is behind the code (`CHECK_MIGRATIONS=true`); the
production container runs `alembic upgrade head` before starting.

## Data deletion

Implemented in `services/user_data_service.py`. Both are refused (409)
while a job search is running.

- **Delete my data** (`DELETE /api/v1/users/me/data`) removes apply
  sessions, applications, approvals, matches, resumes and their files,
  preferences, standard answers, learned answers and the workflow
  checkpoints. The account, sign-in tokens, extension connections, mail
  settings and the run list stay; audit events keep their type and time
  but their details are redacted.
- **Delete account** (`DELETE /api/v1/users/me`, password required) removes
  all of the above plus audit events, runs, refresh tokens, extension
  tokens and pairing codes, mail settings and the user row.
