"""
Test setup: isolated SQLite DB, checkpoint DB, Chroma dir and uploads in a
temp folder; LLM and embeddings replaced with deterministic fakes, so the
suite never calls DeepInfra or downloads models.
"""

import os
import sys
import tempfile
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

_TMP = Path(tempfile.mkdtemp(prefix="job-agent-tests-"))

os.environ.update({
    "API_KEY": "test-key",
    "MODEL_NAME": "test-model",
    "API_BASE_URL": "http://llm.invalid/v1",
    "JWT_SECRET_KEY": "test-secret-key-that-is-at-least-32-characters",
    "DATABASE_URL": f"sqlite:///{(_TMP / 'app.db').as_posix()}",
    "CHECKPOINT_DB_PATH": str(_TMP / "checkpoints.db"),
    "CHROMA_PATH": str(_TMP / "chroma"),
    "UPLOAD_DIR": str(_TMP / "uploads"),
    "RATE_LIMIT_ENABLED": "false",
    "LLM_MAX_RETRIES": "0",
    # The test DB is built with create_all, not Alembic.
    "CHECK_MIGRATIONS": "false",
})

from database.connection import Base, SessionLocal, engine  # noqa: E402
from database import models  # noqa: E402,F401
from database.models import Job, JobMatch, Preference, Resume, User  # noqa: E402
from schemas.application import DraftAnswer, LLMApplicationDraft  # noqa: E402
from schemas.resume import ResumeData  # noqa: E402
from services import llm as llm_service  # noqa: E402
from services.form_answer_service import LLMFieldAnswer, LLMFormAnswers  # noqa: E402
from services.security import hash_password  # noqa: E402
from tools.scoring import LLMMatchAssessment  # noqa: E402


Base.metadata.create_all(engine)


PROFILE = {
    "name": "Test Candidate",
    "location": "Lahore, Pakistan",
    "country": "Pakistan",
    "summary": "Backend developer building Python APIs.",
    "titles": ["Backend Developer"],
    "seniority": "junior",
    "years_experience": 1.5,
    "skills": ["Python", "FastAPI", "SQL", "Docker"],
    "experience": ["Backend Developer at Acme (2024-2025): built REST APIs"],
    "education": ["BSc Computer Science"],
    "projects": [],
    "links": [],
}


def fake_invoke_structured(schema, system_prompt, user_prompt):
    """Deterministic stand-in for the DeepInfra model."""

    if schema is ResumeData:
        return ResumeData(**PROFILE)

    if schema is LLMMatchAssessment:
        return LLMMatchAssessment(
            score=80,
            matched_skills=["Python", "FastAPI"],
            gaps=["Kubernetes"],
            reason="Strong Python API background that fits this backend role.",
        )

    if schema is LLMApplicationDraft:
        questions = [
            line[2:].strip()
            for line in user_prompt.splitlines()
            if line.startswith("- ")
        ]
        answers = []

        for question in questions:
            if "salary" in question.lower() or "notice" in question.lower():
                answers.append(DraftAnswer(question=question, needs_user=True))
            else:
                answers.append(DraftAnswer(
                    question=question,
                    answer="Based on my resume: Python and FastAPI APIs.",
                ))

        return LLMApplicationDraft(
            cover_note="Dear Hiring Team, I build Python APIs with FastAPI. Test Candidate",
            answers=answers,
        )

    if schema is LLMFormAnswers:
        import json
        import re

        fields = json.loads(re.search(r"<form_fields>\n(.*)\n</form_fields>", user_prompt, re.S).group(1))
        answers = []
        for field in fields:
            label = field["label"].lower()
            if "years" in label and field.get("options"):
                answers.append(LLMFieldAnswer(id=field["id"], choices=["1-3 years"], confidence="high"))
            elif "kubernetes" in label:
                # Not an option text: must come back as unknown.
                answers.append(LLMFieldAnswer(id=field["id"], choices=["Maybe"], confidence="high"))
            elif "why" in label:
                answers.append(LLMFieldAnswer(
                    id=field["id"], value="I build Python APIs and like your product.",
                    confidence="medium", note="Check the wording.",
                ))
            elif label == "degree":
                answers.append(LLMFieldAnswer(id=field["id"], choices=["Bachelor's Degree"], confidence="high"))
            elif label == "school":
                answers.append(LLMFieldAnswer(id=field["id"], value="University of the Punjab", confidence="high"))
            elif label == "discipline":
                answers.append(LLMFieldAnswer(id=field["id"], value="Basket Weaving", confidence="high"))
            elif "portfolio" in label:
                answers.append(LLMFieldAnswer(id=field["id"], value="mysite.dev", confidence="high"))
            else:
                answers.append(LLMFieldAnswer(id=field["id"], confidence="low", note="Not in the facts."))
        return LLMFormAnswers(answers=answers)

    raise AssertionError(f"Unexpected schema {schema}")


@pytest.fixture(autouse=True)
def fake_llm(monkeypatch):
    monkeypatch.setattr(llm_service, "invoke_structured", fake_invoke_structured)


@pytest.fixture(autouse=True)
def fake_embeddings(monkeypatch):
    def fake_embed_texts(texts):
        # Cheap bag-of-words style vector: stable and model-free.
        # numpy float32 arrays, like the real ONNX model returns - the graph
        # state must still be checkpoint-serializable.
        import numpy as np

        vocab = ["python", "fastapi", "sql", "docker", "backend", "java", "sales"]
        return [
            np.array(
                [text.lower().count(word) + 0.01 for word in vocab],
                dtype=np.float32,
            )
            for text in texts
        ]

    import tools.embedding as embedding
    import tools.vector_store as vector_store
    import agents.matching_agent as matching_agent

    monkeypatch.setattr(embedding, "embed_texts", fake_embed_texts)
    monkeypatch.setattr(vector_store, "embed_texts", fake_embed_texts)
    monkeypatch.setattr(
        matching_agent, "embed_text", lambda text: fake_embed_texts([text])[0]
    )


_counter = {"value": 0}


def _unique(prefix):
    _counter["value"] += 1
    return f"{prefix}{_counter['value']}"


@pytest.fixture
def seeded():
    """A user with an active resume, preferences, a job and a match."""

    with SessionLocal() as db:
        user = User(
            email=f"{_unique('user')}@example.com",
            password_hash=hash_password("password123"),
            is_active=True,
        )
        db.add(user)
        db.flush()

        resume = Resume(
            user_id=user.id,
            file_path="unused.pdf",
            raw_text="resume text",
            parsed_json=PROFILE,
            is_active=True,
        )
        job = Job(
            source="test",
            source_job_id=_unique("job"),
            title="Backend Developer (Python)",
            company="Example Co",
            description="We need Python, FastAPI and SQL skills.",
            apply_url="https://jobs.example.com/apply/1",
            remote_scope="Worldwide",
        )
        db.add_all([resume, job])
        db.flush()

        db.add(Preference(
            user_id=user.id,
            titles_json=["Backend Developer"],
            seniority="junior",
            excluded_companies_json=[],
            daily_cap=5,
        ))

        match = JobMatch(
            user_id=user.id,
            job_id=job.id,
            resume_id=resume.id,
            score=75.0,
            rationale="Good fit.",
            details_json={"matched_skills": ["Python"], "gaps": []},
            status="new",
        )
        db.add(match)
        db.commit()

        return {
            "user_id": user.id,
            "email": user.email,
            "resume_id": resume.id,
            "job_id": job.id,
            "match_id": match.id,
        }
