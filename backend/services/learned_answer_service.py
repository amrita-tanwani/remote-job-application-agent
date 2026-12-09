"""
Answers the user typed on employer forms, saved to reuse.

When the user submits a form in the tab Relay opened, the extension sends
the questions the user answered themselves (or changed). Next time a form
asks the same question (or a very similar one), that answer is filled in.

Personal questions (gender, ethnicity, nationality...) are kept only if
the user opted in: the answer is encrypted and never sent to the AI.
Never kept: ID numbers, legal history, consent questions, identity fields
(they come from the resume), files.
"""

import json
import re
from datetime import datetime, timezone

from sqlalchemy import delete, func, select

from database.connection import SessionLocal
from database.models import AnswerProfile, LearnedAnswer


MAX_PER_USER = 300
MAX_VALUE = 3000
LEARNING_FLAG = "_learning_disabled"
PERSONAL_FLAG = "_personal_enabled"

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


def _read_answer(row: LearnedAnswer) -> dict | None:
    from core.secret_box import SecretUnavailable, decrypt

    data = dict(row.answer_json or {})
    if "enc" in data:
        try:
            return json.loads(decrypt(data["enc"]))
        except (SecretUnavailable, ValueError):
            return None
    return data


def _store_answer(answer: dict, personal: bool) -> dict:
    from core.secret_box import encrypt

    return {"enc": encrypt(json.dumps(answer))} if personal else answer


def answer_text(answer: dict) -> str:
    if answer.get("choices"):
        return ", ".join(answer["choices"])
    return str(answer.get("value") or "")


# ------------------------------------------------------------ settings

def _flags(user_id: int) -> dict:
    with SessionLocal() as db:
        profile = db.get(AnswerProfile, user_id)
        return dict((profile.answers_json if profile else None) or {})


def learning_enabled(user_id: int) -> bool:
    return not bool(_flags(user_id).get(LEARNING_FLAG))


def personal_enabled(user_id: int) -> bool:
    """Off unless the user turned it on."""

    flags = _flags(user_id)
    return bool(flags.get(PERSONAL_FLAG)) and not flags.get(LEARNING_FLAG)


def _set_flag(user_id: int, flag: str, on: bool):
    with SessionLocal() as db:
        profile = db.get(AnswerProfile, user_id)
        if profile is None:
            profile = AnswerProfile(user_id=user_id, answers_json={})
            db.add(profile)
        answers = dict(profile.answers_json or {})
        if on:
            answers[flag] = True
        else:
            answers.pop(flag, None)
        profile.answers_json = answers
        profile.updated_at = _now()
        db.commit()


def set_learning_enabled(user_id: int, enabled: bool) -> bool:
    _set_flag(user_id, LEARNING_FLAG, not enabled)
    return enabled


def set_personal_enabled(user_id: int, enabled: bool) -> int:
    """Turning it off deletes the saved personal answers. Returns how many."""

    _set_flag(user_id, PERSONAL_FLAG, enabled)
    if enabled:
        return 0
    with SessionLocal() as db:
        count = db.execute(
            delete(LearnedAnswer).where(LearnedAnswer.user_id == user_id, LearnedAnswer.personal.is_(True))
        ).rowcount
        db.commit()
        return count


# --------------------------------------------------------------- store

def _serialize(row: LearnedAnswer) -> dict:
    answer = _read_answer(row) or {}
    return {
        "id": row.id,
        "question": row.question,
        "type": row.field_type,
        "personal": bool(row.personal),
        "answer": answer_text(answer) if answer else "(can't be read: the encryption key changed)",
        "choices": list(answer.get("choices") or []),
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
        items = []
        for r in rows:
            answer = _read_answer(r)
            if answer:
                items.append(
                    {"id": r.id, "question": r.question, "key": r.question_key, "type": r.field_type,
                     "personal": bool(r.personal), "answer": answer}
                )
        return items


def save_learned(user_id: int, items: list[dict], *, company: str | None, source_host: str | None) -> int:
    """Upsert answers by question. Returns how many were saved."""

    from services.form_answer_service import CONSENT, NEVER_SAVE, is_personal

    if not learning_enabled(user_id):
        return 0
    personal_ok = personal_enabled(user_id)

    saved = 0
    now = _now()
    with SessionLocal() as db:
        for item in items:
            question = _clean(item.get("label"), 400)
            text = f"{question} {item.get('description') or ''}"
            if not question or NEVER_SAVE.search(question) or CONSENT.search(text):
                continue
            personal = is_personal(question)
            if personal and not personal_ok:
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
            row.personal = personal
            row.answer_json = _store_answer(answer, personal)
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
        old = _read_answer(row) or {}
        if old.get("choices"):
            new = {"choices": [c.strip() for c in answer.split(",") if c.strip()][:20]}
        else:
            new = {"value": answer}
        row.answer_json = _store_answer(new, bool(row.personal))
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
