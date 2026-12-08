
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from pwdlib import PasswordHash

from core.config import settings


password_hasher = PasswordHash.recommended()


# -------------------------
# Password Hashing
# -------------------------

def hash_password(password: str) -> str:
    """Convert a plain password into a secure hash."""
    return password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Check whether the password matches the stored hash."""
    return password_hasher.verify(password, password_hash)


# -------------------------
# Access Token
# -------------------------

def create_access_token(user_id: int) -> str:
    """Create a short-lived JWT access token."""

    now = datetime.now(timezone.utc)

    payload = {
        "sub": str(user_id),
        "type": "access",
        "iat": now,
        "exp": now + timedelta(
            minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES
        ),
    }

    return jwt.encode(
        payload,
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM
    )


def decode_access_token(token: str) -> dict:
    """Verify and decode an access token."""

    payload = jwt.decode(
        token,
        settings.JWT_SECRET_KEY,
        algorithms=[settings.JWT_ALGORITHM]
    )

    if payload.get("type") != "access":
        raise jwt.InvalidTokenError("Invalid token type")

    return payload


# -------------------------
# Refresh Token
# -------------------------

def create_refresh_token() -> tuple[str, str, datetime]:
    """
    Generate a refresh token.

    Returns:
        raw_token: Token sent to the client.
        token_hash: Hash stored in the database.
        expires_at: Token expiration time.
    """

    raw_token = secrets.token_urlsafe(48)

    token_hash = hashlib.sha256(
        raw_token.encode("utf-8")
    ).hexdigest()

    expires_at = (
        datetime.now(timezone.utc)
        + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    ).replace(tzinfo=None)

    return raw_token, token_hash, expires_at


def hash_refresh_token(token: str) -> str:
    """Hash a refresh token for database lookup."""

    return hashlib.sha256(
        token.encode("utf-8")
    ).hexdigest()
