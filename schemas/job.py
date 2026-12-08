from pydantic import BaseModel


class JobSchema(BaseModel):
    """Normalized job shared by every JobSource adapter (DISC-2)."""

    source: str
    source_job_id: str
    title: str
    company: str
    description: str | None = None
    apply_url: str
    remote_scope: str | None = None
    location: str | None = None
    remote: bool | None = None
    salary_json: dict | None = None
    posted_at: str | None = None
    # sha256 of normalized "title|company" - used to dedupe across sources
    content_hash: str | None = None
