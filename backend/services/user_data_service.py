"""Delete-my-data (PRD security & privacy)."""

from pathlib import Path

from sqlalchemy import delete, select

from database.connection import SessionLocal
from database.models import Application, Approval, JobMatch, Resume


def delete_user_data(user_id: int) -> dict:
    """Remove resumes (and files), matches, approvals and applications.

    Account, refresh tokens, agent runs and the append-only audit log are
    kept; the audit log holds IDs and decisions, not resume text.
    """

    with SessionLocal() as db:
        files = list(
            db.scalars(
                select(Resume.file_path).where(Resume.user_id == user_id)
            ).all()
        )

        counts = {
            "applications": db.execute(
                delete(Application).where(Application.user_id == user_id)
            ).rowcount,
            "approvals": db.execute(
                delete(Approval).where(Approval.user_id == user_id)
            ).rowcount,
            "matches": db.execute(
                delete(JobMatch).where(JobMatch.user_id == user_id)
            ).rowcount,
            "resumes": db.execute(
                delete(Resume).where(Resume.user_id == user_id)
            ).rowcount,
        }

        db.commit()

    for file_path in files:
        if file_path and file_path != "deleted":
            Path(file_path).unlink(missing_ok=True)

    return counts
