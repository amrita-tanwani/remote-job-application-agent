"""Connect Gmail (OAuth) and sending through the Gmail API instead of SMTP."""

from email import message_from_bytes, policy
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from database.connection import SessionLocal
from database.models import MailSettings
from main import app
from services import gmail_api, mail_service
from tests.api.test_extension import _login


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


class FakeResponse:
    def __init__(self, status_code, payload=None, text=""):
        self.status_code = status_code
        self._payload = payload
        self.text = text

    def json(self):
        if self._payload is None:
            raise ValueError("no json")
        return self._payload


class FakeGoogle:
    def __init__(self):
        self.scope = f"openid email {gmail_api.SEND_SCOPE}"
        self.refresh_ok = True
        self.send_status = 200
        self.sent = []
        self.revoked = []
        self.token_requests = []

    def post(self, url, data=None, headers=None, timeout=None):
        if url == gmail_api.TOKEN_URL:
            self.token_requests.append(dict(data))
            if data["grant_type"] == "authorization_code":
                if data["code"] != "good-code":
                    return FakeResponse(400, {"error": "invalid_grant"})
                return FakeResponse(200, {
                    "access_token": "at-1", "refresh_token": "rt-secret", "scope": self.scope,
                })
            if not self.refresh_ok or data["refresh_token"] != "rt-secret":
                return FakeResponse(400, {"error": "invalid_grant"})
            return FakeResponse(200, {"access_token": "at-2", "scope": self.scope})
        if url == gmail_api.SEND_URL:
            assert headers["Authorization"] == "Bearer at-2"
            assert headers["Content-Type"] == "message/rfc822"
            if self.send_status != 200:
                return FakeResponse(self.send_status, {"error": {}}, "error")
            self.sent.append(message_from_bytes(data, policy=policy.default))
            return FakeResponse(200, {"id": "gmail-id-1"})
        if url == gmail_api.REVOKE_URL:
            self.revoked.append(data["token"])
            return FakeResponse(200, {})
        raise AssertionError(f"unexpected POST {url}")

    def get(self, url, headers=None, timeout=None):
        assert url == gmail_api.USERINFO_URL and headers["Authorization"] == "Bearer at-1"
        return FakeResponse(200, {"email": "Me@Gmail.com", "email_verified": True})


@pytest.fixture
def google(monkeypatch):
    fake = FakeGoogle()
    monkeypatch.setattr(gmail_api.requests, "post", fake.post)
    monkeypatch.setattr(gmail_api.requests, "get", fake.get)
    monkeypatch.setattr(gmail_api.settings, "GOOGLE_OAUTH_CLIENT_ID", "client-id")
    monkeypatch.setattr(gmail_api.settings, "GOOGLE_OAUTH_CLIENT_SECRET", "client-secret")
    monkeypatch.setattr(
        gmail_api.settings, "GOOGLE_OAUTH_REDIRECT_URI", "https://app.example.com/api/mail/google/callback"
    )
    return fake


def _start(client, headers, name="Test Person"):
    started = client.post("/api/v1/mail/google/start", json={"from_name": name}, headers=headers)
    assert started.status_code == 200, started.text
    query = parse_qs(urlparse(started.json()["url"]).query)
    assert query["redirect_uri"] == ["https://app.example.com/api/mail/google/callback"]
    assert gmail_api.SEND_SCOPE in query["scope"][0].split()
    assert query["access_type"] == ["offline"]
    return query["state"][0]


def test_gmail_not_offered_without_oauth_client(client, seeded, monkeypatch):
    monkeypatch.setattr(gmail_api.settings, "GOOGLE_OAUTH_CLIENT_ID", None)
    headers = _login(client, seeded)
    assert client.get("/api/v1/mail/options", headers=headers).json() == {"gmail_api": False}
    refused = client.post("/api/v1/mail/google/start", json={}, headers=headers)
    assert refused.status_code == 400 and "SMTP" in refused.json()["message"]


def test_connect_gmail_then_test_send_and_remove(client, seeded, google):
    headers = _login(client, seeded)
    client.delete("/api/v1/mail/settings", headers=headers)
    assert client.get("/api/v1/mail/options", headers=headers).json() == {"gmail_api": True}

    state = _start(client, headers)

    # A bad code or a state for another account is refused.
    bad = client.post("/api/v1/mail/google/connect", json={"code": "nope", "state": state}, headers=headers)
    assert bad.status_code == 400 and "Connect Gmail again" in bad.json()["message"]
    other_state = gmail_api.start_url(seeded["user_id"] + 999).split("state=")[1]
    other = client.post(
        "/api/v1/mail/google/connect", json={"code": "good-code", "state": other_state}, headers=headers
    )
    assert other.status_code == 400 and "another account" in other.json()["message"]

    connected = client.post(
        "/api/v1/mail/google/connect", json={"code": "good-code", "state": state}, headers=headers
    )
    assert connected.status_code == 200, connected.text
    view = connected.json()["settings"]
    assert view["provider"] == "gmail_api" and view["from_email"] == "me@gmail.com"
    assert view["from_name"] == "Test Person" and view["verified_at"]
    assert "rt-secret" not in connected.text
    with SessionLocal() as db:
        assert "rt-secret" not in db.get(MailSettings, seeded["user_id"]).password_encrypted

    tested = client.post("/api/v1/mail/settings/test", headers=headers)
    assert tested.status_code == 200, tested.text

    sent = mail_service.send_mail(
        seeded["user_id"], to="jobs@acme.io", subject="Backend Engineer", body="Hello",
        attachment=("cv.pdf", b"%PDF-1.4", "application/pdf"),
    )
    assert sent["from"] == "me@gmail.com"
    message = google.sent[0]
    assert message["To"] == "jobs@acme.io" and "me@gmail.com" in message["From"]
    assert "Test Person" in message["From"]
    assert [part.get_filename() for part in message.iter_attachments()] == ["cv.pdf"]

    # Revoked at Google: the user is told to reconnect.
    google.refresh_ok = False
    expired = client.post("/api/v1/mail/settings/test", headers=headers)
    assert expired.status_code == 400 and "Connect Gmail again" in expired.json()["message"]
    with pytest.raises(mail_service.MailError, match="Connect Gmail again"):
        mail_service.send_mail(seeded["user_id"], to="jobs@acme.io", subject="x", body="y")

    assert client.delete("/api/v1/mail/settings", headers=headers).json() == {"deleted": True}
    assert google.revoked == ["rt-secret"]


def test_connect_refused_without_send_permission(client, seeded, google):
    headers = _login(client, seeded)
    client.delete("/api/v1/mail/settings", headers=headers)
    google.scope = "openid email"

    state = _start(client, headers)
    refused = client.post(
        "/api/v1/mail/google/connect", json={"code": "good-code", "state": state}, headers=headers
    )
    assert refused.status_code == 400 and "permission to send" in refused.json()["message"]
    assert google.revoked == ["at-1"]
    assert client.get("/api/v1/mail/settings", headers=headers).json() == {"settings": None}


def test_gmail_send_errors_are_explained(client, seeded, google):
    headers = _login(client, seeded)
    state = _start(client, headers)
    client.post("/api/v1/mail/google/connect", json={"code": "good-code", "state": state}, headers=headers)

    google.send_status = 429
    with pytest.raises(mail_service.MailError, match="limit"):
        mail_service.send_mail(seeded["user_id"], to="jobs@acme.io", subject="x", body="y")
    assert google.sent == []
    client.delete("/api/v1/mail/settings", headers=headers)
