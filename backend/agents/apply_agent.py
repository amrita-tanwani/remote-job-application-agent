"""
Apply agent: check_duplicate -> open_apply_form -> submit_application
(interrupt for approval) -> save_application.
"""

from services.approval_repository import (
    compute_needs_user,
    get_approval,
    get_or_create_approval,
)
from services.audit_repository import safe_log_audit_event
from tools.application_tools import (
    check_duplicate,
    open_apply_form,
    submit_application,
)


# Outcomes after which the graph re-enters this node to ask the user again.
RETRY_STATUSES = {"needs_user", "daily_cap_reached"}


def apply_agent(state: dict) -> dict:
    user_id = state["user_id"]
    run_id = state.get("run_id")
    thread_id = state["thread_id"]

    selected_job = state.get("selected_job") or {}
    match_id = selected_job.get("match_id")
    job_id = selected_job.get("db_job_id")

    draft = state.get("application_draft")
    job_details = state.get("job_details") or {}

    if not isinstance(match_id, int) or not isinstance(job_id, int):
        raise ValueError("A valid selected match is required.")

    if not isinstance(draft, dict):
        raise ValueError("An application draft is required.")

    # --- everything below until interrupt() must be idempotent ----------

    if check_duplicate(user_id, job_id):
        return {
            "final_status": "duplicate",
            "application_result": {
                "status": "duplicate",
                "message": "You already have an application for this job.",
            },
        }

    form = open_apply_form(job_details)

    payload = {
        "run_id": run_id,
        "match_id": match_id,
        "job_id": job_id,
        "mode": "assisted",
        "job": {
            "title": job_details.get("title"),
            "company": job_details.get("company"),
            "apply_url": form.get("apply_url"),
            "source": job_details.get("source"),
            "remote_scope": job_details.get("remote_scope"),
            "bot_restricted_site": form.get("bot_restricted_site", False),
        },
        "match": {
            "score": selected_job.get("score"),
            "rationale": selected_job.get("rationale"),
            "matched_skills": selected_job.get("matched_skills", []),
            "gaps": selected_job.get("gaps", []),
        },
        "application_draft": draft,
    }

    approval_id, created = get_or_create_approval(
        user_id=user_id,
        match_id=match_id,
        thread_id=thread_id,
        payload=payload,
    )

    if created and run_id is not None:
        safe_log_audit_event(
            user_id=user_id,
            run_id=run_id,
            event_type="approval_requested",
            actor="agent",
            detail={"approval_id": approval_id, "match_id": match_id, "job_id": job_id},
        )

    approval = get_approval(approval_id, user_id)

    if approval is None or approval["status"] != "pending":
        status = approval["status"] if approval else "invalid"
        return {
            "approval_id": approval_id,
            "final_status": status,
            "application_result": {"status": status},
        }

    review = {
        "message": (
            "Review the application. Nothing is sent until you approve it. "
            "You can edit the cover note and answers."
        ),
        "approval_id": approval_id,
        "job": approval["job"],
        "match": approval["match"],
        "draft": approval["draft"],
        "missing_information": compute_needs_user(approval["draft"]),
        "expires_at": approval["expires_at"],
    }

    # --- human decision ------------------------------------------------
    result = submit_application(
        user_id=user_id,
        approval_id=approval_id,
        review=review,
    )

    if run_id is not None:
        safe_log_audit_event(
            user_id=user_id,
            run_id=run_id,
            event_type="approval_decision_processed",
            actor="user",
            # IDs and outcome only: the result can hold the cover note and
            # screening answers, which never belong in the audit log.
            detail={
                "approval_id": approval_id,
                "status": result.get("status"),
                "application_id": result.get("application_id"),
                "missing_count": len(result.get("missing_information") or []),
            },
        )

    return {
        "approval_id": approval_id,
        "final_status": result.get("status", "unknown"),
        "application_result": result,
    }
