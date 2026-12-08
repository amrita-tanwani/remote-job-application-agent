from typing import TypedDict


class AgentState(TypedDict, total=False):
    """Outer graph state (checkpointed in checkpoints.db).

    Kept deliberately small: full job descriptions live in the jobs table,
    the state only carries IDs and short summaries.
    """

    # Identification
    user_id: int
    run_id: int
    thread_id: str
    # "discover" (resume -> discovery -> matching) or
    # "prepare"  (preparation -> apply with approval gate)
    workflow_mode: str

    # Resume
    resume_id: int
    profile: dict

    # Preferences and discovery
    job_preferences: dict
    jobs: list[dict]

    # Matching
    matches: list[dict]

    # Preparation / approval / apply
    selected_match_id: int
    selected_job: dict
    job_details: dict
    application_draft: dict
    approval_id: int
    application_result: dict

    # Status
    final_status: str
    step_log: list[str]
