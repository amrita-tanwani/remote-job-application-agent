"""
Answers the user typed on employer forms, saved to reuse.

When the user submits a form in the tab Relay opened, the extension sends
the questions the user answered themselves (or changed). Next time a form
asks the same question (or a very similar one), that answer is filled in.

Never kept: personal/demographic, legal and consent questions, identity
fields (they come from the resume), cover letters, files.
"""

import re
from datetime import datetime, timezone

from sqlalchemy import delete, func, select

from database.connection import SessionLocal
from database.models import AnswerProfile, LearnedAnswer


MAX_PER_USER = 300
MAX_VALUE = 3000
LEARNING_FLAG = "_learning_disabled"

STOPWORDS = set(
    "the a an and or of to for in on at with your you are is do does did have has what which how "
    "why when where who would will can could please our this that be as from about any".split()
)


def _now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _clean(text, limit):
    return " ".join(str(text or "").split())[:limit]


def _company_names(company: str | None) -> list[str]:
    company = _clean(company, 200)
    if not company:
        return []
    names = [company]
    stripped = re.sub(r"[,.]?\s+(inc|llc|ltd|limited|gmbh|corp|corporation|co|plc|s\.?a\.?|b\.?v\.?)\.?$", "", company, flags=re.I)
    if stripped and stripped != company:
        names.append(stripped)
    first = stripped.split()[0] if stripped.split() else ""
    if len(first) >= 4:
        names.append(first)
    return sorted(set(names), key=len, reverse=True)


def question_key(question: str, company: str | None = None) -> str:
    """Lower-case words without punctuation; the employer's name becomes "company"."""

    text = _clean(question, 400)
    for name in _company_names(company):
        text = re.sub(re.escape(name), " company ", text, flags=re.I)
    text = re.sub(r"\((required|optional)\)|[*✱]", " ", text, flags=re.I)
    words = re.sub(r"[^a-z0-9+#]+", " ", text.lower()).split()
    return " ".join(words)[:400]


def _tokens(key: str) -> set[str]:
    return {w for w in key.split() if len(w) > 1 and w not in STOPWORDS}


def key_similarity(a: str, b: str) -> float:
    x, y = _tokens(a), _tokens(b)
    if not x or not y:
        return 0.0
    if len(x) < 2 or len(y) < 2:
        return 1.0 if x == y else 0.0
    return 2 * len(x & y) / (len(x) + len(y))


def answer_text(answer: dict) -> str:
    if answer.get("choices"):
        return ", ".join(answer["choices"])
    return str(answer.get("value") or "")


# ------------------------------------------------------------ settings

def learning_enabled(user_id: int) -> bool:
    with SessionLocal() as db:
        profile = db.get(AnswerProfile, user_id)
        return not bool(profile and (profile.answers_json or {}).get(LEARNING_FLAG))


def set_learning_enabled(user_id: int, enabled: bool) -> bool:
    with SessionLocal() as db:
        profile = db.get(AnswerProfile, user_id)
        if profile is None:
            profile = AnswerProfile(user_id=user_id, answers_json={})
            db.add(profile)
        answers = dict(profile.answers_json or {})
        if enabled:
            answers.pop(LEARNING_FLAG, None)
        else:
            answers[LEARNING_FLAG] = True
        profile.answers_json = answers
        profile.updated_at = _now()
        db.commit()
    return enabled


# --------------------------------------------------------------- store

