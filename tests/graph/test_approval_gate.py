"""
Graph tests: prove nothing is submitted without a recorded approval
(PRD definition of done), plus rejection, expiry, edits, duplicates and the
daily cap.
"""

from datetime import timedelta
from uuid import uuid4

from sqlalchemy import func, select, update

from agents.runner import interrupt_payload, resume_workflow, start_workflow
from database.connection import SessionLocal
from database.models import Application, Approval, JobMatch, Preference
from services.approval_repository import get_current_time
from tests.conftest import PROFILE


def _start_prepare(seeded):
    thread_id = str(uuid4())
    state = {
        "user_id": seeded["user_id"],
        "workflow_mode": "prepare",
        "resume_id": seeded["resume_id"],
        "profile": PROFILE,
        "job_preferences": {"titles": ["Backend Developer"]},
        "selected_job": {
            "match_id": seeded["match_id"],
            "db_job_id": seeded["job_id"],
            "score": 75.0,
            "rationale": "Good fit.",
        },
    }
    return thread_id, start_workflow(state, thread_id)


def _application_count(user_id):
    with SessionLocal() as db:
        return db.scalar(
            select(func.count(Application.id)).where(Application.user_id == user_id)
        )


def _answers_for(review):
    return {question: "Answered by user" for question in review["missing_information"]}


def test_prepare_pauses_and_saves_nothing(seeded):
    thread_id, result = _start_prepare(seeded)

    review = interrupt_payload(result)
    assert review is not None, "graph must pause for approval"
    assert result["run_status"] == "waiting_for_approval"
    assert review["draft"]["cover_note"]
    # salary / notice period are not in the resume -> flagged, not invented
    assert any("salary" in q.lower() for q in review["missing_information"])
    assert _application_count(seeded["user_id"]) == 0

    with SessionLocal() as db:
        approval = db.get(Approval, review["approval_id"])
        assert approval.status == "pending"
        assert approval.thread_id == thread_id


def test_approval_with_missing_answers_does_not_submit(seeded):
    thread_id, result = _start_prepare(seeded)
    review = interrupt_payload(result)

    result = resume_workflow(thread_id, {"decision": "approved"}, seeded["user_id"])

    assert result["final_status"] == "needs_user"
    assert interrupt_payload(result) is not None, "asks again for the answers"
    assert _application_count(seeded["user_id"]) == 0

    with SessionLocal() as db:
        assert db.get(Approval, review["approval_id"]).status == "pending"


def test_approve_with_answers_creates_one_application(seeded):
    thread_id, result = _start_prepare(seeded)
    review = interrupt_payload(result)

    result = resume_workflow(
        thread_id,
        {
            "decision": "approved",
            "edited_draft": {
                "answers": _answers_for(review),
                "cover_note": "Edited cover note by the user.",
            },
        },
        seeded["user_id"],
    )

    assert result["final_status"] == "prepared"
    assert interrupt_payload(result) is None
    assert _application_count(seeded["user_id"]) == 1

    with SessionLocal() as db:
        application = db.scalar(
            select(Application).where(Application.user_id == seeded["user_id"])
        )
        assert application.status == "prepared"
        assert application.mode == "assisted"
        assert application.payload_json["cover_note"] == "Edited cover note by the user."
        assert db.get(Approval, review["approval_id"]).status == "approved"
        assert db.get(JobMatch, seeded["match_id"]).status == "applied"

    # APPLY-4: a second attempt for the same job is refused.
    _, second = _start_prepare(seeded)
    assert second["final_status"] == "duplicate"
    assert _application_count(seeded["user_id"]) == 1


def test_reject_saves_feedback_and_no_application(seeded):
    thread_id, result = _start_prepare(seeded)
    review = interrupt_payload(result)

    result = resume_workflow(thread_id, {"decision": "rejected"}, seeded["user_id"])

    assert result["final_status"] == "rejected"
    assert _application_count(seeded["user_id"]) == 0

    with SessionLocal() as db:
        assert db.get(Approval, review["approval_id"]).status == "rejected"
        assert db.get(JobMatch, seeded["match_id"]).status == "rejected"


def test_expired_approval_is_never_submitted(seeded):
    thread_id, result = _start_prepare(seeded)
    review = interrupt_payload(result)

    with SessionLocal() as db:
        db.execute(
            update(Approval)
            .where(Approval.id == review["approval_id"])
            .values(expires_at=get_current_time() - timedelta(minutes=1))
        )
        db.commit()

    result = resume_workflow(
        thread_id,
        {"decision": "approved", "edited_draft": {"answers": _answers_for(review)}},
        seeded["user_id"],
    )

    assert result["final_status"] == "expired"
    assert _application_count(seeded["user_id"]) == 0


def test_daily_cap_blocks_submission(seeded):
    with SessionLocal() as db:
        db.execute(
            update(Preference)
            .where(Preference.user_id == seeded["user_id"])
            .values(daily_cap=1)
        )
        # One application already approved today (different match row).
        db.add(Approval(
            user_id=seeded["user_id"],
            match_id=seeded["match_id"],
            thread_id="earlier-thread",
            draft_json={},
            status="approved",
            decided_at=get_current_time(),
            expires_at=get_current_time() + timedelta(hours=1),
        ))
        db.commit()

    thread_id, result = _start_prepare(seeded)
    review = interrupt_payload(result)

    result = resume_workflow(
        thread_id,
        {"decision": "approved", "edited_draft": {"answers": _answers_for(review)}},
        seeded["user_id"],
    )

    assert result["final_status"] == "daily_cap_reached"
    assert _application_count(seeded["user_id"]) == 0


def test_other_user_cannot_resume(seeded):
    thread_id, _ = _start_prepare(seeded)

    try:
        resume_workflow(thread_id, {"decision": "approved"}, seeded["user_id"] + 999)
    except PermissionError:
        pass
    else:
        raise AssertionError("another user must not resume this workflow")

    assert _application_count(seeded["user_id"]) == 0
