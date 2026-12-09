"""
Apply tools: check_duplicate, open_apply_form, submit_application,
save_application.

submit_application is the ONLY place that pauses for a human decision
(LangGraph interrupt). Nothing reaches save_application without an approval
row whose status is "approved" - that check lives in the repository, not in a
prompt, so a misrouted agent still cannot submit.
"""

from urllib.parse import urlparse

from langgraph.types import interrupt

from services.approval_repository import (
    apply_draft_edits,
    application_exists,
    count_approved_today,
    daily_cap_reached,
    get_daily_cap,
    get_approval,
    save_application as save_application_record,
    set_approval_status,
)
from services.match_repository import set_match_status


# Sites whose terms prohibit bots: never automated, hand-off only (PRD).
BOT_RESTRICTED_HOSTS = ("linkedin.com", "indeed.com", "glassdoor.com")


def check_duplicate(user_id: int, job_id: int) -> bool:
    """APPLY-4: never apply to the same job twice for one user."""

    return application_exists(user_id, job_id)


def open_apply_form(job_details: dict) -> dict:
    """Assisted mode (APPLY-1): validate and return the employer's apply link.

    Automatic form submission (APPLY-2, Playwright) is not enabled in v1, so
    this never logs in, fills forms or touches CAPTCHAs (APPLY-3).
    """

    apply_url = str(job_details.get("apply_url") or "").strip()
    parsed = urlparse(apply_url)

    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return {
            "status": "needs_user",
            "mode": "assisted",
            "message": "The job has no valid apply link; find it on the posting.",
            "apply_url": None,
        }

    host = parsed.netloc.lower()

    return {
        "status": "ready",
        "mode": "assisted",
        "apply_url": apply_url,
        "bot_restricted_site": any(
            host == blocked or host.endswith("." + blocked)
            for blocked in BOT_RESTRICTED_HOSTS
        ),
        "message": (
            "Assisted hand-off: after approval, open the apply link and paste "
            "the approved cover note and answers."
        ),
    }


def submit_application(*, user_id: int, approval_id: int, review: dict) -> dict:
    """Pause for the user's decision, then act on it.

    The graph re-runs the calling node from its start on resume, so the
    work done before this call must be idempotent (it is: the approval is
    looked up by thread). interrupt() is called exactly once here.
    """

    decision = interrupt(review)

    if not isinstance(decision, dict):
        raise ValueError("Approval decision must be a dictionary.")

    choice = decision.get("decision")

    if choice not in ("approved", "rejected"):
        raise ValueError("Decision must be 'approved' or 'rejected'.")

    approval = get_approval(approval_id, user_id)

    if approval is None:
        return {"status": "invalid", "message": "Approval not found."}

    if approval["status"] != "pending":
        # Expired (HITL-3) or already decided: never submit.
        return {
            "status": approval["status"],
            "message": f"Approval is {approval['status']}; nothing was submitted.",
        }

    if choice == "rejected":
        set_approval_status(approval_id, user_id, "rejected")
        # Rejections are saved as ranking feedback (MATCH-3).
        set_match_status(approval["match_id"], user_id, "rejected")

        return {"status": "rejected", "message": "Application rejected by the user."}

    draft = apply_draft_edits(approval_id, user_id, decision.get("edited_draft"))

    if draft["missing"]:
        return {
            "status": "needs_user",
            "missing_information": draft["missing"],
            "message": "Please answer the missing questions, then approve again.",
        }

    if daily_cap_reached(user_id):
        cap = get_daily_cap(user_id)
        return {
            "status": "daily_cap_reached",
            "daily_cap": cap,
            "approved_today": count_approved_today(user_id),
            "message": (
                f"Daily limit reached: you've approved {cap} application"
                f"{'' if cap == 1 else 's'} today. Your answers are saved; approve "
                "this one tomorrow, or raise the daily limit in Preferences."
            ),
        }

    set_approval_status(approval_id, user_id, "approved")

    return save_application(user_id=user_id, approval_id=approval_id)


def save_application(*, user_id: int, approval_id: int) -> dict:
    """REC-1: store the approved application (assisted packet + apply link)."""

    return save_application_record(approval_id, user_id, mode="assisted")
