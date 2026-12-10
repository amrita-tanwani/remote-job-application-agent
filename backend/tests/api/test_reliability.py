"""P1 reliability: runs, approvals, tokens, dedupe, limits, LLM fallback."""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from database.connection import SessionLocal
from database.models import AgentRun, Approval, Job, JobMatch, RefreshToken
from main import app
from services.llm import invoke_structured as REAL_INVOKE_STRUCTURED  # before conftest's fake is applied


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def _login(client, email, password="password123"):
    response = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()


def _now():
    from services.agent_run_repository import get_current_time
    return get_current_time()


# ----------------------------------------------------------------------
# Runs
# ----------------------------------------------------------------------

def test_restart_and_timeout_fail_running_runs(seeded):
    from services import maintenance

    with SessionLocal() as db:
        stale = AgentRun(user_id=seeded["user_id"], thread_id=str(uuid4()), workflow_mode="discover", status="running",
                         started_at=_now() - timedelta(hours=2))
        fresh = AgentRun(user_id=seeded["user_id"], thread_id=str(uuid4()), workflow_mode="discover", status="running",
                         started_at=_now())
        db.add_all([stale, fresh])
        db.commit()
        stale_id, fresh_id = stale.id, fresh.id

    maintenance.sweep()

    with SessionLocal() as db:
        assert db.get(AgentRun, stale_id).status == "failed"
        assert db.get(AgentRun, fresh_id).status == "running"

    maintenance.recover_after_restart()

    with SessionLocal() as db:
        run = db.get(AgentRun, fresh_id)
        assert run.status == "failed"
        assert "restart" in run.error


def test_only_one_run_starts(seeded):
    from services.agent_run_repository import create_agent_run_if_idle, fail_running_runs

    fail_running_runs("cleanup")
    first, busy = create_agent_run_if_idle(seeded["user_id"], str(uuid4()))
    second, active = create_agent_run_if_idle(seeded["user_id"], str(uuid4()))

    assert first and busy is None
    assert second is None and active.id == first
    fail_running_runs("cleanup")


# ----------------------------------------------------------------------
# Approvals
# ----------------------------------------------------------------------

def test_sweep_expires_approval_run_and_checkpoint(client, seeded):
    from agents.graph import job_application_graph
    from services import maintenance

    tokens = _login(client, seeded["email"])
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    prepared = client.post(f"/api/v1/matches/{seeded['match_id']}/prepare", headers=headers)
    approval_id = prepared.json()["approval_id"]

    with SessionLocal() as db:
        approval = db.get(Approval, approval_id)
        approval.expires_at = _now() - timedelta(minutes=1)
        thread_id = approval.thread_id
        db.commit()

    config = {"configurable": {"thread_id": thread_id}}
    assert job_application_graph.get_state(config).values

    result = maintenance.sweep()
    assert result["expired_approvals"] >= 1

    with SessionLocal() as db:
        assert db.get(Approval, approval_id).status == "expired"
        run = db.query(AgentRun).filter(AgentRun.thread_id == thread_id).one()
        assert run.status == "expired"

    assert not job_application_graph.get_state(config).values

    events = client.get("/api/v1/audit/events", headers=headers).json()["events"]
    assert any(e["event_type"] == "approval_expired" for e in events)


def test_concurrent_decision_is_refused(client, seeded, monkeypatch):
    from agents import runner

    tokens = _login(client, seeded["email"])
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}
    prepared = client.post(f"/api/v1/matches/{seeded['match_id']}/prepare", headers=headers)
    approval_id = prepared.json()["approval_id"]

    with SessionLocal() as db:
        thread_id = db.get(Approval, approval_id).thread_id

    # Simulate a first decision still in progress.
    lock = runner._resume_locks.setdefault(thread_id, __import__("threading").Lock())
    lock.acquire()
    try:
        response = client.post(
            f"/api/v1/approvals/{approval_id}/decision",
            json={"decision": "rejected"},
            headers=headers,
        )
        assert response.status_code == 409
        assert "already being processed" in response.json()["message"]
    finally:
        lock.release()
        runner._resume_locks.pop(thread_id, None)

    with SessionLocal() as db:
        assert db.get(Approval, approval_id).status == "pending"


# ----------------------------------------------------------------------
# Refresh tokens
# ----------------------------------------------------------------------

