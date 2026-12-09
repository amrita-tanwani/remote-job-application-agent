
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    Index,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from database.connection import Base


# 1. Users
class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now()
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


# 2. Refresh Tokens
class RefreshToken(Base):
    __tablename__ = "refresh_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    token_hash: Mapped[str] = mapped_column(
        String(255), nullable=False, unique=True, index=True
    )
    # Tokens from one sign-in share a family; reuse of a rotated token
    # revokes the whole family.
    family_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True, index=True
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime, nullable=True
    )
    # rotated | logout | reuse_detected | account
    revoked_reason: Mapped[str | None] = mapped_column(String(20), nullable=True)


# 3. Resumes
class Resume(Base):
    __tablename__ = "resumes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    raw_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    parsed_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now()
    )


# 4. Preferences
class Preference(Base):
    __tablename__ = "preferences"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), primary_key=True
    )
    titles_json: Mapped[list] = mapped_column(JSON, nullable=False)
    seniority: Mapped[str | None] = mapped_column(String(100), nullable=True)
    tz_min: Mapped[str | None] = mapped_column(String(50), nullable=True)
    tz_max: Mapped[str | None] = mapped_column(String(50), nullable=True)
    salary_floor: Mapped[float | None] = mapped_column(Float, nullable=True)
    excluded_companies_json: Mapped[list | None] = mapped_column(
        JSON, nullable=True
    )
    daily_cap: Mapped[int] = mapped_column(Integer, nullable=False)


# 5. Jobs
class Job(Base):
    __tablename__ = "jobs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    source: Mapped[str] = mapped_column(String(100), nullable=False)
    source_job_id: Mapped[str] = mapped_column(String(255), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    company: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    apply_url: Mapped[str] = mapped_column(String(1000), nullable=False)
    remote_scope: Mapped[str | None] = mapped_column(String(255), nullable=True)
    salary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    posted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    content_hash: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )

    __table_args__ = (
        UniqueConstraint("source", "source_job_id"),
    )


# 6. Job Matches
class JobMatch(Base):
    __tablename__ = "job_matches"
    __table_args__ = (
        Index("ix_job_matches_user_job", "user_id", "job_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    job_id: Mapped[int] = mapped_column(
        ForeignKey("jobs.id"), nullable=False
    )
    resume_id: Mapped[int] = mapped_column(
        ForeignKey("resumes.id"), nullable=False
    )
    score: Mapped[float] = mapped_column(Float, nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    # matched_skills, gaps, score components, remote eligibility (MATCH-2)
    details_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # new, shortlisted, rejected, applied
    status: Mapped[str] = mapped_column(String(50), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now()
    )


# 7. Approvals
class Approval(Base):
    __tablename__ = "approvals"

    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "match_id",
            "thread_id",
            name="uq_approval_user_match_thread"
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    match_id: Mapped[int] = mapped_column(
        ForeignKey("job_matches.id"), nullable=False
    )
    thread_id: Mapped[str] = mapped_column(String(255), nullable=False)
    draft_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    status: Mapped[str] = mapped_column(String(50), nullable=False)
    decided_at: Mapped[datetime | None] = mapped_column(
        DateTime, nullable=True
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


# 8. Applications
class Application(Base):
    __tablename__ = "applications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    match_id: Mapped[int] = mapped_column(
        ForeignKey("job_matches.id"), nullable=False
    )
    job_id: Mapped[int] = mapped_column(
        ForeignKey("jobs.id"), nullable=False
    )
    mode: Mapped[str] = mapped_column(String(50), nullable=False)
    status: Mapped[str] = mapped_column(String(50), nullable=False)
    submitted_at: Mapped[datetime | None] = mapped_column(
        DateTime, nullable=True
    )
    payload_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    evidence_path: Mapped[str | None] = mapped_column(
        String(500), nullable=True
    )
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Apply by email: addresses found on the posting page, and what was sent.
    apply_email_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    __table_args__ = (
        UniqueConstraint("user_id", "job_id"),
    )


# 9. Agent Runs
class AgentRun(Base):
    __tablename__ = "agent_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    thread_id: Mapped[str] = mapped_column(String(255), nullable=False)
    # "discover" (job search) or "prepare" (drafting one application).
    workflow_mode: Mapped[str | None] = mapped_column(
        String(20), nullable=True, index=True
    )
    status: Mapped[str] = mapped_column(String(50), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(
        DateTime, nullable=True
    )
    error: Mapped[str | None] = mapped_column(Text, nullable=True)


# 10. Audit Events
class AuditEvent(Base):
    __tablename__ = "audit_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    run_id: Mapped[int] = mapped_column(
        ForeignKey("agent_runs.id"), nullable=False
    )
    event_type: Mapped[str] = mapped_column(String(100), nullable=False)
    actor: Mapped[str] = mapped_column(String(50), nullable=False)
    detail_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now()
    )


# 11. Browser extension: connected browsers
class ExtensionToken(Base):
    """A paired browser extension. Only the SHA-256 of the token is kept.

    The token works on /api/v1/extension/client/* only, never on the rest
    of the API.
    """

    __tablename__ = "extension_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False, index=True
    )
    token_hash: Mapped[str] = mapped_column(
        String(64), nullable=False, unique=True, index=True
    )
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


