
import csv
import io
import json
from typing import Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from core.dependencies import get_current_user
from services.audit_repository import list_audit_events


router = APIRouter(
    prefix="/api/v1/audit",
    tags=["Audit"],
)


@router.get("/events")
def get_audit_events(
    run_id: int | None = None,
    event_type: str | None = None,
    limit: int = Query(default=50, ge=1, le=1000),
    cursor: int | None = Query(default=None, description="last event id seen"),
    format: Literal["json", "csv"] = "json",
    current_user=Depends(get_current_user),
):
    """Filterable audit log; `format=csv` downloads it as CSV (REC-3)."""

    events = list_audit_events(
        user_id=current_user["id"],
        run_id=run_id,
        event_type=event_type,
        limit=limit,
        cursor=cursor,
    )

    if format == "csv":
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(["id", "run_id", "event_type", "actor", "created_at", "detail"])

        for event in events:
            writer.writerow([
                event["id"], event["run_id"], event["event_type"],
                event["actor"], event["created_at"],
                json.dumps(event["detail"], default=str),
            ])

        return Response(
            content=buffer.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="audit_events.csv"'},
        )

    return {
        "success": True,
        "events": events,
        "next_cursor": events[-1]["id"] if len(events) == limit else None,
    }
