
from datetime import datetime, timezone

from sqlalchemy import select

from database.connection import SessionLocal
from database.models import Job


def parse_posted_at(value):
    """Convert the API date value into a Python datetime."""

    if not value:
        return None

    if isinstance(value, datetime):
        parsed_date = value

    elif isinstance(value, (int, float)) or str(value).isdigit():
        # Unix timestamps (seconds or milliseconds).
        number = float(value)

        if number > 1e11:
            number /= 1000

        try:
            parsed_date = datetime.fromtimestamp(number, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None

    else:
        try:
            parsed_date = datetime.fromisoformat(
                str(value).replace("Z", "+00:00")
            )
        except (ValueError, TypeError):
            return None

    # Convert timezone-aware dates to UTC without timezone info.
    if parsed_date.tzinfo is not None:
        parsed_date = parsed_date.astimezone(
            timezone.utc
        ).replace(tzinfo=None)

    return parsed_date


def save_job(job_data: dict):
    """Save a normalized job in SQL and return its integer ID."""

    required_fields = [
        "source",
        "source_job_id",
        "title",
        "company",
        "apply_url"
    ]

    if any(not job_data.get(field) for field in required_fields):
        return None

    with SessionLocal() as db:

        statement = select(Job).where(
            Job.source == job_data["source"],
            Job.source_job_id == str(job_data["source_job_id"])
        )

        existing_job = db.scalar(statement)

        job_fields = {
            "title": job_data["title"],
            "company": job_data["company"],
            "description": job_data.get("description"),
            "apply_url": job_data["apply_url"],
            "remote_scope": job_data.get("remote_scope"),
            "salary_json": job_data.get("salary_json"),
            "posted_at": parse_posted_at(
                job_data.get("posted_at")
            ),
            "content_hash": job_data.get("content_hash")
        }

        if existing_job:
            for field, value in job_fields.items():
                setattr(existing_job, field, value)

            db.commit()
            db.refresh(existing_job)

            return existing_job.id

        new_job = Job(
            source=job_data["source"],
            source_job_id=str(job_data["source_job_id"]),
            **job_fields
        )

        db.add(new_job)
        db.commit()
        db.refresh(new_job)

        return new_job.id


def get_jobs_by_ids(job_ids: list[int]) -> dict[int, Job]:
    """Load jobs by primary key; returns {id: Job}."""

    if not job_ids:
        return {}

    with SessionLocal() as db:
        jobs = db.scalars(select(Job).where(Job.id.in_(job_ids))).all()
        return {job.id: job for job in jobs}
