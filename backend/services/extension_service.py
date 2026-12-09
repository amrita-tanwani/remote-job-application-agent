"""
Browser extension support: pairing, extension tokens, apply sessions and
the autofill kit.

Security model
--------------
* Pairing: the signed-in user creates a one-time code in Settings (8
  characters, 10 minutes, single use). The extension trades it for an
  extension token. Codes and tokens are stored as SHA-256 hashes only.
* The extension token is a separate credential that works only on
  /api/v1/extension/client/*. It can't read matches, change preferences
  or do anything else, and the user can revoke it in Settings.
* Apply session: the extension can read application data only for the one
  application the user armed with "Apply with extension", for 30 minutes.
  Arming another application ends the previous session; submitting ends it
  too. The application must be approved ("prepared").
"""

import hashlib
import logging
import re
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

from sqlalchemy import select, update

from core.config import settings
from database.connection import SessionLocal
from database.models import (
    AgentRun,
    Application,
    ApplySession,
    Approval,
    ExtensionPairingCode,
    ExtensionToken,
    Job,
    JobMatch,
    Resume,
    User,
)
from services.audit_repository import safe_log_audit_event


logger = logging.getLogger(__name__)

# No 0/O, 1/I/L: codes are typed by hand.
_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
_CODE_LENGTH = 8


def now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def normalize_code(code: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(code or "").upper())


# ----------------------------------------------------------------------
# Pairing and tokens
# ----------------------------------------------------------------------

def create_pairing_code(user_id: int) -> dict:
    """A fresh one-time code. Unused older codes of the user stop working."""

    code = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(_CODE_LENGTH))
    expires_at = now() + timedelta(minutes=settings.EXTENSION_PAIRING_CODE_MINUTES)

    with SessionLocal() as db:
        db.execute(
            update(ExtensionPairingCode)
            .where(
                ExtensionPairingCode.user_id == user_id,
                ExtensionPairingCode.used_at.is_(None),
            )
            .values(used_at=now())
        )
        db.add(ExtensionPairingCode(
            user_id=user_id,
            code_hash=_sha256(code),
            expires_at=expires_at,
        ))
        db.commit()

    return {
        "code": f"{code[:4]}-{code[4:]}",
        "expires_at": expires_at.isoformat(),
    }


def pair_extension(code: str, label: str | None) -> dict | None:
    """Trade a pairing code for an extension token (once)."""

    code = normalize_code(code)

    if len(code) != _CODE_LENGTH:
        return None

    current = now()

    with SessionLocal() as db:
        record = db.scalar(
            select(ExtensionPairingCode).where(
                ExtensionPairingCode.code_hash == _sha256(code)
            )
        )

        if record is None or record.used_at is not None or record.expires_at <= current:
            return None

        # Claim atomically: two extensions racing with one code get one token.
        claimed = db.execute(
            update(ExtensionPairingCode)
            .where(
                ExtensionPairingCode.id == record.id,
                ExtensionPairingCode.used_at.is_(None),
            )
            .values(used_at=current)
        ).rowcount

        if claimed != 1:
            db.rollback()
            return None

        user = db.get(User, record.user_id)

        if user is None or not user.is_active:
            db.rollback()
            return None

        raw_token = "rxt_" + secrets.token_urlsafe(32)
        token = ExtensionToken(
            user_id=user.id,
            token_hash=_sha256(raw_token),
            label=(label or "Browser extension").strip()[:100] or "Browser extension",
            created_at=current,
        )
        db.add(token)
        db.commit()

        return {"token": raw_token, "email": user.email, "connection_id": token.id}


def authenticate_extension_token(raw_token: str) -> dict | None:
    if not raw_token or not raw_token.startswith("rxt_"):
        return None

    with SessionLocal() as db:
        token = db.scalar(
            select(ExtensionToken).where(
                ExtensionToken.token_hash == _sha256(raw_token)
            )
        )

        if token is None or token.revoked_at is not None:
            return None

        user = db.get(User, token.user_id)

        if user is None or not user.is_active:
            return None

        current = now()

        # Don't write on every request.
        if token.last_used_at is None or current - token.last_used_at > timedelta(minutes=5):
            token.last_used_at = current
            db.commit()

        return {"id": user.id, "email": user.email, "token_id": token.id}


