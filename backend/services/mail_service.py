"""
The user's outgoing mail account for jobs that take applications by
email: an SMTP server, or Gmail connected with Google OAuth (sent through
the Gmail API over HTTPS, see gmail_api; works where SMTP is blocked).

The password (or Gmail refresh token) is stored encrypted and never
returned. Gmail over SMTP needs an App Password (Google Account >
Security > 2-Step Verification > App passwords); the normal account
password is refused by Google.
"""

import errno
import ipaddress
import logging
import re
import smtplib
import socket
import ssl
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from core.config import settings
from core.secret_box import SecretUnavailable, decrypt, encrypt
from database.connection import SessionLocal
from database.models import MailSettings
from services import gmail_api


PRESETS = {
    "gmail": {"smtp_host": "smtp.gmail.com", "smtp_port": 587, "security": "starttls"},
    "outlook": {"smtp_host": "smtp.office365.com", "smtp_port": 587, "security": "starttls"},
    "zoho": {"smtp_host": "smtp.zoho.com", "smtp_port": 465, "security": "ssl"},
}
ALLOWED_PORTS = {25, 465, 587, 2525}
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
HOST_RE = re.compile(r"^(?=.{1,253}$)[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$")


logger = logging.getLogger(__name__)

# The connection itself failed: nothing to do with the user's settings.
# Often the host blocks outgoing SMTP (Railway's Trial and Hobby plans do).
CONNECT_ERRNOS = {
    errno.ENETUNREACH,
    errno.EHOSTUNREACH,
    errno.ECONNREFUSED,
    errno.ECONNRESET,
    errno.ETIMEDOUT,
    errno.EADDRNOTAVAIL,
}


class MailError(Exception):
    """Something the user can fix (shown as is)."""


def _now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def valid_email(value: str) -> bool:
    return bool(EMAIL_RE.match(value or "")) and len(value) <= 254


