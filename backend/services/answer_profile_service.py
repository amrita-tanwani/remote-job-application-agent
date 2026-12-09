"""The user's saved answers to questions most employers ask."""

from datetime import datetime, timezone

from database.connection import SessionLocal
from database.models import AnswerProfile


# key -> what it answers. Keep the question texts in step with
# COMMON_SCREENING_QUESTIONS (tools/preparation_tools.py) and with
# frontend/lib/standard-answers.ts.
STANDARD_ANSWERS = {
    "location_timezone": "Where are you based, and which time zone do you work in?",
    "salary": "What are your salary expectations?",
    "notice_period": "When can you start / what is your notice period?",
    "referral_source": "How did you hear about us / this job?",
}

# Draft question text -> saved answer key.
QUESTION_KEYS = {
    question: key
    for key, question in STANDARD_ANSWERS.items()
    if key != "referral_source"
}

MAX_ANSWER_LENGTH = 500


def _clean(value) -> str:
    return " ".join(str(value or "").split())[:MAX_ANSWER_LENGTH]


def get_standard_answers(user_id: int) -> dict[str, str]:
    with SessionLocal() as db:
        profile = db.get(AnswerProfile, user_id)
        answers = dict(profile.answers_json or {}) if profile else {}

    return {key: answers[key] for key in STANDARD_ANSWERS if answers.get(key)}


def update_standard_answers(user_id: int, changes: dict[str, str | None]) -> dict[str, str]:
    """Merge: a value replaces the saved one, an empty value removes it."""

    with SessionLocal() as db:
        profile = db.get(AnswerProfile, user_id)

        if profile is None:
            profile = AnswerProfile(user_id=user_id, answers_json={})
            db.add(profile)

        answers = dict(profile.answers_json or {})

        for key, value in changes.items():
            if key not in STANDARD_ANSWERS:
                continue
            value = _clean(value)
            if value:
                answers[key] = value
            else:
                answers.pop(key, None)

        profile.answers_json = answers
        profile.updated_at = datetime.now(timezone.utc).replace(tzinfo=None)
        db.commit()

    return get_standard_answers(user_id)