def list_connections(user_id: int) -> list[dict]:
    with SessionLocal() as db:
        tokens = db.scalars(
            select(ExtensionToken)
            .where(ExtensionToken.user_id == user_id, ExtensionToken.revoked_at.is_(None))
            .order_by(ExtensionToken.id.desc())
        ).all()

        return [
            {
                "id": t.id,
                "label": t.label,
                "created_at": t.created_at.isoformat(),
                "last_used_at": t.last_used_at.isoformat() if t.last_used_at else None,
            }
            for t in tokens
        ]


def revoke_connection(user_id: int, token_id: int) -> bool:
    with SessionLocal() as db:
        changed = db.execute(
            update(ExtensionToken)
            .where(
                ExtensionToken.id == token_id,
                ExtensionToken.user_id == user_id,
                ExtensionToken.revoked_at.is_(None),
            )
            .values(revoked_at=now())
        ).rowcount
        db.commit()

        return changed == 1


# ----------------------------------------------------------------------
# Apply sessions
# ----------------------------------------------------------------------

class ApplySessionError(ValueError):
    pass


def _end_active_sessions(db, user_id: int, reason: str):
    db.execute(
        update(ApplySession)
        .where(ApplySession.user_id == user_id, ApplySession.ended_at.is_(None))
        .values(ended_at=now(), end_reason=reason)
    )


def arm_apply_session(user_id: int, application_id: int) -> dict:
    """Arm one approved application for autofill."""

    with SessionLocal() as db:
        row = db.execute(
            select(Application, Job)
            .join(Job, Application.job_id == Job.id)
            .where(Application.id == application_id, Application.user_id == user_id)
        ).first()

        if row is None:
            raise LookupError("Application not found.")

        application, job = row

        if application.status != "prepared":
            raise ApplySessionError(
                "Only approved applications that haven't been submitted can be filled."
            )

        _end_active_sessions(db, user_id, "replaced")

        current = now()
        session = ApplySession(
            public_id=str(uuid4()),
            user_id=user_id,
            application_id=application.id,
            created_at=current,
            expires_at=current + timedelta(minutes=settings.APPLY_SESSION_MINUTES),
        )
        db.add(session)
        db.commit()

        return {
            "session_id": session.public_id,
            "application_id": application.id,
            "apply_url": job.apply_url,
            "expires_at": session.expires_at.isoformat(),
        }


def _live_session(db, user_id: int, public_id: str | None = None):
    query = select(ApplySession).where(
        ApplySession.user_id == user_id,
        ApplySession.ended_at.is_(None),
        ApplySession.expires_at > now(),
    )

    if public_id is not None:
        query = query.where(ApplySession.public_id == public_id)

    return db.scalars(query.order_by(ApplySession.id.desc())).first()


def get_active_session(user_id: int) -> dict | None:
    """The armed application, as the extension popup shows it."""

    with SessionLocal() as db:
        session = _live_session(db, user_id)

        if session is None:
            return None

        application = db.get(Application, session.application_id)
        job = db.get(Job, application.job_id) if application else None

        if application is None or job is None or application.status != "prepared":
            return None

        return {
            "session_id": session.public_id,
            "application_id": application.id,
            "job_title": job.title,
            "company": job.company,
            "apply_url": job.apply_url,
            "expires_at": session.expires_at.isoformat(),
        }


def end_session(user_id: int, public_id: str, reason: str = "cancelled") -> bool:
    with SessionLocal() as db:
        changed = db.execute(
            update(ApplySession)
            .where(
                ApplySession.user_id == user_id,
                ApplySession.public_id == public_id,
                ApplySession.ended_at.is_(None),
            )
            .values(ended_at=now(), end_reason=reason)
        ).rowcount
        db.commit()

        return changed == 1


def end_sessions_for_application(user_id: int, application_id: int):
    with SessionLocal() as db:
        db.execute(
            update(ApplySession)
            .where(
                ApplySession.user_id == user_id,
                ApplySession.application_id == application_id,
                ApplySession.ended_at.is_(None),
            )
            .values(ended_at=now(), end_reason="submitted")
        )
        db.commit()


LEARN_GRACE = timedelta(hours=24)


