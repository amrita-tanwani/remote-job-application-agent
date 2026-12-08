
import logging
import threading
import time
from collections import OrderedDict

from fastapi import APIRouter, Depends, Header, HTTPException, Query

from agents.runner import WorkflowBusyError, interrupt_payload, resume_workflow
from core.dependencies import get_current_user
from schemas.approval import ApprovalDecision
from services.approval_repository import get_approval, get_user_approvals


router = APIRouter(
    prefix="/api/v1/approvals",
    tags=["Approvals"]
)

logger = logging.getLogger(__name__)

# Idempotency-Key -> (stored_at, response). Single process, v1. Bounded by
# age and size so it can't grow without limit.
IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60
IDEMPOTENCY_MAX_ENTRIES = 10_000
_idempotency_cache: "OrderedDict[tuple[int, int, str], tuple[float, dict]]" = OrderedDict()
_idempotency_lock = threading.Lock()


def prune_idempotency_cache():
    cutoff = time.monotonic() - IDEMPOTENCY_TTL_SECONDS

    with _idempotency_lock:
        while _idempotency_cache:
            key, (stored_at, _) = next(iter(_idempotency_cache.items()))

            if stored_at >= cutoff and len(_idempotency_cache) <= IDEMPOTENCY_MAX_ENTRIES:
                break

            _idempotency_cache.popitem(last=False)


def _cached_response(key):
    with _idempotency_lock:
        entry = _idempotency_cache.get(key)

    if entry and entry[0] >= time.monotonic() - IDEMPOTENCY_TTL_SECONDS:
        return entry[1]

    return None


@router.get("")
def list_approvals(
    status: str | None = Query(
        default=None, description="pending, approved, rejected or expired"
    ),
    limit: int = Query(default=50, ge=1, le=200),
    cursor: int | None = Query(default=None, description="last approval_id seen"),
    current_user=Depends(get_current_user)
):
    approvals = get_user_approvals(
        user_id=current_user["id"],
        status=status,
        limit=limit,
        cursor=cursor,
    )

    return {
        "total": len(approvals),
        "approvals": approvals,
        "next_cursor": approvals[-1]["approval_id"] if len(approvals) == limit else None,
    }


@router.get("/{approval_id}")
def get_approval_detail(approval_id: int, current_user=Depends(get_current_user)):
    approval = get_approval(approval_id, current_user["id"])

    if approval is None:
        raise HTTPException(status_code=404, detail="Approval not found.")

    return approval


@router.post("/{approval_id}/decision")
def decide_approval(
    approval_id: int,
    decision: ApprovalDecision,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    current_user=Depends(get_current_user)
):
    """Approve (optionally with edits) or reject; resumes the paused graph."""

    user_id = current_user["id"]
    cache_key = (user_id, approval_id, idempotency_key) if idempotency_key else None

    if cache_key:
        cached = _cached_response(cache_key)

        if cached is not None:
            return cached

    approval = get_approval(approval_id, user_id)

    if approval is None:
        raise HTTPException(status_code=404, detail="Approval not found.")

    if approval["status"] == "expired":
        raise HTTPException(status_code=409, detail="Approval has expired.")

    if approval["status"] != "pending":
        raise HTTPException(
            status_code=409,
            detail=f"Approval is already {approval['status']}."
        )

    try:
        result = resume_workflow(
            thread_id=approval["thread_id"],
            decision=decision.model_dump(exclude_none=True),
            expected_user_id=user_id
        )

    except WorkflowBusyError as error:
        raise HTTPException(status_code=409, detail=str(error))

    except PermissionError:
        raise HTTPException(
            status_code=403,
            detail="You are not authorized to resume this workflow."
        )

    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error))

    except Exception:
        logger.exception("Failed to resume approval %s", approval_id)
        raise HTTPException(
            status_code=500,
            detail="Failed to resume the approval workflow."
        )

    application_result = result.get("application_result") or {}
    review = interrupt_payload(result)

    response = {
        "approval_id": approval_id,
        "decision": decision.decision,
        "final_status": result.get("final_status"),
        "workflow_status": result["run_status"],
        "application": application_result,
        # Present when more input is needed (e.g. unanswered questions).
        "review": review,
        "message": application_result.get("message", "Approval decision processed."),
    }

    if cache_key:
        with _idempotency_lock:
            _idempotency_cache[cache_key] = (time.monotonic(), response)

        prune_idempotency_cache()

    return response
