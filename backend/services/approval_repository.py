"""
Approvals and applications.

Rules enforced here (not in prompts):
- An application row can only be created from an approval whose status is
  "approved" and which belongs to the same user (HITL-1, APPLY-4).
- One application per (user, job) - also enforced by a unique key.
- Approved applications per UTC day are capped by preferences.daily_cap.
- Expired approvals are never approved.
"""

from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from core.config import settings
from database.connection import SessionLocal
from database.models import Application, Approval, Job, JobMatch, Preference


def get_current_time():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _expire_if_needed(approval: Approval, now: datetime) -> bool:
    if approval.status == "pending" and approval.expires_at <= now:
        approval.status = "expired"
        approval.decided_at = now
        return True

    return False


def compute_needs_user(draft: dict) -> list[str]:
    """Questions that still have no answer, plus an empty cover note."""

    answers = draft.get("answers") or {}
    pending = []

    for question in draft.get("needs_user") or []:
        answer = answers.get(question)

        if not isinstance(answer, str) or not answer.strip():
            pending.append(question)

    if not str(draft.get("cover_note") or "").strip():
        pending.append("Cover note")

    return pending


def _serialize_approval(approval: Approval, match=None, job=None):
    payload = approval.draft_json or {}

    data = {
        "approval_id": approval.id,
        "match_id": approval.match_id,
        "thread_id": approval.thread_id,
        "status": approval.status,
        "draft": payload.get("application_draft", {}),
        "job": payload.get("job", {}),
        "match": payload.get("match", {}),
        "mode": payload.get("mode", "assisted"),
        "decided_at": (
            approval.decided_at.isoformat() if approval.decided_at else None
        ),
        "expires_at": approval.expires_at.isoformat(),
    }

    if job is not None:
        data["job"] = {
            **data["job"],
            "job_id": job.id,
            "title": job.title,
            "company": job.company,
            "apply_url": job.apply_url,
        }

    if match is not None:
        data["match"] = {
            **data["match"],
            "score": match.score,
            "rationale": match.rationale,
        }

    return data


def get_or_create_approval(
    user_id: int,
    match_id: int,
    thread_id: str,
    payload: dict,
) -> tuple[int, bool]:
    """Idempotent: re-running the apply node reuses the same approval."""

    if not thread_id:
        raise ValueError("Thread ID is required.")

    if not isinstance(payload, dict):
        raise ValueError("Approval payload must be a dictionary.")

    with SessionLocal() as db:
        match = db.get(JobMatch, match_id)

        if match is None or match.user_id != user_id:
            raise ValueError("Invalid match for this user.")

        existing = db.scalar(
            select(Approval).where(
                Approval.user_id == user_id,
                Approval.match_id == match_id,
                Approval.thread_id == thread_id,
            )
        )

        if existing is not None:
            return existing.id, False

        approval = Approval(
            user_id=user_id,
            match_id=match_id,
            thread_id=thread_id,
            draft_json=payload,
            status="pending",
            expires_at=get_current_time() + timedelta(
                hours=settings.APPROVAL_EXPIRY_HOURS
            ),
        )

        db.add(approval)
        db.commit()

        return approval.id, True


def get_approval(approval_id: int, user_id: int):
    with SessionLocal() as db:
        approval = db.scalar(
            select(Approval).where(
                Approval.id == approval_id,
                Approval.user_id == user_id,
            )
        )

        if approval is None:
            return None

        if _expire_if_needed(approval, get_current_time()):
            db.commit()

        return _serialize_approval(approval)


def get_pending_approval_for_match(user_id: int, match_id: int):
    with SessionLocal() as db:
        approvals = db.scalars(
            select(Approval).where(
                Approval.user_id == user_id,
                Approval.match_id == match_id,
                Approval.status == "pending",
            ).order_by(Approval.id.desc())
        ).all()

        now = get_current_time()
        result = None

        for approval in approvals:
            if _expire_if_needed(approval, now):
                continue

            if result is None:
                result = _serialize_approval(approval)

        db.commit()

        return result


def apply_draft_edits(approval_id: int, user_id: int, edits: dict | None):
    """Merge user edits into the pending draft and recompute needs_user."""

    with SessionLocal() as db:
        approval = db.scalar(
            select(Approval).where(
                Approval.id == approval_id,
                Approval.user_id == user_id,
            )
        )

        if approval is None:
            raise ValueError("Approval not found for this user.")

        if _expire_if_needed(approval, get_current_time()):
            db.commit()
            raise ValueError("Approval has expired.")

        if approval.status != "pending":
            raise ValueError("Only pending approvals can be edited.")

        payload = dict(approval.draft_json or {})
        draft = dict(payload.get("application_draft") or {})

        # needs_user keeps the original list of questions; compute_needs_user
        # filters out those that now have an answer.
        draft.setdefault("needs_user", [])
        draft.setdefault("answers", {})

        if edits:
            cover_note = edits.get("cover_note")

            if cover_note is not None:
                if not isinstance(cover_note, str):
                    raise ValueError("cover_note must be a string.")
                draft["cover_note"] = cover_note.strip()

            new_answers = edits.get("answers")

            if new_answers is not None:
                if not isinstance(new_answers, dict) or not all(
                    isinstance(k, str) and isinstance(v, str)
                    for k, v in new_answers.items()
                ):
                    raise ValueError("answers must map strings to strings.")

                merged = dict(draft["answers"])
                merged.update({
                    key.strip(): value.strip()
                    for key, value in new_answers.items()
                    if key.strip()
                })
                draft["answers"] = merged

        payload["application_draft"] = draft
        approval.draft_json = payload
        db.commit()

        return {
            **draft,
            "missing": compute_needs_user(draft),
        }