def _serialize(row: LearnedAnswer) -> dict:
    return {
        "id": row.id,
        "question": row.question,
        "type": row.field_type,
        "answer": answer_text(row.answer_json or {}),
        "choices": list((row.answer_json or {}).get("choices") or []),
        "source_host": row.source_host,
        "use_count": row.use_count,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def list_learned(user_id: int) -> list[dict]:
    with SessionLocal() as db:
        rows = db.scalars(
            select(LearnedAnswer)
            .where(LearnedAnswer.user_id == user_id)
            .order_by(LearnedAnswer.updated_at.desc(), LearnedAnswer.id.desc())
        ).all()
        return [_serialize(row) for row in rows]


def learned_for_matching(user_id: int) -> list[dict]:
    with SessionLocal() as db:
        rows = db.scalars(select(LearnedAnswer).where(LearnedAnswer.user_id == user_id)).all()
        return [
            {"id": r.id, "question": r.question, "key": r.question_key, "type": r.field_type, "answer": dict(r.answer_json or {})}
            for r in rows
        ]


def save_learned(user_id: int, items: list[dict], *, company: str | None, source_host: str | None) -> int:
    """Upsert answers by question. Returns how many were saved."""

    from services.form_answer_service import CONSENT, SENSITIVE

    if not learning_enabled(user_id):
        return 0

    saved = 0
    now = _now()
    with SessionLocal() as db:
        for item in items:
            question = _clean(item.get("label"), 400)
            text = f"{question} {item.get('description') or ''}"
            if not question or SENSITIVE.search(question) or CONSENT.search(text):
                continue

            choices = [_clean(c, 200) for c in (item.get("choices") or []) if _clean(c, 200)][:20]
            value = str(item.get("value") or "").strip()[:MAX_VALUE]
            if not choices and not value:
                continue
            answer = {"choices": choices} if choices else {"value": value}

            key = question_key(question, company)
            if not key:
                continue
            row = db.scalar(
                select(LearnedAnswer).where(LearnedAnswer.user_id == user_id, LearnedAnswer.question_key == key)
            )
            if row is None:
                row = LearnedAnswer(user_id=user_id, question_key=key, created_at=now, use_count=0)
                db.add(row)
            row.question = question
            row.field_type = str(item.get("type") or "text")[:20]
            row.answer_json = answer
            row.source_host = _clean(source_host, 255) or None
            row.updated_at = now
            saved += 1

        db.flush()
        total = db.scalar(select(func.count()).select_from(LearnedAnswer).where(LearnedAnswer.user_id == user_id))
        if total > MAX_PER_USER:
            oldest = db.scalars(
                select(LearnedAnswer.id)
                .where(LearnedAnswer.user_id == user_id)
                .order_by(LearnedAnswer.updated_at.asc(), LearnedAnswer.id.asc())
                .limit(total - MAX_PER_USER)
            ).all()
            db.execute(delete(LearnedAnswer).where(LearnedAnswer.id.in_(oldest)))
        db.commit()
    return saved


def update_learned(user_id: int, learned_id: int, answer: str) -> dict:
    answer = str(answer or "").strip()[:MAX_VALUE]
    if not answer:
        raise ValueError("The answer can't be empty. Delete it instead.")
    with SessionLocal() as db:
        row = db.scalar(select(LearnedAnswer).where(LearnedAnswer.id == learned_id, LearnedAnswer.user_id == user_id))
        if row is None:
            raise LookupError("Saved answer not found.")
        if (row.answer_json or {}).get("choices"):
            row.answer_json = {"choices": [c.strip() for c in answer.split(",") if c.strip()][:20]}
        else:
            row.answer_json = {"value": answer}
        row.updated_at = _now()
        db.commit()
        return _serialize(row)


def delete_learned(user_id: int, learned_id: int | None = None) -> int:
    with SessionLocal() as db:
        statement = delete(LearnedAnswer).where(LearnedAnswer.user_id == user_id)
        if learned_id is not None:
            statement = statement.where(LearnedAnswer.id == learned_id)
        count = db.execute(statement).rowcount
        db.commit()
        return count


def mark_used(user_id: int, ids: list[int]):
    if not ids:
        return
    with SessionLocal() as db:
        for row in db.scalars(
            select(LearnedAnswer).where(LearnedAnswer.user_id == user_id, LearnedAnswer.id.in_(set(ids)))
        ):
            row.use_count = (row.use_count or 0) + 1
            row.used_at = _now()
        db.commit()