# 12. Browser extension: one-time pairing codes
class ExtensionPairingCode(Base):
    __tablename__ = "extension_pairing_codes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False, index=True
    )
    code_hash: Mapped[str] = mapped_column(
        String(64), nullable=False, unique=True, index=True
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


# 13. Browser extension: the one application armed for autofill
class ApplySession(Base):
    """Arms a single approved application for autofill in the browser.

    Created when the user clicks "Apply with extension" on that application.
    Short-lived; arming another application ends the previous session.
    """

    __tablename__ = "apply_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    public_id: Mapped[str] = mapped_column(
        String(36), nullable=False, unique=True, index=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False, index=True
    )
    application_id: Mapped[int] = mapped_column(
        ForeignKey("applications.id"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    # Set when the user submits, the session expires, or another is armed.
    ended_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    end_reason: Mapped[str | None] = mapped_column(String(20), nullable=True)


# 14. Saved answers to questions every employer asks
class AnswerProfile(Base):
    """The user's standard answers (time zone, salary, notice period...).

    Drafts use them so the same questions aren't asked for every job, and
    the extension uses them for matching questions on application forms.
    """

    __tablename__ = "answer_profiles"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    answers_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


# 15. Outgoing mail for jobs that take applications by email
class MailSettings(Base):
    """SMTP account the user sends email applications from.

    The password is encrypted (Fernet) and never returned by the API.
    """

    __tablename__ = "mail_settings"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    provider: Mapped[str] = mapped_column(String(20), nullable=False)
    smtp_host: Mapped[str] = mapped_column(String(255), nullable=False)
    smtp_port: Mapped[int] = mapped_column(Integer, nullable=False)
    security: Mapped[str] = mapped_column(String(10), nullable=False)
    username: Mapped[str] = mapped_column(String(255), nullable=False)
    from_email: Mapped[str] = mapped_column(String(255), nullable=False)
    from_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    password_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


# 16. Answers the user typed on employer forms, reused for matching questions
class LearnedAnswer(Base):
    """An answer the user gave on an application form (captured by the
    extension when they submit), keyed by the normalised question."""

    __tablename__ = "learned_answers"
    __table_args__ = (UniqueConstraint("user_id", "question_key"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    question: Mapped[str] = mapped_column(String(400), nullable=False)
    question_key: Mapped[str] = mapped_column(String(400), nullable=False)
    field_type: Mapped[str] = mapped_column(String(20), nullable=False)
    answer_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    source_host: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Personal questions (gender, ethnicity...): saved only if the user opted
    # in, the answer encrypted, never sent to the AI.
    personal: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    use_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
