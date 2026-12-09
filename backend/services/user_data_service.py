"""Delete-my-data and delete-my-account (PRD security & privacy)."""

import logging
from pathlib import Path

from sqlalchemy import delete, select

from database.connection import SessionLocal
from database.models import (
    AgentRun,
    AnswerProfile,
    Application,
    ApplySession,
    Approval,
    ExtensionPairingCode,
    ExtensionToken,
    AuditEvent,
    JobMatch,
    LearnedAnswer,
    MailSettings,
    Preference,
    RefreshToken,
    Resume,
    User,
)
from services.audit_repository import redact_user_audit_details


logger = logging.getLogger(__name__)


def _thread_ids(db, user_id: int) -> set[str]:
    threads = set(
        db.scalars(select(AgentRun.thread_id).where(AgentRun.user_id == user_id)).all()
    )
    threads |= set(
        db.scalars(select(Approval.thread_id).where(Approval.user_id == user_id)).all()
    )
    return {t for t in threads if t}


def _delete_checkpoints(thread_ids: set[str]) -> int:
    """Drop LangGraph checkpoints: they hold the parsed profile and drafts."""

    if not thread_ids:
        return 0

    from agents.graph import job_application_graph

    checkpointer = job_application_graph.checkpointer
    deleted = 0

    for thread_id in thread_ids:
        try:
            checkpointer.delete_thread(thread_id)
            deleted += 1
        except Exception:  # noqa: BLE001
            logger.exception("Failed to delete checkpoint thread")

    return deleted


def _delete_files(files):
    for file_path in files:
        if file_path and file_path != "deleted":
            Path(file_path).unlink(missing_ok=True)


def _delete_content(db, user_id: int) -> tuple[dict, list[str]]:
    files = list(
        db.scalars(select(Resume.file_path).where(Resume.user_id == user_id)).all()
    )

    # Armed autofill sessions point at applications: remove them first.
    db.execute(delete(ApplySession).where(ApplySession.user_id == user_id))

    counts = {
        "applications": db.execute(
            delete(Application).where(Application.user_id == user_id)
        ).rowcount,
        "approvals": db.execute(
            delete(Approval).where(Approval.user_id == user_id)
        ).rowcount,
        "matches": db.execute(
            delete(JobMatch).where(JobMatch.user_id == user_id)
        ).rowcount,
        "resumes": db.execute(
            delete(Resume).where(Resume.user_id == user_id)
        ).rowcount,
        "preferences": db.execute(
            delete(Preference).where(Preference.user_id == user_id)
        ).rowcount,
        "standard_answers": db.execute(
            delete(AnswerProfile).where(AnswerProfile.user_id == user_id)
        ).rowcount,
        "learned_answers": db.execute(
            delete(LearnedAnswer).where(LearnedAnswer.user_id == user_id)
        ).rowcount,
    }

    return counts, files


def delete_user_data(user_id: int) -> dict:
    """Remove resumes (and files), preferences, matches, approvals,
    applications and workflow checkpoints.

    The account, its sign-in tokens, the run list and the audit log stay.
    Audit events keep their type and time; any content inside them
    (drafts, answers, profile data) is redacted.
    """

    with SessionLocal() as db:
        threads = _thread_ids(db, user_id)
        counts, files = _delete_content(db, user_id)
        db.commit()

    counts["checkpoints"] = _delete_checkpoints(threads)
    counts["audit_events_redacted"] = redact_user_audit_details(user_id)
    _delete_files(files)

    return counts


def delete_user_account(user_id: int) -> dict:
    """Delete everything about the user, the account itself included."""

    with SessionLocal() as db:
        threads = _thread_ids(db, user_id)
        counts, files = _delete_content(db, user_id)

        counts["audit_events"] = db.execute(
            delete(AuditEvent).where(AuditEvent.user_id == user_id)
        ).rowcount
        counts["runs"] = db.execute(
            delete(AgentRun).where(AgentRun.user_id == user_id)
        ).rowcount
        db.execute(delete(RefreshToken).where(RefreshToken.user_id == user_id))
        db.execute(delete(ExtensionToken).where(ExtensionToken.user_id == user_id))
        db.execute(delete(MailSettings).where(MailSettings.user_id == user_id))
        db.execute(delete(ExtensionPairingCode).where(ExtensionPairingCode.user_id == user_id))
        counts["account"] = db.execute(
            delete(User).where(User.id == user_id)
        ).rowcount

        db.commit()

    counts["checkpoints"] = _delete_checkpoints(threads)
    _delete_files(files)

    # Remove the now-empty upload folder of this user.
    try:
        from core.config import settings

        Path(settings.UPLOAD_DIR, str(user_id)).rmdir()
    except OSError:
        pass

    return counts
