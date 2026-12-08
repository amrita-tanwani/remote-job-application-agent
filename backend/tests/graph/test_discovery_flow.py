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
