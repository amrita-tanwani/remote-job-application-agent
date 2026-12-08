"""
Background housekeeping, run every MAINTENANCE_INTERVAL_SECONDS:

* runs still "running" past RUN_TIMEOUT_MINUTES are marked failed;
* pending approvals past their deadline expire (HITL-3), their paused
  workflow checkpoint is deleted and the run is marked "expired";
* in-memory caches are trimmed.

At startup every "running" run is failed: with a single process nothing
can still be executing it after a restart.
"""

import asyncio
import logging

from core.config import settings
from services.agent_run_repository import (
    fail_running_runs,
    get_run_by_thread,
    update_agent_run,
)
from services.approval_repository import expire_due_approvals
from services.audit_repository import safe_log_audit_event


logger = logging.getLogger(__name__)

RESTART_REASON = "Interrupted by a server restart. Start a new search."
TIMEOUT_REASON = "Timed out. Start a new search."


def recover_after_restart() -> int:
    ids = fail_running_runs(RESTART_REASON)

    if ids:
        logger.warning("Marked %d interrupted runs as failed", len(ids))

    return len(ids)


def _delete_checkpoint(thread_id: str):
    from agents.graph import job_application_graph

    try:
        job_application_graph.checkpointer.delete_thread(thread_id)
    except Exception:  # noqa: BLE001
        logger.exception("Could not delete checkpoint of an expired approval")


def sweep() -> dict:
    stale = fail_running_runs(TIMEOUT_REASON, settings.RUN_TIMEOUT_MINUTES)

    expired = expire_due_approvals()

    for item in expired:
        run = get_run_by_thread(item["thread_id"])

        if run is not None and run.status in ("waiting_for_approval", "running"):
            update_agent_run(run_id=run.id, status="expired")

        if run is not None:
            safe_log_audit_event(
                user_id=item["user_id"],
                run_id=run.id,
                event_type="approval_expired",
                actor="system",
                detail={"approval_id": item["approval_id"]},
            )

        _delete_checkpoint(item["thread_id"])

    from core import middleware
    from routers import approvals

    middleware.prune_rate_limits()
    approvals.prune_idempotency_cache()

    return {"stale_runs": len(stale), "expired_approvals": len(expired)}


async def maintenance_loop():
    while True:
        await asyncio.sleep(settings.MAINTENANCE_INTERVAL_SECONDS)

        try:
            result = await asyncio.to_thread(sweep)

            if any(result.values()):
                logger.info("Maintenance sweep: %s", result)
        except Exception:  # noqa: BLE001
            logger.exception("Maintenance sweep failed")
