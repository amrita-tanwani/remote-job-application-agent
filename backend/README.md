# AI Remote Job Application Agent (Backend)

FastAPI + LangGraph backend: upload a resume, let AI agents find and rank
remote jobs, review each drafted application, and approve it before anything
is sent. Every step is stored in an audit log.

**LLM:** DeepSeek V4.1 Flash on DeepInfra (OpenAI-compatible API), set in `.env`.

## Setup

All backend commands run from the `backend/` folder (the Next.js app lives
in `../frontend/`).

```powershell
cd backend
uv sync
copy .env.example .env   # then fill in API_KEY and JWT_SECRET_KEY
uv run alembic upgrade head
uv run fastapi dev main.py
```

Open the API docs at http://127.0.0.1:8000/docs.

Check the LLM connection on its own:

```powershell
uv run python -m scripts.check_llm
```

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `API_KEY` | required | DeepInfra API key |
| `API_BASE_URL` | `https://api.deepinfra.com/v1/openai` | OpenAI-compatible endpoint |
| `MODEL_NAME` | `deepseek-ai/DeepSeek-V4.1-Flash` | Model for parsing, scoring and drafting |
| `JWT_SECRET_KEY` | required (32+ chars) | Signs access tokens. The `.env.example` placeholder is rejected at startup |
| `DATABASE_URL` | `sqlite:///./job_agent.db` | App database |
| `CHECKPOINT_DB_PATH` | `./checkpoints.db` | LangGraph checkpoints (pending approvals) |
| `CHROMA_PATH` | `./chroma_db` | Job embeddings |
| `APPROVAL_EXPIRY_HOURS` | `24` | Pending approvals expire after this |
| `MATCH_TOP_N` / `LLM_RATIONALE_TOP_N` | `20` / `10` | Matches kept / matches scored by the LLM |
| `DEFAULT_CANDIDATE_COUNTRY` | none | Used when the resume has no country |
| `GREENHOUSE_BOARDS`, `LEVER_SITES` | empty | Extra company boards, comma separated |
| `TRUST_PROXY_HEADERS` | `false` | Rate-limit by `X-Forwarded-For` (enable behind the Next.js frontend) |
| `LOGIN_MAX_FAILURES` / `LOGIN_FAILURE_WINDOW_MINUTES` | `5` / `15` | Lock an account's sign-in after this many wrong passwords in the window (429) |
| `RUN_TIMEOUT_MINUTES` | `30` | A run still running after this long is marked failed |
| `MAINTENANCE_INTERVAL_SECONDS` | `60` | Background sweep: expires approvals (and deletes their paused workflow), fails stale runs, trims caches |
| `MATCHING_LLM_BUDGET_SECONDS` | `180` | Total time for AI scoring in one search; unscored jobs keep the heuristic score |

See `.env.example` for the full list.

## How it works

```
POST /resumes ──> resume parsed by the LLM (review/fix with PATCH /resumes/{id})
PUT /preferences
POST /agent/runs ──> supervisor ─> resume_agent ─> discovery_agent ─> matching_agent
                     (returns run_id at once; follow GET /agent/runs/{id}/events;
                      GET /agent/runs lists recent runs)
GET /matches ──> score, reason, matched skills, gaps
PATCH /matches/{id} ──> shortlist or dismiss (dismissed jobs are not suggested again)
POST /matches/{id}/prepare ──> preparation_agent ─> apply_agent ── pauses (interrupt)
                                                        │
POST /approvals/{id}/decision  approve / edit / reject ─┘
    approved + all questions answered ─> application saved as "prepared"
    (assisted mode: open apply_url and paste the approved text, then
     POST /applications/{id}/mark-submitted)
```

* **Supervisor** (`agents/supervisor.py`) routes by `workflow_mode` and audits
  every step. The order of steps is fixed in code, not left to a prompt.
* **Discovery** fetches Himalayas, Remotive, Arbeitnow and Jobicy (RemoteOK is off: it asks
  applicants for a paid plan; see `DISABLED_JOB_SOURCES`)
  (plus optional Greenhouse/Lever boards) in parallel. Responses are cached and
  rate limited. Jobs are normalized and deduplicated, then filtered by title,
  seniority, excluded companies and remote eligibility for your country.
* **Matching** first ranks every job with embedding similarity, skill overlap
  and title fit. It then asks the LLM for a 0-100 score, matched skills, gaps
  and a one-paragraph reason for the top N. Jobs you rejected or applied to
  are not suggested again.
* **Preparation** drafts a cover note and answers to common screening
  questions using only facts from your resume. Anything it cannot answer
  (salary, notice period, ...) is left empty and listed in
  `missing_information`.
* **Approval gate**: `submit_application` calls `interrupt()`. An application
  row can only be created from an approval whose status is `approved`; this is
  enforced in the repository, not in a prompt. Approving with unanswered
  questions asks again, and expired approvals are never submitted. There is
  one application per job and a daily cap from preferences.

## Tests

```powershell
uv run pytest
```

Tests use a temporary database and fake LLM/embeddings (no network). The graph
tests prove that nothing is saved without an approval. They also cover
rejection, expiry, edits, duplicates and the daily cap.

## Not in v1

Playwright auto-submit (APPLY-2), scheduled daily discovery (DISC-4) and
timezone/salary filtering of jobs. Automation of LinkedIn, Indeed and similar
sites is excluded on purpose.
