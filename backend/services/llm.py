"""
Single LLM client module (PRD: "one client module; model names in config").

The project uses DeepInfra's OpenAI-compatible endpoint, so the standard
`ChatOpenAI` client is pointed at `API_BASE_URL`. DeepSeek V4.1 Flash on
DeepInfra supports tool calling and JSON mode; `invoke_structured` uses tool
calling first and falls back to JSON mode, then validates with Pydantic.
"""

import json
import logging
import re
from typing import TypeVar

import openai
from langchain_openai import ChatOpenAI
from pydantic import BaseModel, ValidationError

from core.config import settings


logger = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)


llm = ChatOpenAI(
    model=settings.MODEL_NAME,
    api_key=settings.API_KEY,
    base_url=settings.API_BASE_URL,
    temperature=settings.LLM_TEMPERATURE,
    timeout=settings.LLM_TIMEOUT_SECONDS,
    max_retries=settings.LLM_MAX_RETRIES,
)


# Provider failures where JSON mode would fail the same way. A 400 (e.g. the
# model rejecting tool calling) still falls back.
_NO_FALLBACK = (
    openai.APIConnectionError,  # includes APITimeoutError
    openai.AuthenticationError,
    openai.PermissionDeniedError,
    openai.RateLimitError,
    openai.InternalServerError,
)


class LLMError(RuntimeError):
    """Raised when the LLM cannot produce a valid structured response."""


_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_JSON_FENCE = re.compile(r"```(?:json)?\s*(.*?)```", re.DOTALL)


def _extract_json(text: str) -> dict:
    """Pull a JSON object out of a model reply (handles fences and think tags)."""

    text = _THINK_BLOCK.sub("", text or "").strip()

    fenced = _JSON_FENCE.search(text)

    if fenced:
        text = fenced.group(1).strip()

    start = text.find("{")
    end = text.rfind("}")

    if start == -1 or end == -1 or end <= start:
        raise LLMError("Model reply did not contain a JSON object.")

    return json.loads(text[start:end + 1])


def invoke_structured(
    schema: type[T],
    system_prompt: str,
    user_prompt: str,
) -> T:
    """Call the LLM and return a validated instance of `schema`."""

    messages = [
        ("system", system_prompt),
        ("human", user_prompt),
    ]

    # 1. Tool calling (most reliable on DeepInfra for DeepSeek).
    try:
        result = llm.with_structured_output(
            schema,
            method="function_calling",
        ).invoke(messages)

        if isinstance(result, schema):
            return result

        if isinstance(result, dict):
            return schema.model_validate(result)

    except _NO_FALLBACK as error:
        # Timeouts, auth, rate limits, 5xx: the client already retried.
        # JSON mode would hit the same wall, so fail now instead of doubling
        # the wait.
        raise LLMError(
            f"LLM request failed: {type(error).__name__}"
        ) from error

    except Exception as error:  # noqa: BLE001 - unparseable reply: try JSON mode
        logger.warning(
            "Structured output via tool calling failed (%s); "
            "retrying with JSON mode.",
            type(error).__name__,
        )

    # 2. JSON mode fallback with the schema described in the prompt.
    json_instructions = (
        "\n\nRespond with ONLY a JSON object that matches this JSON schema:\n"
        + json.dumps(schema.model_json_schema())
    )

    try:
        reply = llm.bind(
            response_format={"type": "json_object"}
        ).invoke([
            ("system", system_prompt + json_instructions),
            ("human", user_prompt),
        ])

        return schema.model_validate(_extract_json(str(reply.content)))

    except (ValidationError, json.JSONDecodeError, LLMError) as error:
        raise LLMError(
            f"LLM returned an invalid {schema.__name__}: {error}"
        ) from error

    except Exception as error:  # network / provider errors
        raise LLMError(
            f"LLM request failed: {type(error).__name__}"
        ) from error
