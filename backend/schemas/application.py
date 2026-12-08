from pydantic import BaseModel, Field


class ApplicationDraft(BaseModel):
    """What would be sent for one application (shown in the approval)."""

    cover_note: str
    # question -> answer that would be sent
    answers: dict[str, str] = Field(default_factory=dict)
    # questions the user still has to answer (PREP-2)
    needs_user: list[str] = Field(default_factory=list)


class DraftAnswer(BaseModel):
    question: str
    answer: str = Field(
        default="",
        description="Answer grounded only in the candidate profile; empty if unknown",
    )
    needs_user: bool = Field(
        default=False,
        description="True when the profile does not contain the facts needed",
    )


class LLMApplicationDraft(BaseModel):
    """Structured output requested from the LLM by the preparation agent."""

    cover_note: str = Field(
        description="Tailored cover note, 120-220 words, only resume facts",
    )
    answers: list[DraftAnswer] = Field(default_factory=list)
