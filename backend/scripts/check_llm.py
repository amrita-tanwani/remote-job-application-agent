"""Smoke test: can we reach the configured DeepInfra model?

    uv run python -m scripts.check_llm
"""

from pydantic import BaseModel

from core.config import settings
from services.llm import invoke_structured, llm


class Echo(BaseModel):
    answer: str


if __name__ == "__main__":
    print(f"Model: {settings.MODEL_NAME} @ {settings.API_BASE_URL}")
    print("Plain call:", llm.invoke("What is an AI agent? One sentence.").content)
    print("Structured:", invoke_structured(Echo, "Answer briefly.", "Capital of France?"))
