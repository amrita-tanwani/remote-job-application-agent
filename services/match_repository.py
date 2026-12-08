from sqlalchemy import select

from database.connection import SessionLocal
from database.models import Job, JobMatch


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
    """Create or refresh a job match for (user, job, resume)."""

    with SessionLocal() as db:

        existing_match = db.scalar(
            select(JobMatch).where(
                JobMatch.user_id == user_id,
                JobMatch.job_id == job_id,
                JobMatch.resume_id == resume_id
            )
        )

        if existing_match:
            if existing_match.status not in DECIDED_STATUSES:
                existing_match.score = score
                existing_match.rationale = rationale
                existing_match.details_json = details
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
    """Jobs the user already rejected or applied to (MATCH-3 feedback)."""

    with SessionLocal() as db:
        return set(
            db.scalars(
                select(JobMatch.job_id).where(
                    JobMatch.user_id == user_id,
                    JobMatch.status.in_(DECIDED_STATUSES),
                )
            ).all()
        )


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

        if status:
            statement = statement.where(JobMatch.status == status)

        if min_score is not None:
            statement = statement.where(JobMatch.score >= min_score)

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
