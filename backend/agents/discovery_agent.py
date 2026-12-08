"""
Discovery agent (DISC-1..3): search_jobs -> normalize -> dedupe_jobs ->
filter (title, seniority, excluded companies, remote eligibility) -> store.

Read-only towards the outside world; every source keeps its apply URL.
"""

import logging
import re
from concurrent.futures import ThreadPoolExecutor

from core.config import settings
from services.job_deduplicator import deduplicate_jobs
from services.job_normalizer import normalize_job
from services.job_repository import save_job
from tools.job_sources import get_job_sources
from tools.vector_store import store_jobs


logger = logging.getLogger(__name__)


# ----------------------------------------------------------------------
# Remote eligibility (DISC-3)
# ----------------------------------------------------------------------

COUNTRY_ALIASES = {
    "united states": ["united states", "usa", "u.s.", "us", "america"],
    "united kingdom": ["united kingdom", "uk", "england", "great britain"],
    "united arab emirates": ["united arab emirates", "uae"],
}

WORLDWIDE_TERMS = [
    "worldwide", "anywhere", "global", "work from anywhere",
    "all countries", "no location restriction",
]

# Regions -> (countries they clearly contain)
REGION_MEMBERS = {
    "europe": ["germany", "france", "spain", "italy", "portugal", "poland",
               "netherlands", "ireland", "sweden", "norway", "denmark",
               "finland", "switzerland", "austria", "belgium", "united kingdom",
               "czechia", "romania", "greece", "hungary", "croatia"],
    "eu": ["germany", "france", "spain", "italy", "portugal", "poland",
           "netherlands", "ireland", "sweden", "denmark", "finland",
           "austria", "belgium", "czechia", "romania", "greece", "hungary"],
    "north america": ["united states", "canada", "mexico"],
    "americas": ["united states", "canada", "mexico", "brazil", "argentina",
                 "colombia", "chile", "peru"],
    "latam": ["mexico", "brazil", "argentina", "colombia", "chile", "peru"],
    "apac": ["india", "pakistan", "bangladesh", "sri lanka", "philippines",
             "indonesia", "malaysia", "singapore", "vietnam", "thailand",
             "australia", "new zealand", "japan", "south korea"],
    "asia": ["india", "pakistan", "bangladesh", "sri lanka", "philippines",
             "indonesia", "malaysia", "singapore", "vietnam", "thailand",
             "japan", "south korea", "china", "united arab emirates"],
    "emea": ["germany", "france", "spain", "italy", "united kingdom",
             "united arab emirates", "egypt", "south africa", "nigeria",
             "kenya", "pakistan", "saudi arabia", "turkey"],
    "middle east": ["united arab emirates", "saudi arabia", "qatar",
                    "egypt", "jordan", "turkey"],
    "africa": ["egypt", "south africa", "nigeria", "kenya", "ghana", "morocco"],
}

KNOWN_COUNTRIES = sorted({
    country
    for members in REGION_MEMBERS.values()
    for country in members
} | {"china", "hong kong", "israel", "cyprus", "malta", "lithuania",
     "latvia", "estonia", "ukraine", "serbia", "bulgaria"})


def contains_term(text, terms) -> bool:
    text = str(text or "").lower()

    return any(
        re.search(
            r"(?<![a-z0-9])" + re.escape(term.lower()) + r"(?![a-z0-9])",
            text,
        )
        for term in terms
    )


def _aliases(country: str) -> list[str]:
    country = country.lower().strip()
    return COUNTRY_ALIASES.get(country, [country])


def get_candidate_country(profile: dict | None) -> str | None:
    profile = profile if isinstance(profile, dict) else {}

    country = profile.get("country")

    if country:
        return str(country).strip()

    location = str(profile.get("location") or "").lower()

    for candidate in KNOWN_COUNTRIES + list(COUNTRY_ALIASES):
        if contains_term(location, _aliases(candidate)):
            return candidate.title()

    return settings.DEFAULT_CANDIDATE_COUNTRY