def set_approval_status(approval_id: int, user_id: int, status: str):
    if status not in ("approved", "rejected", "expired"):
        raise ValueError("Invalid approval status.")

    with SessionLocal() as db:
        approval = db.scalar(
            select(Approval).where(
                Approval.id == approval_id,
                Approval.user_id == user_id,
            )
        )

        if approval is None:
            raise ValueError("Approval record does not exist.")

        now = get_current_time()

        if _expire_if_needed(approval, now):
            db.commit()
            raise ValueError("Approval has expired.")

        if approval.status != "pending":
            raise ValueError("Approval has already been decided.")

        approval.status = status
        approval.decided_at = now
        db.commit()

        return approval.id


def count_approved_today(user_id: int) -> int:
    start_of_day = get_current_time().replace(
        hour=0, minute=0, second=0, microsecond=0
    )

    with SessionLocal() as db:
        return db.scalar(
            select(func.count(Approval.id)).where(
                Approval.user_id == user_id,
                Approval.status == "approved",
                Approval.decided_at >= start_of_day,
            )
        ) or 0


def get_daily_cap(user_id: int) -> int | None:
    with SessionLocal() as db:
        preference = db.get(Preference, user_id)
        return preference.daily_cap if preference else None


def daily_cap_reached(user_id: int) -> bool:
    cap = get_daily_cap(user_id)
    return cap is not None and count_approved_today(user_id) >= cap


def application_exists(user_id: int, job_id: int) -> bool:
    with SessionLocal() as db:
        return db.scalar(
            select(Application.id).where(
                Application.user_id == user_id,
                Application.job_id == job_id,
            )
        ) is not None


def save_application(approval_id: int, user_id: int, mode: str = "assisted"):
    """Create the application record. Only possible for an APPROVED approval."""

    with SessionLocal() as db:
        approval = db.scalar(
            select(Approval).where(
                Approval.id == approval_id,
                Approval.user_id == user_id,
            )
        )

        if approval is None:
            return {"status": "invalid", "message": "Approval not found."}

        if approval.status != "approved":
            return {
                "status": "not_approved",
                "message": "Applications can only be saved after approval.",
            }

        match = db.get(JobMatch, approval.match_id)

        if match is None or match.user_id != user_id:
            return {"status": "invalid", "message": "Job match is invalid."}

        job = db.get(Job, match.job_id)

        if job is None:
            return {"status": "invalid", "message": "Job no longer exists."}

        payload = dict(approval.draft_json or {})
        draft = dict(payload.get("application_draft") or {})

        if compute_needs_user(draft):
            return {
                "status": "needs_user",
                "message": "Required application information is still missing.",
            }

        final_payload = {
            "mode": mode,
            "approval_id": approval.id,
            "job": {
                "job_id": job.id,
                "title": job.title,
                "company": job.company,
                "apply_url": job.apply_url,
                "source": job.source,
            },
            "cover_note": draft.get("cover_note", ""),
            "answers": draft.get("answers", {}),
        }

        application = Application(
            user_id=user_id,
            match_id=match.id,
            job_id=job.id,
            mode=mode,
            # Assisted mode: the packet is prepared; the user submits it
            # on the employer's site and can mark it submitted afterwards.
            status="prepared",
            payload_json=final_payload,
        )

        match.status = "applied"
        db.add(application)

        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            return {
                "status": "duplicate",
                "message": "An application for this job already exists.",
            }

        return {
            "status": "prepared",
            "application_id": application.id,
            "apply_url": job.apply_url,
            "payload": final_payload,
        }


def get_user_approvals(
    user_id: int,
    status: str | None = None,
    limit: int = 50,
    cursor: int | None = None,
):
    with SessionLocal() as db:
        statement = (
            select(Approval, JobMatch, Job)
            .join(JobMatch, Approval.match_id == JobMatch.id)
            .join(Job, JobMatch.job_id == Job.id)
            .where(Approval.user_id == user_id)
        )

        if cursor is not None:
            statement = statement.where(Approval.id < cursor)

        statement = statement.order_by(Approval.id.desc())

        now = get_current_time()
        approvals = []

        for approval, match, job in db.execute(statement).all():
            _expire_if_needed(approval, now)

            if status and approval.status != status:
                continue

            approvals.append(_serialize_approval(approval, match, job))

            if len(approvals) >= limit:
                break

        db.commit()

        return approvals


def expire_due_approvals() -> list[dict]:
    """HITL-3 in the background: expire every pending approval past its
    deadline. Returns [{approval_id, user_id, thread_id}] of those changed."""

    now = get_current_time()

    with SessionLocal() as db:
        due = db.scalars(
            select(Approval).where(
                Approval.status == "pending",
                Approval.expires_at <= now,
            )
        ).all()

        expired = []

        for approval in due:
            if _expire_if_needed(approval, now):
                expired.append({
                    "approval_id": approval.id,
                    "user_id": approval.user_id,
                    "thread_id": approval.thread_id,
                })

        db.commit()

        return expired
