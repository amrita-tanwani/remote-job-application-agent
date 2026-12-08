
from pathlib import Path

from sqlalchemy import delete, select, update

from database.connection import SessionLocal
from database.models import JobMatch, Resume


def save_resume(
    user_id: int,
    file_path: str,
    raw_text: str,
    parsed_data: dict,
    make_active: bool = True,
):
    """Store a resume; the newest upload becomes the only active one (RES-4)."""

    with SessionLocal() as db:
        if make_active:
            db.execute(
                update(Resume)
                .where(Resume.user_id == user_id)
                .values(is_active=False)
            )

        resume = Resume(
            user_id=user_id,
            file_path=file_path,
            raw_text=raw_text,
            parsed_json=parsed_data,
            is_active=make_active,
        )

        db.add(resume)
        db.commit()
        db.refresh(resume)

        return resume.id


def get_latest_active_resume(user_id: int):
    with SessionLocal() as db:
        statement = (
            select(Resume)
            .where(
                Resume.user_id == user_id,
                Resume.is_active.is_(True)
            )
            .order_by(
                Resume.created_at.desc(),
                Resume.id.desc()
            )
        )

        return db.scalars(statement).first()


def get_user_resume(user_id: int, resume_id: int):
    with SessionLocal() as db:
        return db.scalar(
            select(Resume).where(
                Resume.id == resume_id,
                Resume.user_id == user_id,
            )
        )


def list_user_resumes(user_id: int):
    with SessionLocal() as db:
        return list(
            db.scalars(
                select(Resume)
                .where(Resume.user_id == user_id)
                .order_by(Resume.id.desc())
            ).all()
        )


def update_resume_profile(user_id: int, parsed_data: dict):
    """Update the parsed profile of the user's active resume."""

    resume = get_latest_active_resume(user_id)

    if resume is None:
        return None

    return update_resume(user_id, resume.id, parsed_data=parsed_data)


def update_resume(
    user_id: int,
    resume_id: int,
    parsed_data: dict | None = None,
    is_active: bool | None = None,
):
    with SessionLocal() as db:
        resume = db.scalar(
            select(Resume).where(
                Resume.id == resume_id,
                Resume.user_id == user_id,
            )
        )

        if resume is None:
            return None

        if parsed_data is not None:
            resume.parsed_json = parsed_data

        if is_active is True:
            db.execute(
                update(Resume)
                .where(
                    Resume.user_id == user_id,
                    Resume.id != resume_id,
                )
                .values(is_active=False)
            )
            resume.is_active = True

        elif is_active is False:
            resume.is_active = False

        db.commit()

        return resume.id


def delete_resume(user_id: int, resume_id: int):
    """Delete the resume file and its personal data.

    The row is removed when nothing references it. If matches or
    applications point to it, the file, text and profile are wiped and the
    row is kept (deactivated) so the audit trail stays consistent.
    """

    with SessionLocal() as db:
        resume = db.scalar(
            select(Resume).where(
                Resume.id == resume_id,
                Resume.user_id == user_id,
            )
        )

        if resume is None:
            return None

        file_path = resume.file_path

        referenced = db.scalar(
            select(JobMatch.id).where(JobMatch.resume_id == resume_id)
        ) is not None

        if referenced:
            resume.raw_text = None
            resume.parsed_json = None
            resume.is_active = False
            resume.file_path = "deleted"
            outcome = "scrubbed"
        else:
            db.execute(delete(Resume).where(Resume.id == resume_id))
            outcome = "deleted"

        db.commit()

    if file_path and file_path != "deleted":
        Path(file_path).unlink(missing_ok=True)

    return outcome
