"""
Thin service interface around the graph (PRD: keep graph code behind a
service so LangGraph API changes stay contained).
"""

import logging
import threading

from langgraph.types import Command

from agents.graph import job_application_graph
from services.agent_run_repository import create_agent_run, update_agent_run
from services.audit_repository import safe_log_audit_event


logger = logging.getLogger(__name__)


def _config(thread_id: str) -> dict:
    return {"configurable": {"thread_id": thread_id}}


def interrupt_payload(result: dict):
    interrupts = result.get("__interrupt__") or []

    if not interrupts:
        return None

    return getattr(interrupts[0], "value", None)


def _finish(run_id: int, user_id: int, thread_id: str, result: dict, extra=None):
    paused = bool(result.get("__interrupt__"))
    status = "waiting_for_approval" if paused else "completed"

    update_agent_run(run_id=run_id, status=status)

    safe_log_audit_event(
        user_id=user_id,
        run_id=run_id,
        event_type=(
            "workflow_waiting_for_approval" if paused else "workflow_completed"
        ),
        actor="system",
        detail={
            "thread_id": thread_id,
            "final_status": result.get("final_status"),
            **(extra or {}),
        },
    )

    return status


def _fail(run_id: int, user_id: int, thread_id: str, error: Exception):
    message = f"{type(error).__name__}: {error}"[:2000]

    update_agent_run(run_id=run_id, status="failed", error=message)

    safe_log_audit_event(
        user_id=user_id,
        run_id=run_id,
        event_type="workflow_failed",
        actor="system",
        detail={"thread_id": thread_id, "error": message},
    )


def start_workflow(initial_state: dict, thread_id: str, run_id: int | None = None):
    """Run a workflow until it finishes or pauses for approval.

    Pass an existing run_id when the run row was created earlier (e.g. by the
    API before scheduling the work in the background).
    """

    user_id = initial_state["user_id"]

    if run_id is None:
        run_id = create_agent_run(
            user_id=user_id,
            thread_id=thread_id,
            workflow_mode=initial_state["workflow_mode"],
        )

    state = {**initial_state, "run_id": run_id, "thread_id": thread_id}

    safe_log_audit_event(
        user_id=user_id,
        run_id=run_id,
        event_type="workflow_started",
        actor="system",
        detail={
            "thread_id": thread_id,
            "workflow_mode": initial_state.get("workflow_mode"),
        },
    )

    try:
        result = job_application_graph.invoke(state, config=_config(thread_id))
    except Exception as error:
        logger.exception("Workflow %s failed", run_id)
        _fail(run_id, user_id, thread_id, error)
        raise

    result["run_status"] = _finish(run_id, user_id, thread_id, result)

    return result


def run_workflow_in_background(initial_state: dict, thread_id: str, run_id: int):
    """BackgroundTasks entry point: errors are recorded on the run, not raised."""

    try:
        start_workflow(initial_state, thread_id, run_id=run_id)
    except Exception:  # noqa: BLE001 - already recorded by start_workflow
        pass


def get_workflow_state(thread_id: str) -> dict:
    snapshot = job_application_graph.get_state(_config(thread_id))
    return dict(snapshot.values or {})


# One decision per paused workflow at a time. A second, concurrent decision
# (double click, two tabs) is refused instead of racing the first one and
# marking a successful run as failed. Single process.
_resume_locks: dict[str, threading.Lock] = {}
_resume_locks_guard = threading.Lock()


class WorkflowBusyError(Exception):
    pass


def resume_workflow(thread_id: str, decision: dict, expected_user_id: int):
    """Resume a paused workflow with Command(resume=decision)."""

    with _resume_locks_guard:
        lock = _resume_locks.setdefault(thread_id, threading.Lock())

    if not lock.acquire(blocking=False):
        raise WorkflowBusyError("This approval is already being processed.")

    try:
        return _resume_workflow(thread_id, decision, expected_user_id)
    finally:
        lock.release()
        with _resume_locks_guard:
            if _resume_locks.get(thread_id) is lock and not lock.locked():
                _resume_locks.pop(thread_id, None)


def _resume_workflow(thread_id: str, decision: dict, expected_user_id: int):

    if not isinstance(decision, dict):
        raise ValueError("Approval response must be a dictionary.")

    if decision.get("decision") not in ("approved", "rejected"):
        raise ValueError("Invalid approval decision.")

    config = _config(thread_id)
    snapshot = job_application_graph.get_state(config)

    if not snapshot.values:
        raise ValueError("Workflow checkpoint not found.")

    run_id = snapshot.values.get("run_id")
    user_id = snapshot.values.get("user_id")

    if run_id is None:
        raise ValueError("Workflow run ID not found.")

    if user_id != expected_user_id:
        raise PermissionError("Workflow does not belong to this user.")

    if not snapshot.next:
        raise ValueError("Workflow is not paused for approval.")

    update_agent_run(run_id=run_id, status="running")

    try:
        result = job_application_graph.invoke(Command(resume=decision), config=config)
    except Exception as error:
        logger.exception("Resuming workflow %s failed", run_id)
        _fail(run_id, user_id, thread_id, error)
        raise

    result["run_status"] = _finish(
        run_id, user_id, thread_id, result,
        extra={"decision": decision["decision"]},
    )

    return result
