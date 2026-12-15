from sqlalchemy import select

from core.config import settings
from database.connection import SessionLocal
from database.models import Job, JobMatch, Resume


# Matches in these states reflect a user decision and are never overwritten.
DECIDED_STATUSES = {"rejected", "applied"}


def save_match(
    user_id: int,
    job_id: int,
    resume_id: int,
    score: float,
    rationale: str,
    details: dict | None = None,
    status: str = "new",
):
    """Create or refresh the user's match for a job.

    One match per user and job, whatever the resume: a new resume refreshes
    the score and keeps the status (a shortlist survives). The same posting
    seen on another board (same title + company) reuses the earlier match
    instead of appearing twice.
    """

    with SessionLocal() as db:

        existing_match = db.scalar(
            select(JobMatch)
            .where(JobMatch.user_id == user_id, JobMatch.job_id == job_id)
            .order_by(JobMatch.id.desc())
        )

        if existing_match is None:
            job = db.get(Job, job_id)

            if job is not None and job.content_hash:
                existing_match = db.scalar(
                    select(JobMatch)
                    .join(Job, JobMatch.job_id == Job.id)
                    .where(
                        JobMatch.user_id == user_id,
                        Job.content_hash == job.content_hash,
                    )
                    .order_by(JobMatch.id.desc())
                )

        if existing_match:
            if existing_match.status not in DECIDED_STATUSES:
                existing_match.score = score
                existing_match.rationale = rationale
                existing_match.details_json = details
                existing_match.resume_id = resume_id
                db.commit()

            return existing_match.id

        match = JobMatch(
            user_id=user_id,
            job_id=job_id,
            resume_id=resume_id,
            score=score,
            rationale=rationale,
            details_json=details,
            status=status
        )

        db.add(match)
        db.commit()
        db.refresh(match)

        return match.id


def get_decided_job_ids(user_id: int) -> set[int]:
    """Jobs the user already rejected or applied to (MATCH-3 feedback),
    including the same posting on other boards (same title + company)."""

    with SessionLocal() as db:
        decided = db.execute(
            select(Job.id, Job.content_hash)
            .join(JobMatch, JobMatch.job_id == Job.id)
            .where(
                JobMatch.user_id == user_id,
                JobMatch.status.in_(DECIDED_STATUSES),
            )
        ).all()

        ids = {row.id for row in decided}
        hashes = {row.content_hash for row in decided if row.content_hash}

        if hashes:
            ids |= set(
                db.scalars(select(Job.id).where(Job.content_hash.in_(hashes))).all()
            )

        return ids


def set_match_status(match_id: int, user_id: int, status: str):
    with SessionLocal() as db:
        match = db.scalar(
            select(JobMatch).where(
                JobMatch.id == match_id,
                JobMatch.user_id == user_id,
            )
        )

        if match is None:
            return False

        match.status = status
        db.commit()

        return True


def _serialize(match: JobMatch, job: Job, include_description=True):
    details = match.details_json or {}

    return {
        "match_id": match.id,
        "job_id": job.id,
        "resume_id": match.resume_id,
        "score": match.score,
        "rationale": match.rationale,
        "matched_skills": details.get("matched_skills", []),
        "gaps": details.get("gaps", []),
        "remote_eligibility": details.get("remote_eligibility"),
        "location_verification_required": details.get(
            "location_verification_required", False
        ),
        "status": match.status,
        "created_at": (
            match.created_at.isoformat()
            if match.created_at else None
        ),
        "job": {
            "title": job.title,
            "company": job.company,
            "description": job.description if include_description else None,
            "apply_url": job.apply_url,
            "source": job.source,
            "remote_scope": job.remote_scope,
            "salary": job.salary_json,
            "posted_at": (
                job.posted_at.isoformat()
                if job.posted_at else None
            )
        }
    }


def get_user_matches(
    user_id: int,
    status: str | None = None,
    min_score: float | None = None,
    limit: int | None = None,
    include_description: bool = True,
):
    """Return a user's job matches (best first) with their job details."""

    with SessionLocal() as db:
        statement = (
            select(JobMatch, Job)
            .join(Job, Job.id == JobMatch.job_id)
            .where(JobMatch.user_id == user_id)
        )

        # Matches the user hasn't acted on belong to the resume they were
        # scored for: after a resume change only the new resume's show
        # (shortlisted, rejected and applied ones always stay).
        active_resume = (
            select(Resume.id)
            .where(Resume.user_id == user_id, Resume.is_active.is_(True))
            .order_by(Resume.created_at.desc(), Resume.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        statement = statement.where(
            (JobMatch.status != "new") | (JobMatch.resume_id == active_resume)
        )

        if status:
            statement = statement.where(JobMatch.status == status)

        if min_score is not None:
            statement = statement.where(JobMatch.score >= min_score)

        # Jobs from disabled sources disappear unless already applied to.
        disabled = settings.disabled_job_sources
        if disabled:
            statement = statement.where(
                (Job.source.notin_(disabled)) | (JobMatch.status == "applied")
            )

        statement = statement.order_by(
            JobMatch.score.desc(),
            JobMatch.created_at.desc(),
            JobMatch.id.desc()
        )

        if limit:
            statement = statement.limit(limit)

        return [
            _serialize(match, job, include_description)
            for match, job in db.execute(statement).all()
        ]


def get_user_match(user_id: int, match_id: int):
    with SessionLocal() as db:
        row = db.execute(
            select(JobMatch, Job)
            .join(Job, Job.id == JobMatch.job_id)
            .where(
                JobMatch.id == match_id,
                JobMatch.user_id == user_id,
            )
        ).first()

        if row is None:
            return None

        return _serialize(row[0], row[1])
