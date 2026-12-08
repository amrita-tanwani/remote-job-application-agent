"""Append-only audit log (REC-2). No update or delete functions on purpose."""

import json
import logging

from sqlalchemy import select

from database.connection import SessionLocal
from database.models import AuditEvent


logger = logging.getLogger(__name__)


# Keys whose values are user-written or resume-derived content. The audit
# log records what happened (IDs, statuses, counts), never the content.
SENSITIVE_KEYS = {
    "payload", "final_payload", "draft", "application_draft", "edited_draft",
    "cover_note", "cover_letter", "answers", "screening_answers",
    "resume_text", "raw_text", "profile", "resume_data", "parsed_data",
    "password", "access_token", "refresh_token",
}
REDACTED = "[redacted]"


def scrub(value):
    """Replace sensitive values anywhere in a JSON-like structure."""

    if isinstance(value, dict):
        return {
            key: REDACTED if str(key).lower() in SENSITIVE_KEYS else scrub(item)
            for key, item in value.items()
        }

    if isinstance(value, list):
        return [scrub(item) for item in value]

    return value


def _json_safe(detail) -> dict:
    """Make sure the detail can be stored as JSON (datetimes, sets, ...)."""

    if not isinstance(detail, dict):
        detail = {"value": detail}

    return scrub(json.loads(json.dumps(detail, default=str)))


def redact_user_audit_details(user_id: int) -> int:
    """Privacy exception to append-only: scrub content from a user's events.

    Used by "delete my data". Event rows, types and times stay; only
    sensitive values inside detail_json are replaced. Returns rows changed.
    """

    changed = 0

    with SessionLocal() as db:
        events = db.scalars(
            select(AuditEvent).where(AuditEvent.user_id == user_id)
        ).all()

        for event in events:
            cleaned = scrub(event.detail_json or {})

            if cleaned != event.detail_json:
                event.detail_json = cleaned
                changed += 1

        db.commit()

    return changed


def log_audit_event(
    user_id: int,
    run_id: int,
    event_type: str,
    actor: str,
    detail: dict
):
    with SessionLocal() as db:
        event = AuditEvent(
            user_id=user_id,
            run_id=run_id,
            event_type=event_type,
            actor=actor,
            detail_json=_json_safe(detail)
        )

        db.add(event)
        db.commit()

        return event.id


def safe_log_audit_event(**kwargs):
    """Log an audit event without ever breaking the caller."""

    try:
        return log_audit_event(**kwargs)
    except Exception:  # noqa: BLE001
        logger.exception("Failed to write audit event %s", kwargs.get("event_type"))
        return None


def log_tool_call(
    user_id: int,
    run_id: int,
    tool_name: str,
    inputs: dict,
    outputs: dict,
    status: str
):
    return safe_log_audit_event(
        user_id=user_id,
        run_id=run_id,
        event_type="tool_call",
        actor="agent",
        detail={
            "tool_name": tool_name,
            "inputs": inputs,
            "outputs": outputs,
            "status": status
        }
    )


def _serialize(event: AuditEvent) -> dict:
    return {
        "id": event.id,
        "run_id": event.run_id,
        "event_type": event.event_type,
        "actor": event.actor,
        "detail": event.detail_json,
        "created_at": (
            event.created_at.isoformat()
            if event.created_at else None
        )
    }


def get_audit_events(user_id: int, run_id: int, after_id: int | None = None):
    """Audit events of one of the user's runs, oldest first."""

    with SessionLocal() as db:
        statement = select(AuditEvent).where(
            AuditEvent.user_id == user_id,
            AuditEvent.run_id == run_id
        )

        if after_id is not None:
            statement = statement.where(AuditEvent.id > after_id)

        events = db.scalars(statement.order_by(AuditEvent.id.asc())).all()

        return [_serialize(event) for event in events]


def list_audit_events(
    user_id: int,
    run_id: int | None = None,
    event_type: str | None = None,
    limit: int = 50,
    cursor: int | None = None,
):
    """Newest first, cursor = last seen event id."""

    with SessionLocal() as db:
        statement = select(AuditEvent).where(AuditEvent.user_id == user_id)

        if run_id is not None:
            statement = statement.where(AuditEvent.run_id == run_id)

        if event_type:
            statement = statement.where(AuditEvent.event_type == event_type)

        if cursor is not None:
            statement = statement.where(AuditEvent.id < cursor)

        statement = statement.order_by(AuditEvent.id.desc()).limit(limit)

        return [_serialize(event) for event in db.scalars(statement).all()]
