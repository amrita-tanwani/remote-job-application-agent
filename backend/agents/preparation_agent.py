"""
Preparation agent (PREP-1/2): get_job_details -> get_profile -> draft_answers.
"""

from services.answer_profile_service import get_standard_answers
from tools.preparation_tools import draft_answers, get_job_details, get_profile


def preparation_agent(state: dict) -> dict:
    """Prepare an application draft for the selected job."""

    selected_job = state.get("selected_job")
    profile_source = state.get("profile")

    if not selected_job:
        raise ValueError("selected_job is required.")

    if not profile_source:
        raise ValueError("A parsed resume profile is required.")

    job_details = get_job_details(selected_job)

    if not job_details:
        raise ValueError("Selected job could not be retrieved.")

    profile = get_profile(profile_source)

    if not profile:
        raise ValueError("Resume profile could not be retrieved.")

    draft = draft_answers(
        job_details=job_details,
        profile=profile,
        questions=selected_job.get("screening_questions", []),
        preferences=state.get("job_preferences"),
        standard_answers=(
            get_standard_answers(state["user_id"]) if state.get("user_id") else None
        ),
    )

    return {
        "application_draft": draft.model_dump(),
        "job_details": {
            key: job_details.get(key)
            for key in ("id", "title", "company", "apply_url", "source", "remote_scope")
        },
    }
