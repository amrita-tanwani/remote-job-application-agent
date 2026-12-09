
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import desc, select

from core.dependencies import get_current_user
from services.application_repository import (
    ApplicationStateError,
    mark_application_submitted,
)
from services.extension_service import (
    ApplySessionError,
    arm_apply_session,
    end_sessions_for_application,
)
from core.secret_box import SecretUnavailable
from services.email_apply_service import (
    EmailApplyError,
    get_email_apply,
    send_application_email,
)
from services.mail_service import MailError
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

    try:
        result = mark_application_submitted(current_user["id"], application_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
    except ApplicationStateError as error:
        raise HTTPException(status_code=409, detail=str(error))

    # Nothing is left for the extension to fill.
    end_sessions_for_application(current_user["id"], application_id)

    return {"success": True, **result}


@router.post("/{application_id}/apply-session", status_code=201)
def start_apply_session(
    application_id: int,
    current_user=Depends(get_current_user),
):
    """Arm this application for the browser extension (30 minutes).

    The extension can then fill this one application's form, only in the
    tab opened from the app.
    """

    try:
        return arm_apply_session(current_user["id"], application_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
    except ApplySessionError as error:
        raise HTTPException(status_code=409, detail=str(error))


class SendEmailRequest(BaseModel):
    to: str = Field(min_length=3, max_length=254)
    subject: str = Field(min_length=1, max_length=250)
    body: str = Field(min_length=1, max_length=20000)
    attach_resume: bool = True


@router.get("/{application_id}/email-apply")
def email_apply(
    application_id: int,
    current_user=Depends(get_current_user),
):
    """For jobs that take applications by email: where to send it, the
    subject the posting asks for, a draft from the approved cover note,
    and any instructions in the posting."""

    try:
        return get_email_apply(current_user, application_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))


@router.post("/{application_id}/send-email")
def send_email(
    application_id: int,
    data: SendEmailRequest,
    current_user=Depends(get_current_user),
):
    """Send the application from the user's own mailbox, then mark it submitted."""

    try:
        return send_application_email(
            current_user,
            application_id,
            to=data.to,
            subject=data.subject,
            body=data.body,
            attach_resume=data.attach_resume,
        )
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
    except EmailApplyError as error:
        raise HTTPException(status_code=409, detail=str(error))
    except (MailError, SecretUnavailable) as error:
        raise HTTPException(status_code=502, detail=str(error))