def _learning_application(db, user_id: int, public_id: str):
    """The session's application, while it is live or up to a day after it
    was marked submitted (answers captured at Submit may arrive late)."""

    session = db.scalar(
        select(ApplySession).where(ApplySession.user_id == user_id, ApplySession.public_id == public_id)
    )
    usable = session is not None and (
        (session.ended_at is None and session.expires_at > now())
        or (session.end_reason == "submitted" and session.ended_at and session.ended_at > now() - LEARN_GRACE)
    )
    if not usable:
        raise LookupError("This apply session has ended. Start it again from the app.")
    application = db.get(Application, session.application_id)
    if application is None or application.user_id != user_id:
        raise LookupError("Application not found.")
    return application


def _session_application(db, user_id: int, public_id: str):
    session = _live_session(db, user_id, public_id)

    if session is None:
        raise LookupError("This apply session has ended. Start it again from the app.")

    application = db.get(Application, session.application_id)

    if application is None or application.user_id != user_id:
        raise LookupError("Application not found.")

    if application.status != "prepared":
        raise ApplySessionError("This application is already marked as submitted.")

    return session, application


# ----------------------------------------------------------------------
# Autofill kit
# ----------------------------------------------------------------------

_LINK_KINDS = (
    ("linkedin", ("linkedin.com",)),
    ("github", ("github.com",)),
    ("gitlab", ("gitlab.com",)),
    ("twitter", ("twitter.com", "x.com")),
)


def _classify_links(links: list[str]) -> dict:
    result = {"linkedin": None, "github": None, "portfolio": None, "other": []}

    for link in links or []:
        if not isinstance(link, str) or not link.strip():
            continue

        url = link.strip()
        if not re.match(r"^https?://", url, re.I):
            url = "https://" + url

        host = re.sub(r"^https?://", "", url, flags=re.I).split("/")[0].lower()
        kind = next(
            (name for name, hosts in _LINK_KINDS if any(host.endswith(h) for h in hosts)),
            None,
        )

        if kind in ("linkedin", "github") and not result[kind]:
            result[kind] = url
        elif kind is None and not result["portfolio"]:
            result["portfolio"] = url
        else:
            result["other"].append(url)

    return result


def _split_name(name: str | None) -> tuple[str | None, str | None]:
    parts = str(name or "").split()

    if not parts:
        return None, None

    if len(parts) == 1:
        return parts[0], None

    return " ".join(parts[:-1]), parts[-1]


def _has_file(resume) -> bool:
    return bool(
        resume and resume.file_path and resume.file_path != "deleted"
        and Path(resume.file_path).exists()
    )


def _resume_for(db, application: Application):
    """The resume to send: the user's current active resume.

    The resume the job was matched with is only a fallback, so replacing
    the active resume in Relay changes what the extension uploads.
    """

    active = db.scalars(
        select(Resume)
        .where(Resume.user_id == application.user_id, Resume.is_active.is_(True))
        .order_by(Resume.id.desc())
    ).first()

    if _has_file(active):
        return active

    match = db.get(JobMatch, application.match_id)
    matched = db.get(Resume, match.resume_id) if match else None

    if _has_file(matched):
        return matched

    return active or matched


def build_kit(user: dict, public_id: str) -> dict:
    """Everything the extension needs to fill this one application."""

    from services.learned_answer_service import personal_enabled

    with SessionLocal() as db:
        session, application = _session_application(db, user["id"], public_id)
        job = db.get(Job, application.job_id)
        resume = _resume_for(db, application)

        profile = dict((resume.parsed_json if resume else None) or {})
        payload = dict(application.payload_json or {})
        first, last = _split_name(profile.get("name"))
        links = _classify_links(profile.get("links") or [])

        answers = payload.get("answers") or {}
        if isinstance(answers, dict):
            answers = [
                {"question": q, "answer": a}
                for q, a in answers.items()
                if isinstance(a, str) and a.strip()
            ]

        has_file = _has_file(resume)

        return {
            "session_id": session.public_id,
            "expires_at": session.expires_at.isoformat(),
            "application_id": application.id,
            "job": {
                "title": job.title,
                "company": job.company,
                "apply_url": job.apply_url,
            },
            "candidate": {
                "full_name": profile.get("name"),
                "first_name": first,
                "last_name": last,
                "email": profile.get("email") or user["email"],
                "phone": profile.get("phone"),
                "location": profile.get("location"),
                "country": profile.get("country"),
                "linkedin": links["linkedin"],
                "github": links["github"],
                "portfolio": links["portfolio"],
                "years_experience": profile.get("years_experience"),
                "current_title": (profile.get("titles") or [None])[0],
            },
            "cover_note": payload.get("cover_note") or "",
            "answers": answers,
            # The user lets Relay keep and reuse their answers to personal questions.
            "personal_answers": personal_enabled(user["id"]),
            "resume": {
                "available": has_file,
                "file_name": Path(resume.file_path).name if has_file else None,
            },
        }


