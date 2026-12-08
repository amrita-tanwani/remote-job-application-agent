
import threading
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update

from core.config import settings
from database.connection import SessionLocal
from database.models import AgentRun


TERMINAL_STATUSES = {"completed", "failed", "waiting_for_approval", "expired"}

# Check-then-insert must be atomic so two quick clicks can't start two runs
# (single process; see README).
_start_lock = threading.Lock()


def get_current_time():
    """Return current UTC time without timezone info for SQLite."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


WORKFLOW_MODES = ("discover", "prepare")


def create_agent_run(user_id: int, thread_id: str, workflow_mode: str):
    """Create a new agent workflow run."""

    if workflow_mode not in WORKFLOW_MODES:
        raise ValueError(f"Unknown workflow_mode: {workflow_mode!r}")

    with SessionLocal() as db:
        agent_run = AgentRun(
            user_id=user_id,
            thread_id=thread_id,
            workflow_mode=workflow_mode,
            status="running",
            started_at=get_current_time()
        )

        db.add(agent_run)
        db.commit()
        db.refresh(agent_run)

        return agent_run.id


def get_agent_run(run_id: int, user_id: int):
    """Get an agent run belonging to a specific user."""

    with SessionLocal() as db:
        statement = select(AgentRun).where(
            AgentRun.id == run_id,
            AgentRun.user_id == user_id
        )

        return db.scalars(statement).first()


def create_agent_run_if_idle(user_id: int, thread_id: str):
    """Create a job-search run unless one is already running.

    Returns (run_id, None) on success or (None, active_run) when busy.
    """

    with _start_lock:
        active = get_active_run(user_id)

        if active is not None:
            return None, active

        return create_agent_run(
            user_id=user_id, thread_id=thread_id, workflow_mode="discover"
        ), None


def get_active_run(user_id: int, max_age_minutes: int | None = None):
    """A job search of this user that is still running (and not stale).

    Drafting an application is a short, synchronous request and never
    blocks a search.
    """

    max_age = max_age_minutes or settings.RUN_TIMEOUT_MINUTES
    cutoff = get_current_time() - timedelta(minutes=max_age)

    with SessionLocal() as db:
        return db.scalars(
            select(AgentRun).where(
                AgentRun.user_id == user_id,
                AgentRun.workflow_mode == "discover",
                AgentRun.status == "running",
                AgentRun.started_at >= cutoff,
            ).order_by(AgentRun.id.desc())
        ).first()


def update_agent_run(
    run_id: int,
    status: str,
    error: str | None = None
):
    """Update the status of an agent workflow run."""

    with SessionLocal() as db:
        agent_run = db.get(AgentRun, run_id)

        if agent_run is None:
            return False

        agent_run.status = status
        agent_run.error = error

        if status in ("completed", "failed", "expired"):
            agent_run.finished_at = get_current_time()

        db.commit()

        return True


def list_agent_runs(user_id: int, limit: int = 20, workflow_mode: str | None = None):
    """The user's most recent runs, newest first. Filter by workflow_mode
    ("discover" = job searches, "prepare" = application drafts)."""

    with SessionLocal() as db:
        query = select(AgentRun).where(AgentRun.user_id == user_id)

        if workflow_mode:
            query = query.where(AgentRun.workflow_mode == workflow_mode)

        runs = db.scalars(query.order_by(AgentRun.id.desc()).limit(limit)).all()

        return [
            {
                "run_id": run.id,
                "status": run.status,
                "workflow_mode": run.workflow_mode,
                "error": run.error,
                "started_at": run.started_at.isoformat() if run.started_at else None,
                "finished_at": run.finished_at.isoformat() if run.finished_at else None,
            }
            for run in runs
        ]


def fail_running_runs(reason: str, older_than_minutes: int | None = None) -> list[int]:
    """Mark runs still "running" as failed. With older_than_minutes, only
    job searches started before that; without, all runs (used at startup,
    when no worker can still be executing them). Returns the run IDs changed.

    The timeout never touches application drafts: their started_at is when
    the draft was made, and resuming one after approval (hours later) sets
    it back to "running" for a few seconds.
    """

    now = get_current_time()

    with SessionLocal() as db:
        query = select(AgentRun.id).where(AgentRun.status == "running")

        if older_than_minutes is not None:
            query = query.where(
                AgentRun.workflow_mode == "discover",
                AgentRun.started_at < now - timedelta(minutes=older_than_minutes),
            )

        ids = list(db.scalars(query).all())

        if ids:
            db.execute(
                update(AgentRun)
                .where(AgentRun.id.in_(ids), AgentRun.status == "running")
                .values(status="failed", error=reason, finished_at=now)
            )
            db.commit()

        return ids


def get_run_by_thread(thread_id: str):
    with SessionLocal() as db:
        return db.scalars(
            select(AgentRun)
            .where(AgentRun.thread_id == thread_id)
            .order_by(AgentRun.id.desc())
        ).first()
