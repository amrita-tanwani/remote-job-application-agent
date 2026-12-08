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
