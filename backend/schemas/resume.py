
from pydantic import BaseModel, ConfigDict, Field


class ResumeData(BaseModel):
    """Structured resume profile (RES-2). Only facts stated in the resume."""

    model_config = ConfigDict(extra="ignore")

    name: str | None = Field(default=None, description="Candidate full name")
    email: str | None = None
    phone: str | None = None
    location: str | None = Field(
        default=None,
        description="City / region as written in the resume",
    )
    country: str | None = Field(
        default=None,
        description="Country of residence if stated or clearly implied by location",
    )

    summary: str | None = Field(
        default=None,
        description="Short professional summary, based only on the resume",
    )

    titles: list[str] = Field(
        default_factory=list,
        description="Job titles the candidate has held or targets",
    )
    seniority: str | None = Field(
        default=None,
        description="One of: intern, entry-level, junior, mid, senior, lead",
    )
    years_experience: float | None = Field(
        default=None,
        description="Total professional years of experience, if determinable",
    )

    skills: list[str] = Field(default_factory=list)
    education: list[str] = Field(default_factory=list)
    projects: list[str] = Field(default_factory=list)
    experience: list[str] = Field(
        default_factory=list,
        description="One entry per role: 'Title at Company (dates): highlights'",
    )
    links: list[str] = Field(
        default_factory=list,
        description="URLs such as GitHub, LinkedIn, portfolio",
    )


class ResumeUpdate(BaseModel):
    """PATCH /resumes/{id} body: correct the profile and/or make it active."""

    model_config = ConfigDict(extra="forbid")

    parsed_data: ResumeData | None = None
    is_active: bool | None = None
