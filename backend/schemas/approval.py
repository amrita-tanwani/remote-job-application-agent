
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class EditedDraft(BaseModel):
    """Fields the user may change before approving (HITL-2)."""

    model_config = ConfigDict(extra="forbid")

    cover_note: str | None = Field(default=None, max_length=10000)
    answers: dict[str, str] | None = Field(
        default=None,
        description="question -> answer; merged into the drafted answers",
    )


class ApprovalDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["approved", "rejected"]

    edited_draft: EditedDraft | None = Field(
        default=None,
        description="Optional edits to the drafted application, applied before approval.",
    )