def test_refresh_token_reuse_revokes_family(client, seeded):
    from services import auth_service

    first = _login(client, seeded["email"])
    other_session = _login(client, seeded["email"])

    rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert rotated.status_code == 200
    current = rotated.json()["refresh_token"]

    # Immediate replay (two tabs racing): refused, nothing else revoked.
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": current}).status_code == 200

    # Replay after the grace window = stolen token: the whole family dies.
    second = _login(client, seeded["email"])
    rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": second["refresh_token"]})
    newest = rotated.json()["refresh_token"]

    hashed = auth_service.hash_refresh_token(second["refresh_token"])
    with SessionLocal() as db:
        record = db.query(RefreshToken).filter(RefreshToken.token_hash == hashed).one()
        record.revoked_at = _now() - timedelta(seconds=auth_service.REUSE_GRACE_SECONDS + 5)
        db.commit()

    assert client.post("/api/v1/auth/refresh", json={"refresh_token": second["refresh_token"]}).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": newest}).status_code == 401

    # A separate sign-in (another family) is untouched.
    assert client.post(
        "/api/v1/auth/refresh", json={"refresh_token": other_session["refresh_token"]}
    ).status_code == 200


def test_concurrent_rotation_issues_one_pair(seeded):
    from services.auth_service import issue_tokens, rotate_refresh_token, _claim

    tokens = issue_tokens(seeded["user_id"])
    from services.auth_service import hash_refresh_token

    with SessionLocal() as db:
        record = db.query(RefreshToken).filter(
            RefreshToken.token_hash == hash_refresh_token(tokens["refresh_token"])
        ).one()
        # Another request claims it between our read and our update.
        assert _claim(db, record.id, _now(), "rotated")
        db.commit()

    assert rotate_refresh_token(tokens["refresh_token"]) is None


# ----------------------------------------------------------------------
# Duplicate suggestions
# ----------------------------------------------------------------------

def test_same_job_from_another_board_reuses_match(seeded):
    from services.match_repository import get_decided_job_ids, save_match, set_match_status

    with SessionLocal() as db:
        original = db.get(Job, seeded["job_id"])
        original.content_hash = f"hash-{uuid4().hex}"
        copy = Job(source="other-board", source_job_id=uuid4().hex, title=original.title,
                   company=original.company, apply_url="https://other.example/1",
                   content_hash=original.content_hash)
        db.add(copy)
        db.commit()
        copy_id = copy.id

    set_match_status(seeded["match_id"], seeded["user_id"], "shortlisted")

    match_id = save_match(seeded["user_id"], copy_id, seeded["resume_id"], 50, "again")
    assert match_id == seeded["match_id"]

    with SessionLocal() as db:
        assert db.get(JobMatch, match_id).status == "shortlisted"

    set_match_status(seeded["match_id"], seeded["user_id"], "rejected")
    assert copy_id in get_decided_job_ids(seeded["user_id"])


def test_new_resume_keeps_match_and_shortlist(seeded):
    from database.models import Resume
    from services.match_repository import save_match, set_match_status

    set_match_status(seeded["match_id"], seeded["user_id"], "shortlisted")

    with SessionLocal() as db:
        resume = Resume(user_id=seeded["user_id"], file_path="new.pdf", raw_text="x",
                        parsed_json={}, is_active=True)
        db.add(resume)
        db.commit()
        new_resume = resume.id

    match_id = save_match(seeded["user_id"], seeded["job_id"], new_resume, 90, "better")

    assert match_id == seeded["match_id"]
    with SessionLocal() as db:
        match = db.get(JobMatch, match_id)
        assert match.status == "shortlisted"
        assert match.resume_id == new_resume
        assert match.score == 90
        assert db.query(JobMatch).filter(
            JobMatch.user_id == seeded["user_id"], JobMatch.job_id == seeded["job_id"]
        ).count() == 1


# ----------------------------------------------------------------------
# Size limits
# ----------------------------------------------------------------------

def test_body_size_limits(client, seeded):
    tokens = _login(client, seeded["email"])
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    big_json = client.put(
        "/api/v1/preferences",
        content=b'{"titles": ["' + b"a" * (1024 * 1024 + 10) + b'"]}',
        headers={**headers, "Content-Type": "application/json"},
    )
    assert big_json.status_code == 413

    big_file = client.post(
        "/api/v1/resumes",
        files={"file": ("cv.pdf", b"%PDF-" + b"0" * (6 * 1024 * 1024 + 10), "application/pdf")},
        headers=headers,
    )
    assert big_file.status_code == 413


def test_docx_zip_bomb_is_rejected(tmp_path):
    import zipfile

    from services.resume_parser import extract_resume_text

    path = tmp_path / "bomb.docx"
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", b"0" * (40 * 1024 * 1024))

    with pytest.raises(ValueError, match="too large|malformed"):
        extract_resume_text(str(path))


def test_profile_fields_are_trimmed_and_edits_capped():
    from pydantic import ValidationError

    from schemas.resume import MAX_ITEMS, MAX_ITEM_TEXT, ResumeData, ResumeUpdate

    data = ResumeData(skills=["x" * 5000] * 500, name="n" * 1000)
    assert len(data.skills) == MAX_ITEMS
    assert len(data.skills[0]) == MAX_ITEM_TEXT
    assert len(data.name) == 300

    with pytest.raises(ValidationError):
        ResumeUpdate(parsed_data={"summary": "s" * 50_000, "skills": ["y" * 400] * 200})


