"""Application state changes shared by the API and the browser extension."""

from datetime import datetime, timezone

from sqlalchemy import select, update

from database.connection import SessionLocal
from database.models import Application


class ApplicationStateError(ValueError):
    pass


def mark_application_submitted(user_id: int, application_id: int) -> dict:
    """prepared -> submitted, atomically (a double click marks it once)."""

    with SessionLocal() as db:
        application = db.scalar(
            select(Application).where(
                Application.id == application_id,
                Application.user_id == user_id,
            )
        )

        if application is None:
            raise LookupError("Application not found.")

        changed = db.execute(
            update(Application)
            .where(Application.id == application_id, Application.status != "submitted")
            .values(
                status="submitted",
                submitted_at=datetime.now(timezone.utc).replace(tzinfo=None),
            )
        ).rowcount
        db.commit()

        if changed != 1:
            raise ApplicationStateError("Already marked as submitted.")

        return {"id": application_id, "status": "submitted"}
