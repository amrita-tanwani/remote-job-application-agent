from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def _register_and_login(client, email=None, password="password123"):
    email = email or f"{uuid4().hex[:10]}@example.com"

    response = client.post(
        "/api/v1/auth/register", json={"email": email, "password": password}
    )
    assert response.status_code == 201, response.text

    response = client.post(
        "/api/v1/auth/login", json={"email": email, "password": password}
    )
    assert response.status_code == 200, response.text

    tokens = response.json()
    return {"Authorization": f"Bearer {tokens['access_token']}"}, tokens


def _login_seeded(client, seeded):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": seeded["email"], "password": "password123"},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_health_and_ready(client):
    assert client.get("/api/v1/health").status_code == 200
    response = client.get("/api/v1/ready")
    assert response.status_code == 200, response.text
    assert response.headers.get("X-Request-ID")


def test_auth_flow(client):
    headers, tokens = _register_and_login(client)

    me = client.get("/api/v1/users/me", headers=headers)
    assert me.status_code == 200

    refreshed = client.post(
        "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
    )
    assert refreshed.status_code == 200

    # Refresh tokens rotate: the old one is now revoked.
    reused = client.post(
        "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
    )
    assert reused.status_code == 401
    assert reused.json()["code"] == "unauthorized"
    assert "request_id" in reused.json()


def test_protected_routes_need_token(client):
    assert client.get("/api/v1/matches").status_code in (401, 403)


def test_preferences_round_trip(client):
    headers, _ = _register_and_login(client)

    body = {"titles": ["Backend Developer"], "seniority": "junior", "daily_cap": 3}
    assert client.put("/api/v1/preferences", json=body, headers=headers).status_code == 200

    saved = client.get("/api/v1/preferences", headers=headers).json()
    assert saved["titles"] == ["Backend Developer"]
    assert saved["daily_cap"] == 3


def test_prepare_then_approve_via_api(client, seeded):
    headers = _login_seeded(client, seeded)

    prepared = client.post(f"/api/v1/matches/{seeded['match_id']}/prepare", headers=headers)
    assert prepared.status_code == 200, prepared.text
    body = prepared.json()
    assert body["status"] == "waiting_for_approval"
    approval_id = body["approval_id"]
    missing = body["review"]["missing_information"]

    # Preparing again returns the same pending approval instead of a new one.
    again = client.post(f"/api/v1/matches/{seeded['match_id']}/prepare", headers=headers)
    assert again.json()["approval_id"] == approval_id

    listed = client.get("/api/v1/approvals?status=pending", headers=headers).json()
    assert [a["approval_id"] for a in listed["approvals"]] == [approval_id]

    # Another user cannot see or decide it.
    other_headers, _ = _register_and_login(client)
    assert client.get(f"/api/v1/approvals/{approval_id}", headers=other_headers).status_code == 404
    assert client.post(
        f"/api/v1/approvals/{approval_id}/decision",
        json={"decision": "approved"},
        headers=other_headers,
    ).status_code == 404

    decision = client.post(
        f"/api/v1/approvals/{approval_id}/decision",
        json={
            "decision": "approved",
            "edited_draft": {"answers": {q: "My answer" for q in missing}},
        },
        headers={**headers, "Idempotency-Key": "abc-123"},
    )
    assert decision.status_code == 200, decision.text
    assert decision.json()["final_status"] == "prepared"

    # Same Idempotency-Key -> same response, no second processing.
    repeat = client.post(
        f"/api/v1/approvals/{approval_id}/decision",
        json={"decision": "approved"},
        headers={**headers, "Idempotency-Key": "abc-123"},
    )
    assert repeat.json() == decision.json()

    applications = client.get("/api/v1/applications", headers=headers).json()["applications"]
    assert len(applications) == 1
    assert applications[0]["status"] == "prepared"

    detail = client.get(f"/api/v1/applications/{applications[0]['id']}", headers=headers).json()
    assert detail["application"]["payload"]["answers"]

    marked = client.post(
        f"/api/v1/applications/{applications[0]['id']}/mark-submitted", headers=headers
    )
    assert marked.json()["status"] == "submitted"

    events = client.get("/api/v1/audit/events", headers=headers).json()["events"]
    types = {event["event_type"] for event in events}
    assert {"approval_requested", "approval_decision_processed", "workflow_completed"} <= types

    csv_export = client.get("/api/v1/audit/events?format=csv", headers=headers)
    assert csv_export.headers["content-type"].startswith("text/csv")


def test_delete_my_data(client, seeded):
    headers = _login_seeded(client, seeded)

    response = client.delete("/api/v1/users/me/data", headers=headers)
    assert response.status_code == 200
    assert response.json()["deleted"]["resumes"] == 1
    assert client.get("/api/v1/matches", headers=headers).json()["total"] == 0


