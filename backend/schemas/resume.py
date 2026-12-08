
import json

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


# The profile goes into every LLM prompt, so it is kept small. Model output
# is trimmed to these limits; user edits larger than MAX_PROFILE_BYTES are
# rejected.
MAX_TEXT = 300
MAX_LONG_TEXT = 2000
MAX_ITEMS = 40
MAX_ITEM_TEXT = 500
MAX_PROFILE_BYTES = 40_000

_SHORT_FIELDS = ("name", "email", "phone", "location", "country", "seniority")
_LIST_FIELDS = ("titles", "skills", "education", "projects", "experience", "links")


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

    @field_validator(*_SHORT_FIELDS, mode="before")
    @classmethod
    def _trim_short(cls, value):
        return value.strip()[:MAX_TEXT] if isinstance(value, str) else value

    @field_validator("summary", mode="before")
    @classmethod
    def _trim_summary(cls, value):
        return value.strip()[:MAX_LONG_TEXT] if isinstance(value, str) else value

    @field_validator(*_LIST_FIELDS, mode="before")
    @classmethod
    def _trim_list(cls, value):
        if not isinstance(value, list):
            return value
        return [
            item.strip()[:MAX_ITEM_TEXT] if isinstance(item, str) else item
            for item in value[:MAX_ITEMS]
        ]


class ResumeUpdate(BaseModel):
    """PATCH /resumes/{id} body: correct the profile and/or make it active."""

    model_config = ConfigDict(extra="forbid")

    parsed_data: ResumeData | None = None
    is_active: bool | None = None

    @model_validator(mode="before")
    @classmethod
    def _limit_size(cls, data):
        if isinstance(data, dict) and data.get("parsed_data") is not None:
            size = len(json.dumps(data["parsed_data"], default=str))
            if size > MAX_PROFILE_BYTES:
                raise ValueError(
                    f"Profile is too large ({size} bytes, max {MAX_PROFILE_BYTES})."
                )
        return data