# ----------------------------------------------------------------------
# LLM
# ----------------------------------------------------------------------

def test_provider_errors_do_not_fall_back(monkeypatch):
    import httpx
    import openai

    from services import llm as llm_module
    from schemas.resume import ResumeData

    calls = {"structured": 0, "json": 0}

    class Boom:
        def invoke(self, *_):
            calls["structured"] += 1
            raise openai.APITimeoutError(request=httpx.Request("POST", "http://x"))

    class JsonMode:
        def invoke(self, *_):
            calls["json"] += 1
            raise AssertionError("must not fall back")

    class FakeLLM:
        def with_structured_output(self, *a, **k):
            return Boom()

        def bind(self, **k):
            return JsonMode()

    monkeypatch.setattr(llm_module, "llm", FakeLLM())

    with pytest.raises(llm_module.LLMError):
        REAL_INVOKE_STRUCTURED(ResumeData, "s", "u")

    assert calls == {"structured": 1, "json": 0}


def test_job_search_list_excludes_application_drafts(client, seeded):
    from services.agent_run_repository import create_agent_run, fail_running_runs

    tokens = _login(client, seeded["email"])
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    search_id = create_agent_run(seeded["user_id"], str(uuid4()), "discover")
    fail_running_runs("test cleanup")
    client.post(f"/api/v1/matches/{seeded['match_id']}/prepare", headers=headers)

    searches = client.get("/api/v1/agent/runs?mode=discover", headers=headers).json()["runs"]
    drafts = client.get("/api/v1/agent/runs?mode=prepare", headers=headers).json()["runs"]
    everything = client.get("/api/v1/agent/runs", headers=headers).json()["runs"]

    assert [r["run_id"] for r in searches] == [search_id]
    assert {r["workflow_mode"] for r in searches} == {"discover"}
    assert len(drafts) == 1 and drafts[0]["workflow_mode"] == "prepare"
    assert len(everything) == 2

    assert client.get("/api/v1/agent/runs?mode=other", headers=headers).status_code == 422


def test_timeout_sweep_and_active_check_ignore_drafts(seeded):
    from services import maintenance
    from services.agent_run_repository import get_active_run

    with SessionLocal() as db:
        # A draft made yesterday, being resumed right now after approval.
        draft = AgentRun(user_id=seeded["user_id"], thread_id=str(uuid4()),
                         workflow_mode="prepare", status="running",
                         started_at=_now() - timedelta(days=1))
        db.add(draft)
        db.commit()
        draft_id = draft.id

    maintenance.sweep()

    with SessionLocal() as db:
        assert db.get(AgentRun, draft_id).status == "running"

    # A draft in progress never blocks a new job search.
    assert get_active_run(seeded["user_id"]) is None

    with SessionLocal() as db:
        db.get(AgentRun, draft_id).status = "completed"
        db.commit()


# ----------------------------------------------------------------------
# Public API behind the frontend (PROXY_SECRET)
# ----------------------------------------------------------------------

def test_proxy_secret_only_lets_the_frontend_in(client, seeded, monkeypatch):
    from core import middleware
    from core.config import settings

    secret = "s3cret-from-vercel-" + "x7Kq9Zp2Lm4Rt8Vw"
    monkeypatch.setattr(settings, "PROXY_SECRET", secret)
    body = {"email": "nobody@example.com", "password": "wrong-password"}

    # Health checks stay open (Railway calls them).
    assert client.get("/api/v1/health").status_code == 200

    # Anyone else is refused before anything runs, docs included.
    for headers in ({}, {"X-Relay-Proxy": "guess"}, {"X-Relay-Proxy": secret[:-1]}):
        refused = client.post("/api/v1/auth/login", json=body, headers=headers)
        assert refused.status_code == 403 and refused.json()["code"] == "forbidden"
    assert client.get("/openapi.json").status_code == 403

    # The frontend gets through (wrong password -> 401 from the real route).
    passed = client.post("/api/v1/auth/login", json=body, headers={"X-Relay-Proxy": secret})
    assert passed.status_code == 401

    # And its X-Forwarded-For is trusted for per-user rate limits.
    monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", False)
    request = type("R", (), {"headers": {"X-Forwarded-For": "203.0.113.9"}, "client": type("C", (), {"host": "10.1.1.1"})()})()
    assert middleware.client_ip(request) == "203.0.113.9"


def test_weak_proxy_secret_is_rejected():
    from pydantic import ValidationError

    from core.config import Settings

    with pytest.raises(ValidationError):
        Settings(PROXY_SECRET="short")
    assert Settings(PROXY_SECRET="").PROXY_SECRET is None
