
import asyncio
from typing import Literal
import json
import logging
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse

from agents.runner import get_workflow_state, run_workflow_in_background
from core.dependencies import get_current_user
from services.agent_run_repository import (
    TERMINAL_STATUSES,
    create_agent_run_if_idle,
    get_agent_run,
    list_agent_runs,
)
from services.audit_repository import get_audit_events
from services.preferences_repository import (
    get_user_preferences,
    preferences_to_dict,
)
from services.resume_repository import get_latest_active_resume


router = APIRouter(
    prefix="/api/v1/agent",
    tags=["Agent"]
)

logger = logging.getLogger(__name__)


@router.post("/runs", status_code=status.HTTP_202_ACCEPTED)
def start_agent_run(
    background_tasks: BackgroundTasks,
    current_user=Depends(get_current_user)
):
    """Start a discovery + matching run. Returns immediately with a run_id;
    poll GET /runs/{id} or stream GET /runs/{id}/events."""

    user_id = current_user["id"]

    resume = get_latest_active_resume(user_id)

    if resume is None:
        raise HTTPException(
            status_code=404,
            detail="Please upload a resume before starting a job search."
        )

    preferences = get_user_preferences(user_id)

    if preferences is None:
        raise HTTPException(
            status_code=404,
            detail="Please save your job preferences before starting a job search."
        )

    thread_id = str(uuid4())
    run_id, active = create_agent_run_if_idle(user_id=user_id, thread_id=thread_id)

    if active is not None:
        raise HTTPException(
            status_code=409,
            detail=f"A job search is already running (run_id={active.id})."
        )

    initial_state = {
        "user_id": user_id,
        "workflow_mode": "discover",
        "resume_id": resume.id,
        "profile": resume.parsed_json or {},
        "job_preferences": preferences_to_dict(preferences),
    }

    background_tasks.add_task(
        run_workflow_in_background,
        initial_state,
        thread_id,
        run_id,
    )

    return {
        "message": "Job search started.",
        "run_id": run_id,
        "thread_id": thread_id,
        "status": "running",
    }


@router.get("/runs")
def list_runs(
    limit: int = Query(default=20, ge=1, le=100),
    mode: Literal["discover", "prepare"] | None = Query(
        default=None,
        description="discover = job searches, prepare = application drafts; omit for both",
    ),
    current_user=Depends(get_current_user),
):
    """The user's recent runs, newest first."""

    runs = list_agent_runs(current_user["id"], limit=limit, workflow_mode=mode)

    return {"total": len(runs), "runs": runs}


@router.get("/runs/{run_id}")
def get_agent_run_details(
    run_id: int,
    current_user=Depends(get_current_user)
):
    user_id = current_user["id"]
    agent_run = get_agent_run(run_id=run_id, user_id=user_id)

    if agent_run is None:
        raise HTTPException(status_code=404, detail="Agent run not found.")

    steps = [
        {
            "event_type": event["event_type"],
            "agent": (event["detail"] or {}).get("agent"),
            "detail": event["detail"],
            "created_at": event["created_at"],
        }
        for event in get_audit_events(user_id=user_id, run_id=run_id)
    ]

    result = None

    if agent_run.status in TERMINAL_STATUSES:
        try:
            state = get_workflow_state(agent_run.thread_id)
            result = {
                "workflow_mode": state.get("workflow_mode"),
                "final_status": state.get("final_status"),
                "jobs_found": len(state.get("jobs") or []),
                "matches": state.get("matches") or [],
                "approval_id": state.get("approval_id"),
                "application_result": state.get("application_result"),
            }
        except Exception:  # noqa: BLE001 - old/foreign checkpoints
            logger.exception("Could not read state for run %s", run_id)

    return {
        "run_id": agent_run.id,
        "thread_id": agent_run.thread_id,
        "status": agent_run.status,
        "error": agent_run.error,
        "started_at": agent_run.started_at,
        "finished_at": agent_run.finished_at,
        "steps": steps,
        "result": result,
    }


@router.get("/runs/{run_id}/events")
async def stream_agent_run_events(
    run_id: int,
    current_user=Depends(get_current_user)
):
    """Server-sent events: one event per audit record, until the run ends."""

    user_id = current_user["id"]

    if get_agent_run(run_id=run_id, user_id=user_id) is None:
        raise HTTPException(status_code=404, detail="Agent run not found.")

    async def event_stream():
        last_id = None
        idle_seconds = 0

        while idle_seconds < 900:
            events = await asyncio.to_thread(
                get_audit_events, user_id, run_id, last_id
            )

            for event in events:
                last_id = event["id"]
                yield (
                    f"id: {event['id']}\n"
                    f"event: {event['event_type']}\n"
                    f"data: {json.dumps(event, default=str)}\n\n"
                )

            run = await asyncio.to_thread(get_agent_run, run_id, user_id)

            if run is None or run.status in TERMINAL_STATUSES:
                yield (
                    "event: run_finished\n"
                    f"data: {json.dumps({'run_id': run_id, 'status': run.status if run else None})}\n\n"
                )
                return

            if not events:
                yield ": keep-alive\n\n"

            await asyncio.sleep(1)
            idle_seconds += 1

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no"
        }
    )
