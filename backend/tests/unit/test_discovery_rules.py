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


def test_remote_eligibility_aliases_and_regions():
    c = classify_remote_eligibility
    assert c({"remote_scope": "USA Only"}, "US") == "eligible"
    assert c({"remote_scope": "United States"}, "USA") == "eligible"
    assert c({"remote_scope": "US"}, "United States") == "eligible"
    assert c({"remote_scope": "Europe"}, "UK") == "eligible"
    assert c({"remote_scope": "Europe"}, "Lithuania") == "eligible"
    assert c({"remote_scope": "EU"}, "Bulgaria") == "eligible"
    assert c({"remote_scope": "Remote - LATAM"}, "Brazil") == "eligible"
    # "us" inside ordinary words is not the United States.
    assert c({"remote": True, "remote_scope": "Join us remotely"}, "Pakistan") == "unknown"


def test_remote_eligibility_exclusions_and_worldwide():
    c = classify_remote_eligibility
    assert c({"remote_scope": "Anywhere except India"}, "India") == "restricted"
    assert c({"remote_scope": "Anywhere except India"}, "Pakistan") == "worldwide"
    assert c({"remote_scope": "Worldwide, excluding Europe"}, "Germany") == "restricted"
    assert c({"remote_scope": "Remote, not available in the UK"}, "United Kingdom") == "restricted"
    assert c({"remote_scope": "Worldwide (preferably US timezones)"}, "India") == "worldwide"
    assert c({"remote_scope": "USA, Canada, Worldwide"}, "Pakistan") == "worldwide"
    # "Anywhere in the US" is a country restriction, not worldwide.
    assert c({"remote_scope": "Anywhere in the US"}, "Pakistan") == "restricted"
    assert c({"remote_scope": "Anywhere in the US"}, "USA") == "eligible"


def test_remote_eligibility_office_jobs():
    c = classify_remote_eligibility
    assert c({"remote": None, "remote_scope": "San Francisco, CA"}, "Pakistan") == "non_remote"
    assert c({"remote_scope": "Berlin"}, "Germany") == "non_remote"
    assert c({"remote_scope": "Hybrid - London"}, "UK") == "non_remote"
    assert c({"remote": True, "remote_scope": "Berlin"}, "Germany") == "unknown"
    assert c({"remote": True, "remote_scope": "Remote"}, "Germany") == "unknown"


def test_ats_office_jobs_are_not_remote():
    gh_office = normalize_job(
        {"id": 1, "title": "Engineer", "company_name": "Acme",
         "absolute_url": "https://a.com/1", "location": {"name": "New York, NY"}},
        "greenhouse",
    )
    gh_remote = normalize_job(
        {"id": 2, "title": "Engineer", "company_name": "Acme",
         "absolute_url": "https://a.com/2", "location": {"name": "Remote - US"}},
        "greenhouse",
    )
    lever_hybrid = normalize_job(
        {"id": "3", "text": "Engineer", "company": "Acme",
         "applyUrl": "https://a.com/3", "workplaceType": "hybrid",
         "categories": {"location": "London"}},
        "lever",
    )

    assert gh_office["remote"] is False
    assert gh_remote["remote"] is True
    assert lever_hybrid["remote"] is False
    assert classify_remote_eligibility(gh_office, "United States") == "non_remote"
    assert classify_remote_eligibility(gh_remote, "USA") == "eligible"


def test_candidate_country_from_location():
    assert get_candidate_country({"location": "Karachi, Pakistan"}) == "Pakistan"
    assert get_candidate_country({"country": "Germany"}) == "Germany"
    assert get_candidate_country({"country": "USA"}) == "United States"
    assert get_candidate_country({"location": "Austin, TX, USA"}) == "United States"
    assert get_candidate_country({"location": "Vilnius, Lithuania"}) == "Lithuania"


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


def test_titles_match_by_role_family():
    prefs = ["Freelance Full-Stack Developer", "IT and AI Automation"]
    m = lambda title: title_matches_preferences(title, prefs)

    # Full-stack accepts its neighbours.
    assert m("Full-Stack Developer")
    assert m("Senior Backend Engineer (Python)")
    assert m("Frontend Engineer - React")
    assert m("Software Engineer")
    assert m("Web Developer")
    # AI automation accepts AI and automation engineering roles.
    assert m("AI Automation Engineer")
    assert m("Machine Learning Engineer")
    assert m("LLM Engineer")
    assert m("Workflow Automation Specialist")
    # Not technical roles, even with a matching word.
    assert not m("Product Manager - AI Stockbroking")
    assert not m("Product Marketeer (AI/SaaS)")
    assert not m("AI Trainer")
    assert not m("Customer Success Manager")
    assert not m("Account Executive")
    assert not m("Staff Accountant")


def test_python_preference_accepts_backend_roles():
    assert title_matches_preferences("Senior Backend Engineer", ["Python Developer"])
    assert not title_matches_preferences("Java Sales Lead", ["Python Developer"])
