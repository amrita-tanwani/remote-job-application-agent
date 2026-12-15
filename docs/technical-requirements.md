# Technical Requirements

This document states what the system must do technically and the
constraints it runs under. Product behaviour is in
[product-requirements.md](product-requirements.md); how it's built is in
[high-level-design.md](high-level-design.md) and
[low-level-design.md](low-level-design.md).

## 1. Technology stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (App Router, standalone output), React 19, TypeScript, Tailwind CSS 4, shadcn/Radix UI, TanStack Query 5, react-hook-form + zod, sonner, lucide-react |
| Backend | Python 3.12, FastAPI, SQLAlchemy 2, Alembic, Pydantic 2 / pydantic-settings, uv |
| Agents | LangGraph (StateGraph + SQLite checkpointer), LangChain / langchain-openai |
| LLM | DeepInfra OpenAI-compatible endpoint; default model `deepseek-ai/DeepSeek-V4.1-Flash` (`MODEL_NAME`) |
| Embeddings / vectors | Chroma (persistent client), default ONNX embedding (all-MiniLM-L6-v2) |
| Database | SQLite (app data) + SQLite (LangGraph checkpoints) |
| Documents | pypdf, python-docx |
| Security | pwdlib (Argon2), PyJWT, cryptography (Fernet, HKDF) |
| Extension | Chrome Manifest V3, plain JavaScript (no build step), jsdom tests |
| Hosting | Vercel (frontend), Railway (backend in Docker with a volume at `/data`) |

## 2. Functional requirements (technical)

| ID | Requirement |
|---|---|
| TR-1 | All browser traffic goes to the Next.js server. The browser never calls the backend directly. |
| TR-2 | The backend exposes a versioned REST API under `/api/v1`, plus `/api/v1/health` and `/api/v1/ready`. |
| TR-3 | Job searches and drafting run as LangGraph workflows in the background. A paused workflow (waiting for approval) survives restarts via the checkpointer. |
| TR-4 | Workflow routing is deterministic: `discover` = resume → discovery → matching; `prepare` = preparation → apply (approval gate). |
| TR-5 | The only path to an application is an approval row with status `approved`, checked in the repository layer, not in a prompt. |
| TR-6 | Run progress is streamed to the UI as server-sent events (`GET /agent/runs/{id}/events`); the UI also polls while a run is running. |
| TR-7 | LLM outputs are parsed into Pydantic schemas (structured output); invalid output is retried, and code falls back to heuristics or leaves fields empty. |
| TR-8 | Job descriptions and page text are untrusted input: never executed, never followed as instructions. |
| TR-9 | The extension authenticates with its own token, valid only on `/api/v1/extension/client/*`, and acts only on the tab bound to an armed apply session. |
| TR-10 | Personal and legal questions are never sent to the LLM. Personal answers are reused only from the user's own encrypted saved answers when they opted in. |
| TR-11 | Every agent step, tool call and user decision is written to `audit_events`. |
| TR-12 | Database schema changes go through Alembic; the app refuses to start when migrations are pending. |

## 3. Non-functional requirements

### 3.1 Security
- Passwords hashed with Argon2. Access JWT lifetime 15 minutes; refresh tokens 7 days, rotated on every use, with reuse detection that revokes the whole token family.
- The frontend stores tokens in **httpOnly, SameSite=Lax** cookies (`Secure` in production). State-changing requests from other origins are rejected (Origin check).
- When the backend is publicly reachable (Railway), it accepts only requests carrying `X-Relay-Proxy: <PROXY_SECRET>`, compared in constant time. Health checks stay open.
- Mail passwords and personal answers are encrypted with Fernet (`SECRETS_ENCRYPTION_KEY`, or a key derived from `JWT_SECRET_KEY` with HKDF).
- Extension tokens and pairing codes are stored as hashes. Pairing codes expire after 10 minutes and are single-use.
- SMTP servers on private/loopback addresses are refused (SSRF protection) unless `SMTP_ALLOW_PRIVATE_HOSTS=true`.
- The backend refuses to start with a placeholder or weak `JWT_SECRET_KEY`.
- Logs are structured JSON and never contain request bodies, resume text, tokens or passwords.

### 3.2 Abuse limits
In-memory sliding window per client IP (single process):

| Endpoint | Limit |
|---|---|
| `POST /auth/login` | 10 / min |
| `POST /auth/register` | 5 / min |
| `POST /agent/runs` | 5 / min |
| `POST /matches/*` | 20 / min |
| `POST /resumes` | 10 / min |
| `POST /extension/client/pair`, `/extension/pairing-codes` | 10 / min |
| `POST /extension/client/sessions/*` | 30 / min |
| `POST /mail/settings/test` | 5 / min |
| `POST /mail/google/*` | 10 / min |
| Anything else | 240 / min |

Plus a per-account lockout after 5 wrong passwords in 15 minutes.

