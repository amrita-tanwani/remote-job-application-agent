"""
Sending through the Gmail API (HTTPS) instead of SMTP.

The user connects their Gmail with Google OAuth ("Connect Gmail"); Relay
keeps only an encrypted refresh token with the gmail.send scope, so it
can send mail as the user but not read their mailbox. Everything goes
over HTTPS port 443, which works on hosts that block outbound SMTP.

Flow:
1. start_url(): the browser is sent to Google's consent screen. The
   `state` is a short-lived token signed with JWT_SECRET_KEY and bound to
   the signed-in user.
2. Google redirects to the frontend's /api/mail/google/callback, which
   forwards code + state with the user's own session to connect(). The
   state's user must be the signed-in user, so a consent link started
   from someone else's account can't attach a mailbox to it.
"""

import logging
import secrets
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from urllib.parse import urlencode

import jwt
import requests

from core.config import settings


logger = logging.getLogger(__name__)

PROVIDER = "gmail_api"
API_HOST = "gmail.googleapis.com"

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
SEND_URL = "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media"

SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send"
SCOPES = ["openid", "email", SEND_SCOPE]
STATE_TYPE = "gmail_connect"
STATE_MINUTES = 10

RECONNECT = "Gmail access has expired or was removed. Connect Gmail again in Settings."


class GmailError(Exception):
    """Something the user can fix (shown as is)."""


def enabled() -> bool:
    return bool(
        settings.GOOGLE_OAUTH_CLIENT_ID
        and settings.GOOGLE_OAUTH_CLIENT_SECRET
        and settings.GOOGLE_OAUTH_REDIRECT_URI
    )


def _require_enabled():
    if not enabled():
        raise GmailError("Connecting Gmail isn't set up on this server. Use an SMTP mail server instead.")


def _timeout() -> float:
    return settings.SMTP_TIMEOUT_SECONDS


# ---------------------------------------------------------------- connect

def start_url(user_id: int, from_name: str | None = None) -> str:
    """Google's consent page for this user."""

    _require_enabled()
    now = datetime.now(timezone.utc)
    state = jwt.encode(
        {
            "sub": str(user_id),
            "type": STATE_TYPE,
            "name": (from_name or "").strip()[:120] or None,
            "nonce": secrets.token_urlsafe(16),
            "iat": now,
            "exp": now + timedelta(minutes=STATE_MINUTES),
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    query = {
        "client_id": settings.GOOGLE_OAUTH_CLIENT_ID,
        "redirect_uri": settings.GOOGLE_OAUTH_REDIRECT_URI,
        "response_type": "code",
        "scope": " ".join(SCOPES),
        # A refresh token, and a fresh one on every connect.
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    }
    return f"{AUTH_URL}?{urlencode(query)}"


def read_state(user_id: int, state: str) -> dict:
    """The verified state, or GmailError."""

    try:
        payload = jwt.decode(state, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    except jwt.ExpiredSignatureError as error:
        raise GmailError("The Gmail sign-in took too long. Try Connect Gmail again.") from error
    except jwt.InvalidTokenError as error:
        raise GmailError("The Gmail sign-in link isn't valid. Try Connect Gmail again.") from error
    if payload.get("type") != STATE_TYPE or payload.get("sub") != str(user_id):
        raise GmailError("That Gmail sign-in was started from another account. Try Connect Gmail again.")
    return payload


def _post_token(data: dict) -> dict:
    try:
        response = requests.post(
            TOKEN_URL,
            data={
                "client_id": settings.GOOGLE_OAUTH_CLIENT_ID,
                "client_secret": settings.GOOGLE_OAUTH_CLIENT_SECRET,
                **data,
            },
            timeout=_timeout(),
        )
    except requests.RequestException as error:
        logger.warning("Google token request failed: %r", error)
        raise GmailError("Couldn't reach Google. Try again shortly.") from error

    if response.status_code == 200:
        return response.json()

    try:
        code = response.json().get("error")
    except ValueError:
        code = None
    logger.warning("Google token endpoint answered %s (%s)", response.status_code, code)
    if code == "invalid_grant":
        raise GmailError(RECONNECT)
    if code in ("invalid_client", "unauthorized_client", "redirect_uri_mismatch"):
        raise GmailError("Gmail sign-in is misconfigured on this server (OAuth client).")
    raise GmailError("Google refused the request. Try Connect Gmail again.")


def exchange_code(code: str) -> dict:
    """Code -> {email, refresh_token}. Checks the send permission was granted."""

    _require_enabled()
    tokens = _post_token({
        "code": code,
        "grant_type": "authorization_code",
        "redirect_uri": settings.GOOGLE_OAUTH_REDIRECT_URI,
    })

    # Google's consent screen lets people untick individual permissions.
    granted = set((tokens.get("scope") or "").split())
    if SEND_SCOPE not in granted:
        if tokens.get("access_token"):
            revoke(tokens["access_token"])
        raise GmailError("Relay needs permission to send email from your Gmail. Connect again and allow it.")

    refresh_token = tokens.get("refresh_token")
    if not refresh_token:
        raise GmailError("Google didn't grant offline access. Try Connect Gmail again.")

    email = _userinfo_email(tokens["access_token"])
    return {"email": email, "refresh_token": refresh_token}


def _userinfo_email(access_token: str) -> str:
    try:
        response = requests.get(
            USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"}, timeout=_timeout()
        )
    except requests.RequestException as error:
        logger.warning("Google userinfo request failed: %r", error)
        raise GmailError("Couldn't reach Google. Try again shortly.") from error
    if response.status_code != 200:
        logger.warning("Google userinfo answered %s", response.status_code)
        raise GmailError("Couldn't read your Gmail address from Google. Try again.")
    info = response.json()
    email = (info.get("email") or "").strip().lower()
    if not email or info.get("email_verified") is False:
        raise GmailError("Google didn't share a verified email address for this account.")
    return email


# ------------------------------------------------------------------- use

def access_token(refresh_token: str) -> str:
    """A fresh access token; GmailError(RECONNECT) when access was revoked."""

    _require_enabled()
    return _post_token({"refresh_token": refresh_token, "grant_type": "refresh_token"})["access_token"]


def send(refresh_token: str, message: EmailMessage) -> str:
    """Send a complete RFC 822 message as the connected user. Returns Gmail's id."""

    token = access_token(refresh_token)
    try:
        response = requests.post(
            SEND_URL,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "message/rfc822"},
            data=message.as_bytes(),
            timeout=_timeout(),
        )
    except requests.RequestException as error:
        logger.warning("Gmail send request failed: %r", error)
        raise GmailError("Couldn't reach Gmail. Try again shortly.") from error

    if response.status_code == 200:
        return response.json().get("id", "")

    logger.warning("Gmail send answered %s: %s", response.status_code, response.text[:500])
    if response.status_code == 401:
        raise GmailError(RECONNECT)
    if response.status_code == 403:
        raise GmailError("Gmail refused to send this message. Connect Gmail again and allow sending.")
    if response.status_code == 429:
        raise GmailError("Gmail's sending limit was reached. Try again later.")
    if response.status_code == 400:
        raise GmailError("Gmail rejected the message (check the recipient and attachment).")
    raise GmailError("Gmail couldn't send the message. Try again shortly.")


def revoke(token: str) -> None:
    """Best effort: remove Relay's access at Google."""

    try:
        requests.post(REVOKE_URL, data={"token": token}, timeout=_timeout())
    except requests.RequestException as error:
        logger.info("Google token revoke failed: %r", error)
