"""Browser extension: pairing, scoped token, one armed application."""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from database.connection import SessionLocal
from database.models import ApplySession, AuditEvent, ExtensionPairingCode, Resume
from main import app
from services import extension_service


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def _login(client, seeded):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": seeded["email"], "password": "password123"},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _prepared_application(client, seeded, headers, tmp_path) -> int:
    """Run prepare + approve so there is one "prepared" application."""

    resume_path = tmp_path / "cv.pdf"
    resume_path.write_bytes(b"%PDF-1.4 test resume")

    with SessionLocal() as db:
        db.execute(
            update(Resume)
            .where(Resume.id == seeded["resume_id"])
            .values(file_path=str(resume_path))
        )
        db.commit()

    prepared = client.post(f"/api/v1/matches/{seeded['match_id']}/prepare", headers=headers)
    assert prepared.status_code == 200, prepared.text
    body = prepared.json()

    decision = client.post(
        f"/api/v1/approvals/{body['approval_id']}/decision",
        json={
            "decision": "approved",
            "edited_draft": {
                "answers": {q: "Two weeks" for q in body["review"]["missing_information"]}
            },
        },
        headers=headers,
    )
    assert decision.status_code == 200, decision.text

    applications = client.get("/api/v1/applications", headers=headers).json()["applications"]
    return applications[0]["id"]


def _pair(client, headers) -> dict:
    code = client.post("/api/v1/extension/pairing-codes", headers=headers)
    assert code.status_code == 201, code.text

    # Users may type it lowercase and without the dash.
    typed = code.json()["code"].replace("-", "").lower()
    paired = client.post("/api/v1/extension/client/pair", json={"code": typed})
    assert paired.status_code == 200, paired.text

    token = paired.json()["token"]
    assert token.startswith("rxt_")
    return {"Authorization": f"Bearer {token}"}


def test_pairing_code_is_single_use_and_expires(client, seeded):
    headers = _login(client, seeded)

    code = client.post("/api/v1/extension/pairing-codes", headers=headers).json()["code"]
    assert client.post("/api/v1/extension/client/pair", json={"code": code}).status_code == 200
    reused = client.post("/api/v1/extension/client/pair", json={"code": code})
    assert reused.status_code == 400

    # A new code invalidates the older unused one.
    first = client.post("/api/v1/extension/pairing-codes", headers=headers).json()["code"]
    second = client.post("/api/v1/extension/pairing-codes", headers=headers).json()["code"]
    assert client.post("/api/v1/extension/client/pair", json={"code": first}).status_code == 400

    # Expired codes don't pair.
    with SessionLocal() as db:
        db.execute(
            update(ExtensionPairingCode)
            .where(ExtensionPairingCode.used_at.is_(None))
            .values(expires_at=extension_service.now() - timedelta(seconds=1))
        )
        db.commit()
    assert client.post("/api/v1/extension/client/pair", json={"code": second}).status_code == 400

    assert client.post(
        "/api/v1/extension/client/pair", json={"code": "WRONG-CODE"}
    ).status_code == 400


def test_extension_token_is_scoped_and_revocable(client, seeded):
    headers = _login(client, seeded)
    ext = _pair(client, headers)

    me = client.get("/api/v1/extension/client/me", headers=ext)
    assert me.status_code == 200
    assert me.json()["email"] == seeded["email"]

    # The extension token is not an app token.
    assert client.get("/api/v1/matches", headers=ext).status_code == 401
    assert client.get("/api/v1/users/me", headers=ext).status_code == 401

    # An app token is not an extension token.
    assert client.get("/api/v1/extension/client/me", headers=headers).status_code == 401

    connections = client.get("/api/v1/extension/connections", headers=headers).json()
    assert len(connections["connections"]) >= 1
    connection_id = connections["connections"][0]["id"]

    revoked = client.delete(f"/api/v1/extension/connections/{connection_id}", headers=headers)
    assert revoked.status_code == 200
    assert client.get("/api/v1/extension/client/me", headers=ext).status_code == 401