def test_runs_list_and_match_status(client, seeded):
    headers = _login_seeded(client, seeded)

    runs = client.get("/api/v1/agent/runs", headers=headers)
    assert runs.status_code == 200, runs.text
    assert isinstance(runs.json()["runs"], list)

    match_id = seeded["match_id"]

    response = client.patch(
        f"/api/v1/matches/{match_id}", json={"status": "shortlisted"}, headers=headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "shortlisted"

    bad = client.patch(
        f"/api/v1/matches/{match_id}", json={"status": "applied"}, headers=headers
    )
    assert bad.status_code == 422

    missing = client.patch(
        "/api/v1/matches/999999", json={"status": "rejected"}, headers=headers
    )
    assert missing.status_code == 404


def test_rate_limit_key_uses_forwarded_for_when_trusted(monkeypatch):
    from starlette.requests import Request

    from core import middleware
    from core.config import settings

    scope = {
        "type": "http",
        "headers": [(b"x-forwarded-for", b"203.0.113.7, 10.0.0.1")],
        "client": ("10.0.0.1", 1234),
    }
    request = Request(scope)

    monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", False)
    assert middleware.client_ip(request) == "10.0.0.1"

    monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", True)
    assert middleware.client_ip(request) == "203.0.113.7"


def test_login_locks_account_after_repeated_failures(client, monkeypatch):
    from core.config import settings
    from services import login_throttle

    login_throttle.reset()
    monkeypatch.setattr(settings, "LOGIN_MAX_FAILURES", 3)

    email = f"{uuid4().hex[:10]}@example.com"
    client.post("/api/v1/auth/register", json={"email": email, "password": "password123"})

    for _ in range(3):
        wrong = client.post("/api/v1/auth/login", json={"email": email, "password": "wrong-pass"})
        assert wrong.status_code == 401

    # Locked, even with the right password and a different client IP.
    locked = client.post(
        "/api/v1/auth/login",
        json={"email": email.upper(), "password": "password123"},
        headers={"X-Forwarded-For": "198.51.100.9"},
    )
    assert locked.status_code == 429
    assert int(locked.headers["Retry-After"]) > 0

    login_throttle.reset()
    assert client.post(
        "/api/v1/auth/login", json={"email": email, "password": "password123"}
    ).status_code == 200


def test_delete_data_clears_preferences_checkpoints_and_audit_content(client, seeded):
    from agents.graph import job_application_graph
    from database.connection import SessionLocal
    from database.models import Approval, AuditEvent

    headers = _login_seeded(client, seeded)

    prepared = client.post(f"/api/v1/matches/{seeded['match_id']}/prepare", headers=headers)
    approval_id = prepared.json()["approval_id"]
    missing = prepared.json()["review"]["missing_information"]
    client.post(
        f"/api/v1/approvals/{approval_id}/decision",
        json={"decision": "approved", "edited_draft": {"answers": {q: "Secret answer" for q in missing}}},
        headers=headers,
    )

    with SessionLocal() as db:
        thread_id = db.get(Approval, approval_id).thread_id
    config = {"configurable": {"thread_id": thread_id}}
    assert job_application_graph.get_state(config).values

    response = client.delete("/api/v1/users/me/data", headers=headers)
    assert response.status_code == 200, response.text
    deleted = response.json()["deleted"]
    assert deleted["preferences"] == 1
    assert deleted["checkpoints"] >= 1

    assert client.get("/api/v1/preferences", headers=headers).status_code == 404
    assert not job_application_graph.get_state(config).values

    with SessionLocal() as db:
        details = [
            str(e.detail_json)
            for e in db.query(AuditEvent).filter(AuditEvent.user_id == seeded["user_id"])
        ]
    assert details, "audit events are kept"
    assert not any("Secret answer" in d or "Dear Hiring Team" in d for d in details)


def test_delete_account(client, seeded):
    from database.connection import SessionLocal
    from database.models import AuditEvent, User

    headers = _login_seeded(client, seeded)
    client.post(f"/api/v1/matches/{seeded['match_id']}/prepare", headers=headers)

    wrong = client.request(
        "DELETE", "/api/v1/users/me", json={"password": "not-it"}, headers=headers
    )
    assert wrong.status_code == 403

    response = client.request(
        "DELETE", "/api/v1/users/me", json={"password": "password123"}, headers=headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["deleted"]["account"] == 1

    with SessionLocal() as db:
        assert db.get(User, seeded["user_id"]) is None
        assert db.query(AuditEvent).filter(AuditEvent.user_id == seeded["user_id"]).count() == 0

    assert client.get("/api/v1/users/me", headers=headers).status_code == 401
    assert client.post(
        "/api/v1/auth/login", json={"email": seeded["email"], "password": "password123"}
    ).status_code == 401


def test_placeholder_jwt_secret_is_rejected():
    import pytest
    from pydantic import ValidationError

    from core.config import Settings

    with pytest.raises(ValidationError):
        Settings(
            API_KEY="x",
            JWT_SECRET_KEY="change-me-to-a-long-random-string-of-at-least-32-chars",
        )
    with pytest.raises(ValidationError):
        Settings(API_KEY="x", JWT_SECRET_KEY="a" * 40)


def test_audit_detail_is_scrubbed():
    from services.audit_repository import scrub

    cleaned = scrub({"approval_id": 1, "result": {"payload": {"cover_note": "hi"}, "status": "prepared"}})
    assert cleaned == {"approval_id": 1, "result": {"payload": "[redacted]", "status": "prepared"}}


def test_pdf_page_cap(tmp_path):
    import pytest
    from pypdf import PdfWriter

    from services.resume_parser import MAX_PDF_PAGES, extract_resume_text

    writer = PdfWriter()
    for _ in range(MAX_PDF_PAGES + 1):
        writer.add_blank_page(width=200, height=200)
    path = tmp_path / "long.pdf"
    with open(path, "wb") as fh:
        writer.write(fh)

    with pytest.raises(ValueError, match="pages"):
        extract_resume_text(str(path))
