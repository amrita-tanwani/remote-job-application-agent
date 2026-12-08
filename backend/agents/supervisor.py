"""
Supervisor: routes the run to the specialist agents and records every step.

Routing is deterministic (by workflow_mode) instead of being decided by an
LLM prompt. The previous LLM-routed supervisor could skip steps, re-run the
whole conversation on resume, or stop without searching; the order of steps
here is fixed by product rules, so code enforces it:

    discover: resume_agent -> discovery_agent -> matching_agent
    prepare:  preparation_agent -> apply_agent (approval gate, loops until
              the user approves with complete answers, rejects, or it expires)

The LLM is used inside the specialists where it adds value (resume parsing,
match scoring/rationale, cover note and answers).
"""

import logging
import time

from langgraph.errors import GraphInterrupt

from agents.apply_agent import RETRY_STATUSES, apply_agent
from agents.discovery_agent import discovery_agent
from agents.matching_agent import matching_agent
from agents.preparation_agent import preparation_agent
from agents.resume_agent import parse_profile
from services.audit_repository import safe_log_audit_event
from services.resume_parser import extract_resume_text
from services.resume_repository import get_user_resume, update_resume


logger = logging.getLogger(__name__)

WORKFLOW_MODES = {"discover", "prepare"}


def _audit(state, event_type, actor, detail):
    if state.get("run_id") is None or state.get("user_id") is None:
        return

    safe_log_audit_event(
        user_id=state["user_id"],
        run_id=state["run_id"],
        event_type=event_type,
        actor=actor,
        detail=detail,
    )


def _run_step(state, name, func):
    """Run one specialist with started/completed/failed audit events."""

    _audit(state, "agent_started", "agent", {"agent": name})
    started = time.monotonic()

    try:
        result = func(state)
    except GraphInterrupt:
        # This is how LangGraph pauses for approval; it is not a failure.
        _audit(state, "agent_paused_for_approval", "agent", {"agent": name})
        raise

    except Exception as error:
        _audit(state, "agent_failed", "agent", {
            "agent": name,
            "error": f"{type(error).__name__}: {error}"[:1000],
        })
        raise

    stats = result.pop("stats", None) if isinstance(result, dict) else None

    _audit(state, "agent_completed", "agent", {
        "agent": name,
        "duration_seconds": round(time.monotonic() - started, 2),
        "stats": stats,
    })

    return result


# ----------------------------------------------------------------------
# Nodes
# ----------------------------------------------------------------------

def supervisor_node(state):
    mode = state.get("workflow_mode")

    if mode not in WORKFLOW_MODES:
        raise ValueError(f"Unknown workflow_mode: {mode!r}")

    if mode == "prepare" and not state.get("selected_job"):
        raise ValueError("The prepare workflow requires a selected job.")

    _audit(state, "supervisor_routed", "agent", {"workflow_mode": mode})

    return {}


def route_from_supervisor(state):
    return "resume_agent" if state["workflow_mode"] == "discover" else "preparation_agent"


def resume_node(state):
    def run(state):
        profile = state.get("profile") or {}

        if profile.get("skills") or profile.get("summary"):
            return {"stats": {"reused_saved_profile": True}}

        resume = get_user_resume(state["user_id"], state["resume_id"])

        if resume is None:
            raise ValueError("The active resume could not be found.")

        text = resume.raw_text or extract_resume_text(resume.file_path)
        profile = parse_profile(text)
        update_resume(state["user_id"], resume.id, parsed_data=profile)

        return {"profile": profile, "stats": {"reused_saved_profile": False}}

    return _run_step(state, "resume_agent", run)


def discovery_node(state):
    return _run_step(state, "discovery_agent", discovery_agent)


def matching_node(state):
    def run(state):
        result = matching_agent(state)
        return {
            "matches": result["matches"],
            "final_status": "matches_ready" if result["matches"] else "no_matches",
            "stats": result.get("stats"),
        }

    return _run_step(state, "matching_agent", run)


def preparation_node(state):
    return _run_step(state, "preparation_agent", preparation_agent)


def apply_node(state):
    return _run_step(state, "apply_agent", apply_agent)


def route_after_apply(state):
    # Ask the user again (new interrupt) until the decision is final.
    return "apply_agent" if state.get("final_status") in RETRY_STATUSES else "__end__"