def resume_file(user: dict, public_id: str) -> tuple[Path, str]:
    with SessionLocal() as db:
        _, application = _session_application(db, user["id"], public_id)
        resume = _resume_for(db, application)

        if not _has_file(resume):
            raise LookupError("The resume file is no longer available. Upload it again.")

        path = Path(resume.file_path)
        profile = resume.parsed_json or {}
        base = re.sub(r"[^A-Za-z0-9]+", "_", str(profile.get("name") or "Resume")).strip("_")

        return path, f"{base or 'Resume'}_Resume{path.suffix.lower()}"


def mark_submitted_from_extension(user: dict, public_id: str, page_host: str | None) -> dict:
    """The user submitted the form; record it and close the session."""

    from services.application_repository import mark_application_submitted

    with SessionLocal() as db:
        session, application = _session_application(db, user["id"], public_id)
        application_id = application.id
        approval_id = (application.payload_json or {}).get("approval_id")
        thread_id = None

        if approval_id:
            approval = db.get(Approval, approval_id)
            thread_id = approval.thread_id if approval else None

        run = None
        if thread_id:
            run = db.scalars(
                select(AgentRun).where(AgentRun.thread_id == thread_id)
            ).first()

    result = mark_application_submitted(user["id"], application_id)
    end_session(user["id"], public_id, "submitted")

    if run is not None:
        safe_log_audit_event(
            user_id=user["id"],
            run_id=run.id,
            event_type="application_submitted",
            actor="user",
            detail={
                "application_id": application_id,
                "via": "browser_extension",
                "page_host": (page_host or "")[:255] or None,
            },
        )

    return result


def answer_form(user: dict, public_id: str, fields: list) -> dict:
    """AI answers for the questions found on the employer's form."""

    from services.answer_profile_service import get_standard_answers
    from services.form_answer_service import answer_fields
    from services.learned_answer_service import learned_for_matching, mark_used, personal_enabled

    with SessionLocal() as db:
        _, application = _session_application(db, user["id"], public_id)
        job = db.get(Job, application.job_id)
        resume = _resume_for(db, application)
        profile = dict((resume.parsed_json if resume else None) or {})
        payload = dict(application.payload_json or {})
        job_view = {
            "title": job.title if job else "",
            "company": job.company if job else "",
            "description": job.description if job else "",
        }

    answers = payload.get("answers") or {}
    if not isinstance(answers, dict):
        answers = {}

    reply = answer_fields(
        fields,
        profile=profile,
        job=job_view,
        cover_note=str(payload.get("cover_note") or ""),
        approved_answers={str(q): str(a) for q, a in answers.items() if a},
        standard_answers=get_standard_answers(user["id"]),
        learned=learned_for_matching(user["id"]),
        personal_ok=personal_enabled(user["id"]),
    )
    mark_used(user["id"], reply.pop("learned_used", []))
    return reply


def learn_from_form(user: dict, public_id: str, items: list[dict], page_host: str | None) -> dict:
    """Answers the user typed on this application's form, saved for next time."""

    from services.learned_answer_service import learning_enabled, save_learned

    with SessionLocal() as db:
        application = _learning_application(db, user["id"], public_id)
        job = db.get(Job, application.job_id)
        company = job.company if job else None

    if not learning_enabled(user["id"]):
        return {"saved": 0, "learning": False}
    return {"saved": save_learned(user["id"], items, company=company, source_host=page_host), "learning": True}