def classify_remote_eligibility(job: dict, candidate_country: str | None) -> str:
    """worldwide | eligible | unknown | restricted | non_remote"""

    if job.get("remote") is False:
        return "non_remote"

    scope = str(job.get("remote_scope") or "").strip().lower()

    if not scope:
        return "unknown"

    country = (candidate_country or "").lower().strip()

    if country and contains_term(scope, _aliases(country)):
        return "eligible"

    for region, members in REGION_MEMBERS.items():
        if contains_term(scope, [region]):
            if country and country in members:
                return "eligible"

    mentions_country = contains_term(
        scope,
        [alias for c in KNOWN_COUNTRIES for alias in _aliases(c)]
        + [alias for aliases in COUNTRY_ALIASES.values() for alias in aliases],
    )
    mentions_region = contains_term(scope, list(REGION_MEMBERS))

    if mentions_country or mentions_region:
        # Restricted to places that do not include the candidate.
        # Without a known candidate country we cannot confirm eligibility.
        return "restricted" if country else "unknown"

    if contains_term(scope, WORLDWIDE_TERMS):
        return "worldwide"

    return "unknown"


# ----------------------------------------------------------------------
# Title / seniority filters
# ----------------------------------------------------------------------

SENIORITY_WORDS = {
    "junior", "senior", "sr", "sr.", "jr", "jr.", "lead", "principal",
    "staff", "intern", "entry", "level", "entry-level", "mid", "mid-level",
}

EXCLUDED_ROLE_TERMS = [
    "developer relations", "developer advocate", "developer evangelist",
    "ai marketer", "ai marketing", "ads reviewer", "content reviewer",
    "copywriter", "linguist", "ai trainer", "data annotator",
]


def get_title_keywords(preferred_title):
    title = str(preferred_title or "").lower().strip()

    if not title:
        return []

    if "python" in title:
        return ["python"]

    if "backend" in title or "back-end" in title:
        return ["backend", "back-end", "back end", "server-side",
                "full-stack", "full stack", "api engineer"]

    if any(term in title for term in [
        "artificial intelligence", "machine learning", "ai engineer",
        "ml engineer", "llm",
    ]):
        return ["artificial intelligence", "machine learning", "ml engineer",
                "ai engineer", "ai developer", "llm", "generative ai",
                "ai platform", "ai software engineer"]

    if "intern" in title:
        return ["intern", "internship", "praktikum", "trainee"]

    if "software" in title:
        return ["software engineer", "software developer",
                "software engineering", "software development"]

    if "full stack" in title or "full-stack" in title:
        return ["full stack", "full-stack", "fullstack"]

    if "frontend" in title or "front-end" in title:
        return ["frontend", "front-end", "front end", "react", "ui engineer"]

    core = " ".join(
        word for word in title.split() if word not in SENIORITY_WORDS
    ).strip()

    return [core or title]


def title_matches_preferences(job_title, preferred_titles):
    if not preferred_titles:
        return True

    if contains_term(job_title, EXCLUDED_ROLE_TERMS):
        return False

    return any(
        contains_term(job_title, get_title_keywords(preferred))
        for preferred in preferred_titles
    )


JUNIOR_LEVELS = {"intern", "entry-level", "entry level", "junior", "graduate"}

SENIOR_TERMS = ["senior", "sr.", "sr", "staff", "principal", "lead",
                "director", "head of", "chief", "vice president", "vp",
                "architect", "manager"]


def matches_seniority(job_title, seniority):
    if not seniority or str(seniority).lower() not in JUNIOR_LEVELS:
        return True

    return not contains_term(job_title, SENIOR_TERMS)


# ----------------------------------------------------------------------
# Agent
# ----------------------------------------------------------------------