def test_only_the_armed_application_is_readable(client, seeded, tmp_path):
    headers = _login(client, seeded)
    application_id = _prepared_application(client, seeded, headers, tmp_path)
    ext = _pair(client, headers)

    # Nothing armed yet: the extension sees nothing.
    assert client.get("/api/v1/extension/client/session", headers=ext).json() == {"session": None}

    armed = client.post(f"/api/v1/applications/{application_id}/apply-session", headers=headers)
    assert armed.status_code == 201, armed.text
    session_id = armed.json()["session_id"]
    assert armed.json()["apply_url"] == "https://jobs.example.com/apply/1"

    active = client.get("/api/v1/extension/client/session", headers=ext).json()["session"]
    assert active["session_id"] == session_id
    assert active["company"] == "Example Co"

    kit = client.get(f"/api/v1/extension/client/sessions/{session_id}/kit", headers=ext)
    assert kit.status_code == 200, kit.text
    kit = kit.json()
    assert kit["candidate"]["first_name"] == "Test"
    assert kit["candidate"]["last_name"] == "Candidate"
    assert kit["candidate"]["email"] == seeded["email"]
    assert kit["cover_note"]
    assert kit["answers"] and all(a["answer"] for a in kit["answers"])
    assert kit["resume"]["available"] is True

    resume = client.get(f"/api/v1/extension/client/sessions/{session_id}/resume", headers=ext)
    assert resume.status_code == 200
    assert resume.content.startswith(b"%PDF")
    assert resume.headers["cache-control"] == "no-store"
    assert "Test_Candidate_Resume.pdf" in resume.headers["content-disposition"]

    # Another user's extension can't read it, even with the session id.
    other = client.post(
        "/api/v1/auth/register", json={"email": "other-ext@example.com", "password": "password123"}
    )
    assert other.status_code == 201
    other_login = client.post(
        "/api/v1/auth/login", json={"email": "other-ext@example.com", "password": "password123"}
    ).json()
    other_ext = _pair(client, {"Authorization": f"Bearer {other_login['access_token']}"})
    assert client.get(
        f"/api/v1/extension/client/sessions/{session_id}/kit", headers=other_ext
    ).status_code == 404
    assert client.post(
        f"/api/v1/applications/{application_id}/apply-session",
        headers={"Authorization": f"Bearer {other_login['access_token']}"},
    ).status_code == 404

    # Arming again replaces the earlier session.
    rearmed = client.post(f"/api/v1/applications/{application_id}/apply-session", headers=headers)
    new_session_id = rearmed.json()["session_id"]
    assert client.get(
        f"/api/v1/extension/client/sessions/{session_id}/kit", headers=ext
    ).status_code == 404

    # Expired sessions are closed.
    with SessionLocal() as db:
        db.execute(
            update(ApplySession)
            .where(ApplySession.public_id == new_session_id)
            .values(expires_at=extension_service.now() - timedelta(seconds=1))
        )
        db.commit()
    assert client.get(
        f"/api/v1/extension/client/sessions/{new_session_id}/kit", headers=ext
    ).status_code == 404
    assert client.get("/api/v1/extension/client/session", headers=ext).json() == {"session": None}

    # Submitted from the extension: the application is marked and the
    # session ends.
    session_id = client.post(
        f"/api/v1/applications/{application_id}/apply-session", headers=headers
    ).json()["session_id"]
    submitted = client.post(
        f"/api/v1/extension/client/sessions/{session_id}/submitted",
        json={"page_host": "jobs.example.com"},
        headers=ext,
    )
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["status"] == "submitted"

    detail = client.get(f"/api/v1/applications/{application_id}", headers=headers).json()
    assert detail["application"]["status"] == "submitted"
    assert client.get(
        f"/api/v1/extension/client/sessions/{session_id}/kit", headers=ext
    ).status_code == 404

    with SessionLocal() as db:
        event = db.scalars(
            select(AuditEvent).where(
                AuditEvent.user_id == seeded["user_id"],
                AuditEvent.event_type == "application_submitted",
            )
        ).first()
        assert event is not None

    # A submitted application can't be armed again.
    assert client.post(
        f"/api/v1/applications/{application_id}/apply-session", headers=headers
    ).status_code == 409
    assert client.post(
        f"/api/v1/applications/{application_id}/mark-submitted", headers=headers
    ).status_code == 409


def test_mark_submitted_in_app_ends_session(client, seeded, tmp_path):
    headers = _login(client, seeded)
    application_id = _prepared_application(client, seeded, headers, tmp_path)
    ext = _pair(client, headers)

    session_id = client.post(
        f"/api/v1/applications/{application_id}/apply-session", headers=headers
    ).json()["session_id"]

    marked = client.post(f"/api/v1/applications/{application_id}/mark-submitted", headers=headers)
    assert marked.status_code == 200

    assert client.get("/api/v1/extension/client/session", headers=ext).json() == {"session": None}

    with SessionLocal() as db:
        ended = db.scalar(select(ApplySession).where(ApplySession.public_id == session_id))
        assert ended.end_reason == "submitted"


def test_cancel_and_delete_account_clean_up(client, seeded, tmp_path):
    headers = _login(client, seeded)
    application_id = _prepared_application(client, seeded, headers, tmp_path)
    ext = _pair(client, headers)

    session_id = client.post(
        f"/api/v1/applications/{application_id}/apply-session", headers=headers
    ).json()["session_id"]
    assert client.post(
        f"/api/v1/extension/client/sessions/{session_id}/cancel", headers=ext
    ).status_code == 200
    assert client.get("/api/v1/extension/client/session", headers=ext).json() == {"session": None}

    client.post(f"/api/v1/applications/{application_id}/apply-session", headers=headers)

    deleted = client.request(
        "DELETE", "/api/v1/users/me", json={"password": "password123"}, headers=headers
    )
    assert deleted.status_code == 200, deleted.text
    assert client.get("/api/v1/extension/client/me", headers=ext).status_code == 401

    with SessionLocal() as db:
        assert db.scalars(
            select(ApplySession).where(ApplySession.user_id == seeded["user_id"])
        ).first() is None