def _view(row: MailSettings | None) -> dict | None:
    if row is None:
        return None
    return {
        "provider": row.provider,
        "smtp_host": row.smtp_host,
        "smtp_port": row.smtp_port,
        "security": row.security,
        "username": row.username,
        "from_email": row.from_email,
        "from_name": row.from_name,
        "has_password": True,
        "verified_at": row.verified_at.isoformat() if row.verified_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _is_gmail_api(row: MailSettings | None) -> bool:
    return row is not None and row.provider == gmail_api.PROVIDER


def _revoke_gmail(encrypted_token: str | None):
    """Best effort: remove Relay's access at Google for a stored refresh token."""

    if not encrypted_token:
        return
    try:
        gmail_api.revoke(decrypt(encrypted_token))
    except SecretUnavailable:
        logger.info("Couldn't decrypt the Gmail token to revoke it")


def gmail_options() -> dict:
    return {"gmail_api": gmail_api.enabled()}


def gmail_start_url(user_id: int, from_name: str | None) -> str:
    try:
        return gmail_api.start_url(user_id, from_name)
    except gmail_api.GmailError as error:
        raise MailError(str(error)) from error


def connect_gmail(user_id: int, code: str, state: str) -> dict:
    """Finish "Connect Gmail": keep the encrypted refresh token, send as that address."""

    try:
        payload = gmail_api.read_state(user_id, state)
        account = gmail_api.exchange_code(code)
    except gmail_api.GmailError as error:
        raise MailError(str(error)) from error

    old_token = None
    with SessionLocal() as db:
        row = db.get(MailSettings, user_id)
        if row is None:
            row = MailSettings(user_id=user_id)
            db.add(row)
        elif _is_gmail_api(row):
            old_token = row.password_encrypted

        row.provider = gmail_api.PROVIDER
        row.smtp_host = gmail_api.API_HOST
        row.smtp_port = 443
        row.security = "https"
        row.username = account["email"]
        row.from_email = account["email"]
        row.from_name = payload.get("name") or row.from_name
        row.password_encrypted = encrypt(account["refresh_token"])
        row.updated_at = _now()
        row.verified_at = _now()
        db.commit()
        view = _view(row)

    # A reconnect gets a new refresh token: the old one is no longer needed.
    if old_token:
        _revoke_gmail(old_token)
    return view


def get_mail_settings(user_id: int) -> dict | None:
    with SessionLocal() as db:
        return _view(db.get(MailSettings, user_id))


def _check_host(host: str, port: int):
    """Only public mail servers: the backend must not be pointed at internal hosts."""

    if not HOST_RE.match(host):
        raise MailError("Enter a valid mail server name, e.g. smtp.example.com.")
    if port not in ALLOWED_PORTS:
        raise MailError("Mail server port must be 465, 587, 25 or 2525.")
    if settings.SMTP_ALLOW_PRIVATE_HOSTS:
        return
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as error:
        raise MailError(f"Can't find the mail server {host}.") from error
    for info in infos:
        address = ipaddress.ip_address(info[4][0])
        if not address.is_global:
            raise MailError("That mail server is on a private network address and can't be used.")


def save_mail_settings(user_id: int, data: dict) -> dict:
    provider = data["provider"]
    preset = PRESETS.get(provider)
    host = (preset or data)["smtp_host"]
    port = int((preset or data)["smtp_port"])
    security = (preset or data)["security"]
    host = str(host or "").strip().lower()

    username = data["username"].strip()
    from_email = (data.get("from_email") or username).strip()
    if not valid_email(from_email):
        raise MailError("Enter the email address to send from.")
    _check_host(host, port)

    with SessionLocal() as db:
        row = db.get(MailSettings, user_id)
        password = data.get("password")

        if row is None and not password:
            raise MailError("Enter the password (for Gmail: an App Password).")
        # Switching from Connect Gmail to SMTP: the stored secret is a Google
        # token, not a mail password.
        gmail_token = row.password_encrypted if _is_gmail_api(row) else None
        if gmail_token and not password:
            raise MailError("Enter the password for this mail server (for Gmail: an App Password).")

        if row is None:
            row = MailSettings(user_id=user_id)
            db.add(row)

        changed_login = (
            row.smtp_host != host or row.smtp_port != port or row.username != username or bool(password)
        )
        row.provider = provider
        row.smtp_host = host
        row.smtp_port = port
        row.security = security
        row.username = username
        row.from_email = from_email
        row.from_name = (data.get("from_name") or "").strip()[:120] or None
        if password:
            row.password_encrypted = encrypt(password)
        if changed_login:
            row.verified_at = None
        row.updated_at = _now()
        db.commit()
        view = _view(row)

    _revoke_gmail(gmail_token)
    return view


def delete_mail_settings(user_id: int) -> bool:
    with SessionLocal() as db:
        row = db.get(MailSettings, user_id)
        if row is None:
            return False
        gmail_token = row.password_encrypted if _is_gmail_api(row) else None
        db.delete(row)
        db.commit()
    _revoke_gmail(gmail_token)
    return True


def _blocked_message(row) -> str:
    return (
        f"Couldn't connect to the mail server {row.smtp_host} (port {row.smtp_port}). "
        "The server Relay runs on can't reach mail servers right now (outgoing email may be "
        "blocked by the hosting provider). Your settings are saved; sending will work once "
        "outgoing email is allowed."
    )


def _login_error(row, error: Exception) -> MailError:
    if isinstance(error, OSError) and not isinstance(error, (ssl.SSLError, smtplib.SMTPException)):
        # Details for whoever runs Relay; the user gets a plain message.
        logger.warning(
            "SMTP connection to %s:%s failed: %s (errno %s)",
            row.smtp_host, row.smtp_port, error.__class__.__name__, getattr(error, "errno", None),
        )
    if isinstance(error, socket.gaierror):
        return MailError(f"Couldn't find the mail server {row.smtp_host}. Check the server name.")
    if isinstance(error, smtplib.SMTPAuthenticationError):
        if row.provider == "gmail":
            return MailError(
                "Gmail refused the login. Use an App Password (Google Account > Security > "
                "2-Step Verification > App passwords), not your normal password."
            )
        return MailError("The mail server refused the username or password.")
    if isinstance(error, (socket.timeout, TimeoutError)):
        return MailError(_blocked_message(row))
    if isinstance(error, ConnectionError) or getattr(error, "errno", None) in CONNECT_ERRNOS:
        return MailError(_blocked_message(row))
    if isinstance(error, (ssl.SSLError, smtplib.SMTPNotSupportedError)):
        return MailError("Couldn't set up a secure connection. Check the port and security setting.")
    if isinstance(error, smtplib.SMTPRecipientsRefused):
        return MailError("The mail server refused the recipient address.")
    if isinstance(error, (OSError, smtplib.SMTPException)):
        return MailError(f"Couldn't use the mail server {row.smtp_host}: {error.__class__.__name__}.")
    return MailError("Sending failed.")


def _open(row: MailSettings):
    _check_host(row.smtp_host, row.smtp_port)
    password = decrypt(row.password_encrypted)
    context = ssl.create_default_context()
    timeout = settings.SMTP_TIMEOUT_SECONDS

    if row.security == "ssl":
        server = smtplib.SMTP_SSL(row.smtp_host, row.smtp_port, timeout=timeout, context=context)
    else:
        server = smtplib.SMTP(row.smtp_host, row.smtp_port, timeout=timeout)
        try:
            server.ehlo()
            server.starttls(context=context)
            server.ehlo()
        except Exception:
            server.close()
            raise
    try:
        server.login(row.username, password)
    except Exception:
        server.close()
        raise
    return server


def _load(user_id: int) -> MailSettings:
    with SessionLocal() as db:
        row = db.get(MailSettings, user_id)
        if row is None:
            raise MailError("Set up email sending in Settings first.")
        db.expunge(row)
        return row


def test_mail_settings(user_id: int) -> dict:
    """Log in to the mail server (sends nothing)."""

    row = _load(user_id)
    if _is_gmail_api(row):
        try:
            gmail_api.access_token(decrypt(row.password_encrypted))
        except gmail_api.GmailError as error:
            raise MailError(str(error)) from error
    else:
        try:
            server = _open(row)
            server.quit()
        except (MailError, SecretUnavailable):
            raise
        except Exception as error:  # noqa: BLE001 - mapped to a message
            raise _login_error(row, error) from error

    with SessionLocal() as db:
        stored = db.get(MailSettings, user_id)
        stored.verified_at = _now()
        db.commit()
        return _view(stored)


def clean_header(value: str, limit: int) -> str:
    return " ".join(str(value or "").replace("\r", " ").replace("\n", " ").split())[:limit]


def send_mail(
    user_id: int,
    *,
    to: str,
    subject: str,
    body: str,
    attachment: tuple[str, bytes, str] | None = None,
) -> dict:
    """Send one plain-text email from the user's account."""

    row = _load(user_id)
    if not valid_email(to):
        raise MailError("Enter a valid recipient address.")

    message = EmailMessage()
    message["From"] = formataddr((clean_header(row.from_name or "", 120), row.from_email))
    message["To"] = to
    message["Subject"] = clean_header(subject, 250)
    message["Message-ID"] = make_msgid(domain=row.from_email.split("@")[1])
    message.set_content(body)
    if attachment:
        name, data, mime = attachment
        maintype, _, subtype = (mime or "application/octet-stream").partition("/")
        message.add_attachment(data, maintype=maintype, subtype=subtype or "octet-stream", filename=name)

    if _is_gmail_api(row):
        try:
            gmail_api.send(decrypt(row.password_encrypted), message)
        except gmail_api.GmailError as error:
            raise MailError(str(error)) from error
        return {"message_id": message["Message-ID"], "from": row.from_email}

    try:
        server = _open(row)
        try:
            server.send_message(message, from_addr=row.from_email, to_addrs=[to])
        finally:
            try:
                server.quit()
            except Exception:  # noqa: BLE001
                server.close()
    except (MailError, SecretUnavailable):
        raise
    except Exception as error:  # noqa: BLE001 - mapped to a message
        raise _login_error(row, error) from error

    return {"message_id": message["Message-ID"], "from": row.from_email}
