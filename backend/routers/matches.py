
import logging
from uuid import uuid4

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict

from agents.runner import interrupt_payload, start_workflow
from core.dependencies import get_current_user
from services.approval_repository import (
    application_exists,
    get_pending_approval_for_match,
)
from services.match_repository import (
    get_user_match,
    get_user_matches,
    set_match_status,
)
from services.preferences_repository import (
    get_user_preferences,
    preferences_to_dict,
)
from services.resume_repository import get_latest_active_resume


router = APIRouter(
    prefix="/api/v1/matches",
    tags=["Matches"]
)

logger = logging.getLogger(__name__)


@router.get("")
def get_matches(
    status: str | None = Query(
        default=None, description="new, shortlisted, rejected or applied"
    ),
    min_score: float | None = Query(default=None, ge=0, le=100),
    limit: int = Query(default=50, ge=1, le=200),
    current_user=Depends(get_current_user)
):
    """Ranked matches with score, matched skills, gaps and a reason."""

    matches = get_user_matches(
        user_id=current_user["id"],
        status=status,
        min_score=min_score,
        limit=limit,
    )

    return {"total": len(matches), "matches": matches}


@router.get("/{match_id}")
def get_match(match_id: int, current_user=Depends(get_current_user)):
    match = get_user_match(current_user["id"], match_id)

    if match is None:
        raise HTTPException(status_code=404, detail="Job match not found.")

    return match


class MatchStatusUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["new", "shortlisted", "rejected"]


@router.patch("/{match_id}")
def update_match_status(
    match_id: int,
    data: MatchStatusUpdate,
    current_user=Depends(get_current_user),
):
    """Shortlist or dismiss a match. Dismissed jobs are not suggested again."""

    user_id = current_user["id"]
    match = get_user_match(user_id, match_id)

    if match is None:
        raise HTTPException(status_code=404, detail="Job match not found.")

    if match["status"] == "applied":
        raise HTTPException(
            status_code=409,
            detail="This match already has an application.",
        )

    set_match_status(match_id, user_id, data.status)

    return get_user_match(user_id, match_id)


@router.post("/{match_id}/prepare")
def prepare_match(
    match_id: int,
    current_user=Depends(get_current_user)
):
    """Draft the application for one match and open a pending approval.

    Nothing is sent: the response contains the draft for review, and
    POST /approvals/{approval_id}/decision approves, edits or rejects it.
    """

    user_id = current_user["id"]

    match = get_user_match(user_id, match_id)

    if match is None:
        raise HTTPException(status_code=404, detail="Job match not found.")

    if match["status"] == "applied" or application_exists(user_id, match["job_id"]):
        raise HTTPException(
            status_code=409,
            detail="You already have an application for this job.",
        )

    pending = get_pending_approval_for_match(user_id, match_id)

    if pending is not None:
        return {
            "message": "A pending approval already exists for this match.",
            "match_id": match_id,
            "approval_id": pending["approval_id"],
            "status": "waiting_for_approval",
            "review": pending,
        }

    resume = get_latest_active_resume(user_id)

    if resume is None or not resume.parsed_json:
        raise HTTPException(
            status_code=404,
            detail="Please upload a resume before preparing an application."
        )

    preferences = get_user_preferences(user_id)

    selected_job = {
        "match_id": match["match_id"],
        "db_job_id": match["job_id"],
        "score": match["score"],
        "rationale": match["rationale"],
        "matched_skills": match["matched_skills"],
        "gaps": match["gaps"],
    }

    thread_id = str(uuid4())

    initial_state = {
        "user_id": user_id,
        "workflow_mode": "prepare",
        "resume_id": resume.id,
        "profile": resume.parsed_json,
        "job_preferences": (
            preferences_to_dict(preferences) if preferences else {}
        ),
        "selected_job": selected_job,
    }

    try:
        result = start_workflow(initial_state=initial_state, thread_id=thread_id)
    except Exception:
        logger.exception(
            "Failed to prepare match_id=%s for user_id=%s", match_id, user_id
        )
        raise HTTPException(
            status_code=502,
            detail="Failed to prepare the application. Please try again.",
        )

    review = interrupt_payload(result)

    return {
        "message": (
            "Application drafted. Review it and approve, edit or reject."
            if review else "Application preparation finished."
        ),
        "match_id": match_id,
        "run_id": result.get("run_id"),
        "thread_id": thread_id,
        "approval_id": result.get("approval_id") or (review or {}).get("approval_id"),
        "status": result["run_status"],
        "final_status": result.get("final_status"),
        "review": review,
    }