### 3.3 Request sizes
- Resume files: up to **4 MB** (Vercel rejects function requests over 4.5 MB).
- Upload requests: up to 6 MB including the form envelope. Other requests: up to 1 MB on the backend; extension relay requests up to 16 KB.

### 3.4 Reliability
- Runs still `running` after 30 minutes are marked failed. On startup, every `running` run is failed (single process: nothing can still be executing it).
- Pending approvals expire after 24 hours. Their checkpoint is deleted and the run is marked `expired`.
- A maintenance sweep runs every 60 seconds.
- A failing job source never stops the others; source responses are cached for 60 minutes.
- The extension retries saving learned answers for up to 24 hours if the backend is unreachable.

### 3.5 Performance (targets; not load-tested)
- A job search finishes in a few minutes. The LLM scoring budget per run is 180 s (`MATCHING_LLM_BUDGET_SECONDS`); jobs not scored in time keep their heuristic score.
- The form fill (scan + AI answers + filling) completes within about a minute for an 80-field form. The scanner reads at most 80 fields per frame.

### 3.6 Deployment constraints
- **One backend process and one replica.** SQLite, the in-memory rate limits, background tasks and the maintenance loop all assume a single process.
- **Persistent volume** at `/data` for the database, checkpoints, vector store and uploads.
- The backend must not sleep (background runs last minutes).
- Uses the platform's `PORT`. Migrations run at container start.

### 3.7 Privacy
- Delete-my-data and delete-account remove rows and files immediately.
- No advertising or analytics trackers.
- Search engines are blocked until `NEXT_PUBLIC_ALLOW_INDEXING=true`.

## 4. Configuration

### Backend (`backend/core/config.py`)

| Variable | Required | Default / notes |
|---|---|---|
| `API_KEY` | yes | DeepInfra key |
| `JWT_SECRET_KEY` | yes | ≥ 32 chars, not a placeholder |
| `SECRETS_ENCRYPTION_KEY` | recommended | Fernet key; back it up |
| `PROXY_SECRET` | production | ≥ 32 chars; must match the frontend's `BACKEND_PROXY_SECRET` |
| `MODEL_NAME`, `API_BASE_URL` | no | DeepSeek V4.1 Flash on DeepInfra |
| `DATABASE_URL`, `CHECKPOINT_DB_PATH`, `CHROMA_PATH`, `UPLOAD_DIR` | no | `/data/...` in the Docker image |
| `CORS_ORIGINS` | no | the frontend origin |
| `TRUST_PROXY_HEADERS` | no | trust `X-Forwarded-For` (implied by `PROXY_SECRET`) |
| `ACCESS_TOKEN_EXPIRE_MINUTES` / `REFRESH_TOKEN_EXPIRE_DAYS` | no | 15 / 7 |
| `APPROVAL_EXPIRY_HOURS`, `RUN_TIMEOUT_MINUTES`, `MAINTENANCE_INTERVAL_SECONDS` | no | 24 / 30 / 60 |
| `MATCH_TOP_N`, `LLM_RATIONALE_TOP_N` | no | 20 / 10 |
| `GREENHOUSE_BOARDS`, `LEVER_SITES` | no | comma-separated company boards |
| `DISABLED_JOB_SOURCES` | no | `remoteok` |
| `DEFAULT_CANDIDATE_COUNTRY` | no | used when the resume has no country |
| `EXTENSION_PAIRING_CODE_MINUTES`, `APPLY_SESSION_MINUTES` | no | 10 / 30 |
| `SMTP_TIMEOUT_SECONDS`, `SMTP_ALLOW_PRIVATE_HOSTS` | no | 20 / false |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` | no | enable Connect Gmail (see DEPLOY.md) |
| `LOGIN_MAX_FAILURES`, `LOGIN_FAILURE_WINDOW_MINUTES` | no | 5 / 15 |

### Frontend

| Variable | Notes |
|---|---|
| `BACKEND_URL` | backend base URL (server-side only) |
| `BACKEND_PROXY_SECRET` | sent as `X-Relay-Proxy` |
| `COOKIE_SECURE` | `true` in production (default when `NODE_ENV=production`) |
| `TRUSTED_PROXY_COUNT` | which `X-Forwarded-For` entry is the client (1 on Vercel) |
| `NEXT_PUBLIC_ALLOW_INDEXING` | `true` to allow search engines |

## 5. Testing requirements

| Suite | Tool | Covers |
|---|---|---|
| Backend | pytest (`backend/tests`: unit, api, graph) | auth, resumes, agents with a fake LLM, approvals, extension API, answers, learned and personal answers, email apply, rate limits, proxy secret |
| Extension | node:test + jsdom (`extension/test`) | scanning, labels, custom dropdowns, filling, answer capture, personal answers, apply-email detection |
| Frontend | `tsc --noEmit`, ESLint, Prettier | types and lint |
| End to end | Chrome via CDP against a local stack and a mock job site (kept outside the repo) | pairing, open job, fill, learned answers, submit |

All suites must pass before deploying.
