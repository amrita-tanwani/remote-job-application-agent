
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from database.connection import SessionLocal
from database.models import AgentRun


TERMINAL_STATUSES = {"completed", "failed", "waiting_for_approval"}


def get_current_time():
    """Return current UTC time without timezone info for SQLite."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def create_agent_run(user_id: int, thread_id: str):
    """Create a new agent workflow run."""

    with SessionLocal() as db:
        agent_run = AgentRun(
            user_id=user_id,
            thread_id=thread_id,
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


def get_active_run(user_id: int, max_age_minutes: int = 30):
    """A run of this user that is still running (and not stale)."""

    cutoff = get_current_time() - timedelta(minutes=max_age_minutes)

    with SessionLocal() as db:
        return db.scalars(
            select(AgentRun).where(
                AgentRun.user_id == user_id,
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

        if status in ("completed", "failed"):
            agent_run.finished_at = get_current_time()

        db.commit()

        return True


def list_agent_runs(user_id: int, limit: int = 20):
    """The user's most recent runs, newest first, with their workflow mode."""

    from database.models import AuditEvent

    with SessionLocal() as db:
        runs = db.scalars(
            select(AgentRun)
            .where(AgentRun.user_id == user_id)
            .order_by(AgentRun.id.desc())
            .limit(limit)
        ).all()

        modes = {}

        if runs:
            started = db.scalars(
                select(AuditEvent).where(
                    AuditEvent.user_id == user_id,
                    AuditEvent.event_type == "workflow_started",
                    AuditEvent.run_id.in_([run.id for run in runs]),
                )
            ).all()

            modes = {
                event.run_id: (event.detail_json or {}).get("workflow_mode")
                for event in started
            }

        return [
            {
                "run_id": run.id,
                "status": run.status,
                "workflow_mode": modes.get(run.id),
                "error": run.error,
                "started_at": run.started_at.isoformat() if run.started_at else None,
                "finished_at": run.finished_at.isoformat() if run.finished_at else None,
            }
            for run in runs
        ]
