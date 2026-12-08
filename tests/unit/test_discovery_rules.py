from agents.discovery_agent import (
    classify_remote_eligibility,
    get_candidate_country,
    matches_seniority,
    title_matches_preferences,
)
from services.job_deduplicator import deduplicate_jobs
from services.job_normalizer import clean_text, normalize_job
from tools.scoring import find_skills, heuristic_score


def test_remote_eligibility():
    assert classify_remote_eligibility({"remote_scope": "Worldwide"}, "Pakistan") == "worldwide"
    assert classify_remote_eligibility({"remote_scope": "USA Only"}, "Pakistan") == "restricted"
    assert classify_remote_eligibility({"remote_scope": "Pakistan, India"}, "Pakistan") == "eligible"
    assert classify_remote_eligibility({"remote_scope": "APAC"}, "Pakistan") == "eligible"
    assert classify_remote_eligibility({"remote_scope": "Europe"}, "Pakistan") == "restricted"
    assert classify_remote_eligibility({"remote_scope": "Europe"}, None) == "unknown"
    assert classify_remote_eligibility({"remote_scope": ""}, "Pakistan") == "unknown"
    assert classify_remote_eligibility({"remote": False, "remote_scope": "Worldwide"}, "Pakistan") == "non_remote"


def test_candidate_country_from_location():
    assert get_candidate_country({"location": "Karachi, Pakistan"}) == "Pakistan"
    assert get_candidate_country({"country": "Germany"}) == "Germany"


def test_title_and_seniority_filters():
    assert title_matches_preferences("Senior Python Engineer", ["Python Developer"])
    assert not title_matches_preferences("Developer Advocate", ["Python Developer"])
    assert title_matches_preferences("Data Analyst II", ["Data Analyst"])
    assert not matches_seniority("Senior Backend Engineer", "junior")
    assert matches_seniority("Senior Backend Engineer", "senior")


def test_himalayas_empty_restrictions_mean_worldwide():
    job = normalize_job(
        {
            "guid": "https://himalayas.app/jobs/1",
            "title": "Backend Engineer",
            "companyName": "Acme",
            "applicationLink": "https://acme.com/apply",
            "locationRestrictions": [],
            "pubDate": 1765000000,
        },
        "himalayas",
    )

    assert job["remote_scope"] == "Worldwide"


def test_dedupe_across_sources():
    a = normalize_job(
        {"id": 1, "title": "Python Dev", "company_name": "Acme",
         "url": "https://a.com/1", "candidate_required_location": "Worldwide"},
        "remotive",
    )
    b = normalize_job(
        {"id": 2, "position": "Python  Dev", "company": "ACME",
         "url": "https://b.com/2", "location": "Worldwide"},
        "remoteok",
    )

    assert len(deduplicate_jobs([a, b])) == 1


def test_clean_text_strips_html():
    assert clean_text("<p>Hello&nbsp;<b>world</b></p>") == "Hello world"


def test_find_skills_handles_symbols():
    text = "We use C++, Node.js and Go."
    assert find_skills(["C++", "Node.js", "Java"], text) == ["C++", "Node.js"]


def test_heuristic_penalises_senior_roles_for_juniors():
    profile = {"skills": ["Python", "FastAPI"], "seniority": "junior", "titles": ["Backend Developer"]}
    job = {"title": "Backend Developer", "description": "Python FastAPI"}
    senior = {"title": "Senior Backend Developer", "description": "Python FastAPI"}

    assert heuristic_score(profile, job, 0.5)["score"] > heuristic_score(profile, senior, 0.5)["score"]
