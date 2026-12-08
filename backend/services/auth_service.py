
import logging
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import select, update

from database.connection import SessionLocal
from database.models import User, RefreshToken

from services.security import (
    hash_password,
    verify_password,
    create_access_token,
    create_refresh_token,
    hash_refresh_token,
)


logger = logging.getLogger(__name__)


def get_current_time():
    """Return current UTC time without timezone info for SQLite."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def register_user(email: str, password: str):
    """Create a new user account."""

    email = email.strip().lower()

    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")

    with SessionLocal() as db:
        existing_user = db.scalar(
            select(User).where(User.email == email)
        )

        if existing_user:
            raise ValueError("An account with this email already exists.")

        user = User(
            email=email,
            password_hash=hash_password(password),
            is_active=True,
        )

        db.add(user)
        db.commit()
        db.refresh(user)

        return user


def authenticate_user(email: str, password: str):
    """Verify login credentials."""

    email = email.strip().lower()

    with SessionLocal() as db:
        user = db.scalar(
            select(User).where(User.email == email)
        )

        if not user or not verify_password(
            password,
            user.password_hash
        ):
            return None

        if not user.is_active:
            return None

        return {
            "id": user.id,
            "email": user.email,
        }


# A rotated token presented again within this window is treated as a
# harmless race (two tabs, a retried request), not theft.
REUSE_GRACE_SECONDS = 60


def issue_tokens(user_id: int, family_id: str | None = None):
    """Create access and refresh tokens for a user.

    A new sign-in starts a new token family; rotation keeps the family.
    """

    access_token = create_access_token(user_id)

    raw_token, token_hash, expires_at = create_refresh_token()

    with SessionLocal() as db:
        refresh_record = RefreshToken(
            user_id=user_id,
            token_hash=token_hash,
            family_id=family_id or str(uuid4()),
            expires_at=expires_at,
        )

        db.add(refresh_record)
        db.commit()

    return {
        "access_token": access_token,
        "refresh_token": raw_token,
        "token_type": "bearer",
    }


def _revoke_family(db, record: RefreshToken, now, reason: str):
    """Revoke every live token of the record's family (or of the user, for
    tokens issued before families existed)."""

    condition = (
        RefreshToken.family_id == record.family_id
        if record.family_id
        else RefreshToken.user_id == record.user_id
    )

    return db.execute(
        update(RefreshToken)
        .where(condition, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason=reason)
    ).rowcount


def _claim(db, record_id: int, now, reason: str) -> bool:
    """Atomically revoke one token. False if someone else got there first.

    A conditional UPDATE works on SQLite, where SELECT ... FOR UPDATE is a
    no-op.
    """

    return db.execute(
        update(RefreshToken)
        .where(RefreshToken.id == record_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason=reason)
    ).rowcount == 1


def rotate_refresh_token(raw_token: str):
    """Revoke an old refresh token and issue a new token pair.

    Reuse detection: presenting a token that was already rotated (outside a
    short grace window) means it was copied. The whole family is revoked, so
    both the thief and the user must sign in again.
    """

    old_token_hash = hash_refresh_token(raw_token)
    now = get_current_time()

    with SessionLocal() as db:
        old_record = db.scalar(
            select(RefreshToken).where(RefreshToken.token_hash == old_token_hash)
        )

        if not old_record:
            return None

        if old_record.revoked_at is not None:
            age = (now - old_record.revoked_at).total_seconds()

            if old_record.revoked_reason == "rotated" and age > REUSE_GRACE_SECONDS:
                revoked = _revoke_family(db, old_record, now, "reuse_detected")
                db.commit()
                logger.warning(
                    "Refresh token reuse detected for user %s; revoked %d tokens",
                    old_record.user_id,
                    revoked,
                )

            return None

        if old_record.expires_at <= now:
            return None

        user = db.get(User, old_record.user_id)

        if not user or not user.is_active:
            return None

        if not _claim(db, old_record.id, now, "rotated"):
            # A concurrent request rotated it a moment ago.
            db.rollback()
            return None

        new_raw_token, new_token_hash, new_expires_at = create_refresh_token()

        db.add(RefreshToken(
            user_id=user.id,
            token_hash=new_token_hash,
            family_id=old_record.family_id or str(uuid4()),
            expires_at=new_expires_at,
        ))

        # Revoke and replace in one transaction.
        db.commit()

        return {
            "access_token": create_access_token(user.id),
            "refresh_token": new_raw_token,
            "token_type": "bearer",
        }


def revoke_refresh_token(raw_token: str):
    """Revoke a refresh token during logout."""

    token_hash = hash_refresh_token(raw_token)

    with SessionLocal() as db:
        record = db.scalar(
            select(RefreshToken).where(RefreshToken.token_hash == token_hash)
        )

        if not record or not _claim(db, record.id, get_current_time(), "logout"):
            return False

        db.commit()

        return True
