
from pydantic import BaseModel, ConfigDict, Field


class PreferenceData(BaseModel):
    model_config = ConfigDict(extra="forbid")

    titles: list[str] = Field(min_length=1, max_length=20)
    seniority: str | None = Field(
        default=None,
        description="intern, entry-level, junior, mid, senior or lead",
    )

    # UTC offsets such as "UTC+05:00" (informational in v1)
    tz_min: str | None = None
    tz_max: str | None = None

    salary_floor: float | None = Field(default=None, ge=0)

    excluded_companies: list[str] = Field(default_factory=list)

    daily_cap: int = Field(default=5, ge=1, le=50)