def search_jobs(sources=None) -> tuple[list[dict], dict]:
    """Fetch and normalize jobs from all sources in parallel."""

    sources = sources if sources is not None else get_job_sources()
    stats = {}
    jobs = []

    def fetch(source):
        return source, source.fetch_jobs()

    with ThreadPoolExecutor(max_workers=max(1, len(sources))) as executor:
        futures = [executor.submit(fetch, source) for source in sources]

        for future, source in zip(futures, sources):
            key = getattr(source, "cache_key", source.name)

            try:
                _, raw_jobs = future.result()
            except Exception as error:  # noqa: BLE001 - record, don't fail run
                logger.warning("Job source %s failed: %s", key, error)
                stats[key] = {"status": "failed", "error": str(error)[:300]}
                continue

            normalized = 0

            for raw_job in raw_jobs:
                try:
                    job = normalize_job(raw_job, source.name)
                except Exception:  # noqa: BLE001
                    job = None

                if job:
                    job["attribution"] = source.attribution
                    jobs.append(job)
                    normalized += 1

            stats[key] = {
                "status": "ok",
                "fetched": len(raw_jobs),
                "normalized": normalized,
            }

    return jobs, stats


def filter_jobs(jobs, preferences, profile):
    preferences = preferences or {}

    preferred_titles = [
        title.strip()
        for title in (preferences.get("titles") or [])
        if isinstance(title, str) and title.strip()
    ] or [
        title for title in (profile or {}).get("titles", [])
        if isinstance(title, str) and title.strip()
    ]

    excluded_companies = {
        company.strip().lower()
        for company in preferences.get("excluded_companies") or []
        if isinstance(company, str) and company.strip()
    }

    seniority = preferences.get("seniority") or (profile or {}).get("seniority")
    candidate_country = get_candidate_country(profile)

    eligible = []
    rejected = {"excluded_company": 0, "title": 0, "seniority": 0, "location": 0}

    for job in jobs:
        title = job.get("title") or ""

        if (job.get("company") or "").strip().lower() in excluded_companies:
            rejected["excluded_company"] += 1
            continue

        if not title_matches_preferences(title, preferred_titles):
            rejected["title"] += 1
            continue

        if not matches_seniority(title, seniority):
            rejected["seniority"] += 1
            continue

        status = classify_remote_eligibility(job, candidate_country)

        if status in {"non_remote", "restricted"}:
            rejected["location"] += 1
            continue

        job["remote_eligibility"] = status
        job["location_verification_required"] = status == "unknown"
        eligible.append(job)

    return eligible, rejected, candidate_country


def discovery_agent(state: dict) -> dict:
    """Returns {"jobs": [...small job refs...], "stats": {...}}."""

    preferences = state.get("job_preferences") or {}
    profile = state.get("profile") or {}

    jobs, source_stats = search_jobs()
    unique_jobs = deduplicate_jobs(jobs)

    eligible, rejected, candidate_country = filter_jobs(
        unique_jobs, preferences, profile
    )

    stored = []

    for job in eligible:
        try:
            job_id = save_job(job)
        except Exception:  # noqa: BLE001
            logger.exception("Failed to save job %s", job.get("source_job_id"))
            continue

        if job_id is not None:
            job["db_job_id"] = job_id
            stored.append(job)

    embedded = store_jobs(stored)

    job_refs = [
        {
            "db_job_id": job["db_job_id"],
            "source": job["source"],
            "source_job_id": job["source_job_id"],
            "title": job["title"],
            "company": job["company"],
            "remote_eligibility": job["remote_eligibility"],
            "location_verification_required": job["location_verification_required"],
        }
        for job in stored
    ]

    stats = {
        "sources": source_stats,
        "fetched": len(jobs),
        "unique": len(unique_jobs),
        "filtered_out": rejected,
        "candidates": len(job_refs),
        "embedded": embedded,
        "candidate_country": candidate_country,
    }

    logger.info("Discovery finished: %s", stats)

    return {"jobs": job_refs, "stats": stats}
