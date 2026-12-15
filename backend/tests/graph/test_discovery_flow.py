"""Discover workflow end to end with a fake job source (no network)."""

from uuid import uuid4

import agents.discovery_agent as discovery_agent
from agents.runner import start_workflow
from services.match_repository import get_user_matches
from tests.conftest import PROFILE
from tools.job_sources.base import JobSource


class FakeSource(JobSource):
    name = "remotive"
    attribution = "test"

    def __init__(self, suffix):
        self.suffix = suffix

    @property
    def cache_key(self):
        return f"fake-{self.suffix}"

    def _fetch(self):
        return [
            {
                "id": f"py-{self.suffix}",
                "title": "Backend Developer",
                "company_name": f"Python Co {self.suffix}",
                "description": "<p>Python, FastAPI, SQL and Docker backend work.</p>",
                "url": "https://example.com/jobs/py",
                "candidate_required_location": "Worldwide",
            },
            {
                "id": f"us-{self.suffix}",
                "title": "Backend Developer",
                "company_name": f"US Only Co {self.suffix}",
                "description": "Python backend",
                "url": "https://example.com/jobs/us",
                "candidate_required_location": "USA Only",
            },
            {
                "id": f"sales-{self.suffix}",
                "title": "Sales Manager",
                "company_name": f"Sales Co {self.suffix}",
                "description": "Sales",
                "url": "https://example.com/jobs/sales",
                "candidate_required_location": "Worldwide",
            },
            {
                "id": f"senior-{self.suffix}",
                "title": "Senior Backend Developer",
                "company_name": f"Senior Co {self.suffix}",
                "description": "Python",
                "url": "https://example.com/jobs/senior",
                "candidate_required_location": "Worldwide",
            },
        ]


def test_discover_run_ranks_and_saves_matches(seeded, monkeypatch):
    suffix = uuid4().hex[:8]
    monkeypatch.setattr(discovery_agent, "get_job_sources", lambda: [FakeSource(suffix)])

    thread_id = str(uuid4())
    result = start_workflow(
        {
            "user_id": seeded["user_id"],
            "workflow_mode": "discover",
            "resume_id": seeded["resume_id"],
            "profile": PROFILE,
            "job_preferences": {"titles": ["Backend Developer"], "seniority": "junior"},
        },
        thread_id,
    )

    assert result["run_status"] == "completed"
    assert result["final_status"] == "matches_ready"

    # Only the worldwide, junior-friendly backend job survives the filters.
    titles = [(job["company"]) for job in result["jobs"]]
    assert titles == [f"Python Co {suffix}"]

    matches = [
        match for match in get_user_matches(seeded["user_id"])
        if match["job"]["company"] == f"Python Co {suffix}"
    ]
    assert len(matches) == 1
    assert matches[0]["rationale"]
    assert matches[0]["matched_skills"]
    assert matches[0]["gaps"] == ["Kubernetes"]
    assert 0 < matches[0]["score"] <= 100


def test_new_resume_changes_search_titles_and_match_list(seeded):
    from agents.discovery_agent import filter_jobs
    from database.connection import SessionLocal
    from database.models import JobMatch, Resume
    from services.match_repository import get_user_matches, save_match
    from services.resume_repository import save_resume

    jobs = [
        {"title": "Backend Developer", "company": "A", "remote_scope": "Worldwide"},
        {"title": "Data Analyst", "company": "B", "remote_scope": "Worldwide"},
    ]
    preferences = {"titles": ["Backend Developer"]}

    # The new resume's titles are searched too, next to the Preferences titles.
    eligible, _, _ = filter_jobs(jobs, preferences, {"titles": ["Data Analyst"]})
    assert {job["title"] for job in eligible} == {"Backend Developer", "Data Analyst"}
    eligible, _, _ = filter_jobs(jobs, preferences, {"titles": []})
    assert {job["title"] for job in eligible} == {"Backend Developer"}

    user_id = seeded["user_id"]
    before = get_user_matches(user_id)
    assert [m["match_id"] for m in before] == [seeded["match_id"]]

    # Scoring the same job again reuses its match.
    with SessionLocal() as db:
        old_job = db.get(JobMatch, seeded["match_id"]).job_id
    same = save_match(user_id=user_id, job_id=old_job, resume_id=seeded["resume_id"],
                             score=50, rationale="x", status="new")
    assert same == seeded["match_id"], "one match per job"

    new_resume = save_resume(user_id, "new.pdf", "text", {"titles": ["Data Analyst"]})
    assert get_user_matches(user_id) == [], "old resume's untouched matches are hidden"

    # Scoring against the new resume brings the job back under it.
    save_match(user_id=user_id, job_id=old_job, resume_id=new_resume, score=70, rationale="new")
    after = get_user_matches(user_id)
    assert [(m["match_id"], m["resume_id"], m["score"]) for m in after] == [(seeded["match_id"], new_resume, 70)]

    # Switching back to the old resume shows nothing new, but a shortlist stays.
    with SessionLocal() as db:
        db.get(JobMatch, seeded["match_id"]).status = "shortlisted"
        for r in db.query(Resume).filter(Resume.user_id == user_id):
            r.is_active = r.id == seeded["resume_id"]
        db.commit()
    assert [m["match_id"] for m in get_user_matches(user_id)] == [seeded["match_id"]]
