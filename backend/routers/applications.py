
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import desc, select

from core.dependencies import get_current_user
from database.connection import SessionLocal
from database.models import Application, Job


router = APIRouter(
    prefix="/api/v1/applications",
    tags=["Applications"],
)


def _serialize(application: Application, job: Job, include_payload=False):
    data = {
        "id": application.id,
        "match_id": application.match_id,
        "job_id": application.job_id,
        "job_title": job.title,
        "company": job.company,
        "apply_url": job.apply_url,
        "source": job.source,
        "mode": application.mode,
        "status": application.status,
        "submitted_at": (
            application.submitted_at.isoformat()
            if application.submitted_at else None
        ),
        "error": application.error,
    }

    if include_payload:
        data["payload"] = application.payload_json
        data["evidence_path"] = application.evidence_path

    return data


@router.get("")
def get_applications(
    status: str | None = Query(
        default=None, description="prepared, submitted, failed or needs_user"
    ),
    limit: int = Query(default=20, ge=1, le=100),
    cursor: int | None = Query(default=None, description="last application id seen"),
    current_user=Depends(get_current_user),
):
    """The authenticated user's application history (newest first)."""

    with SessionLocal() as db:
        statement = (
            select(Application, Job)
            .join(Job, Application.job_id == Job.id)
            .where(Application.user_id == current_user["id"])
        )

        if status:
            statement = statement.where(Application.status == status)

        if cursor is not None:
            statement = statement.where(Application.id < cursor)

        rows = db.execute(
            statement.order_by(desc(Application.id)).limit(limit)
        ).all()

        applications = [_serialize(app, job) for app, job in rows]

    return {
        "success": True,
        "applications": applications,
        "next_cursor": applications[-1]["id"] if len(applications) == limit else None,
    }


@router.get("/{application_id}")
def get_application(
    application_id: int,
    current_user=Depends(get_current_user),
):
    """One application: the exact payload (cover note, answers) and apply link."""

    with SessionLocal() as db:
        result = db.execute(
            select(Application, Job)
            .join(Job, Application.job_id == Job.id)
            .where(
                Application.id == application_id,
                Application.user_id == current_user["id"],
            )
        ).first()

        if not result:
            raise HTTPException(status_code=404, detail="Application not found.")

        return {"success": True, "application": _serialize(*result, include_payload=True)}


@router.post("/{application_id}/mark-submitted")
def mark_submitted(
    application_id: int,
    current_user=Depends(get_current_user),
):
    """Assisted mode: the user confirms they submitted it on the employer site."""

    with SessionLocal() as db:
        application = db.scalar(
            select(Application).where(
                Application.id == application_id,
                Application.user_id == current_user["id"],
            )
        )

        if application is None:
            raise HTTPException(status_code=404, detail="Application not found.")

        if application.status == "submitted":
            raise HTTPException(status_code=409, detail="Already marked as submitted.")

        application.status = "submitted"
        application.submitted_at = datetime.now(timezone.utc).replace(tzinfo=None)
        db.commit()

        return {"success": True, "id": application.id, "status": application.status}
