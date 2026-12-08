
from datetime import datetime, timezone

from sqlalchemy import select

from database.connection import SessionLocal
from database.models import User, RefreshToken

from services.security import (
    hash_password,
    verify_password,
    create_access_token,
    create_refresh_token,
    hash_refresh_token,
)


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


def issue_tokens(user_id: int):
    """Create access and refresh tokens for a user."""

    access_token = create_access_token(user_id)

    raw_token, token_hash, expires_at = create_refresh_token()

    with SessionLocal() as db:
        refresh_record = RefreshToken(
            user_id=user_id,
            token_hash=token_hash,
            expires_at=expires_at,
        )

        db.add(refresh_record)
        db.commit()

    return {
        "access_token": access_token,
        "refresh_token": raw_token,
        "token_type": "bearer",
    }


def rotate_refresh_token(raw_token: str):
    """Revoke an old refresh token and issue a new token pair."""

    old_token_hash = hash_refresh_token(raw_token)

    with SessionLocal() as db:
        old_record = db.scalar(
            select(RefreshToken)
            .where(RefreshToken.token_hash == old_token_hash)
            .with_for_update()
        )

        if not old_record:
            return None

        now = get_current_time()

        if old_record.revoked_at is not None:
            return None

        if old_record.expires_at <= now:
            return None

        user = db.get(User, old_record.user_id)

        if not user or not user.is_active:
            return None

        # Revoke the previous refresh token.
        old_record.revoked_at = now

        # Create a replacement refresh token.
        new_raw_token, new_token_hash, new_expires_at = (
            create_refresh_token()
        )

        new_record = RefreshToken(
            user_id=user.id,
            token_hash=new_token_hash,
            expires_at=new_expires_at,
        )

        db.add(new_record)

        # Both changes are committed together.
        db.commit()

        new_access_token = create_access_token(user.id)

        return {
            "access_token": new_access_token,
            "refresh_token": new_raw_token,
            "token_type": "bearer",
        }


def revoke_refresh_token(raw_token: str):
    """Revoke a refresh token during logout."""

    token_hash = hash_refresh_token(raw_token)

    with SessionLocal() as db:
        record = db.scalar(
            select(RefreshToken)
            .where(RefreshToken.token_hash == token_hash)
        )

        if not record or record.revoked_at is not None:
            return False

        record.revoked_at = get_current_time()
        db.commit()

        return True
