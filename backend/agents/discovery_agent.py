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

# Canonical country name -> aliases matched case-insensitively.
COUNTRY_ALIASES = {
    "united states": ["united states", "united states of america", "u.s.",
                      "u.s.a.", "america"],
    "united kingdom": ["united kingdom", "great britain", "britain", "england",
                       "scotland", "wales", "northern ireland"],
    "united arab emirates": ["united arab emirates"],
    "czechia": ["czechia", "czech republic"],
    "south korea": ["south korea", "korea", "republic of korea"],
    "netherlands": ["netherlands", "the netherlands", "holland"],
    "turkey": ["turkey", "türkiye", "turkiye"],
}

# Short upper-case codes are matched case-sensitively, so "us" in
# "join us" never counts as a country.
COUNTRY_CODES = {
    "US": "united states", "USA": "united states",
    "UK": "united kingdom", "GB": "united kingdom",
    "UAE": "united arab emirates", "KSA": "saudi arabia",
}

_WESTERN_EUROPE = [
    "germany", "france", "spain", "italy", "portugal", "netherlands",
    "belgium", "luxembourg", "ireland", "austria", "switzerland",
    "liechtenstein", "monaco", "andorra",
]
_NORDICS = ["sweden", "norway", "denmark", "finland", "iceland"]
_EASTERN_EUROPE = [
    "poland", "czechia", "slovakia", "hungary", "romania", "bulgaria",
    "croatia", "slovenia", "serbia", "bosnia and herzegovina", "montenegro",
    "north macedonia", "albania", "kosovo", "moldova", "ukraine",
    "lithuania", "latvia", "estonia", "greece", "cyprus", "malta",
]
_EU = [
    "austria", "belgium", "bulgaria", "croatia", "cyprus", "czechia",
    "denmark", "estonia", "finland", "france", "germany", "greece",
    "hungary", "ireland", "italy", "latvia", "lithuania", "luxembourg",
    "malta", "netherlands", "poland", "portugal", "romania", "slovakia",
    "slovenia", "spain", "sweden",
]
_NORTH_AMERICA = ["united states", "canada", "mexico"]
_LATAM = [
    "mexico", "brazil", "argentina", "colombia", "chile", "peru", "uruguay",
    "paraguay", "bolivia", "ecuador", "venezuela", "costa rica", "panama",
    "guatemala", "honduras", "el salvador", "nicaragua",
    "dominican republic", "puerto rico",
]
_SOUTH_ASIA = ["india", "pakistan", "bangladesh", "sri lanka", "nepal"]
_SOUTHEAST_ASIA = [
    "philippines", "indonesia", "malaysia", "singapore", "vietnam",
    "thailand", "cambodia",
]
_EAST_ASIA = ["japan", "south korea", "china", "hong kong", "taiwan"]
_OCEANIA = ["australia", "new zealand"]
_MIDDLE_EAST = [
    "united arab emirates", "saudi arabia", "qatar", "bahrain", "kuwait",
    "oman", "jordan", "lebanon", "israel", "turkey",
]
_AFRICA = [
    "egypt", "south africa", "nigeria", "kenya", "ghana", "morocco",
    "tunisia", "algeria", "ethiopia", "uganda", "rwanda", "tanzania",
]
_EUROPE = _WESTERN_EUROPE + _NORDICS + _EASTERN_EUROPE + ["united kingdom"]

# Region -> (aliases, member countries).
REGIONS = {
    "europe": (["europe", "european"], _EUROPE),
    "eu": (["eu", "european union", "eea"],
           _EU + ["norway", "iceland", "liechtenstein"]),
    "nordics": (["nordics", "nordic", "scandinavia"], _NORDICS),
    "north america": (["north america"], _NORTH_AMERICA),
    "americas": (["americas"], _NORTH_AMERICA + _LATAM),
    "latam": (["latam", "latin america", "south america", "central america"],
              _LATAM),
    "apac": (["apac", "asia pacific", "asia-pacific"],
             _SOUTH_ASIA + _SOUTHEAST_ASIA + _EAST_ASIA + _OCEANIA),
    "asia": (["asia"],
             _SOUTH_ASIA + _SOUTHEAST_ASIA + _EAST_ASIA + _MIDDLE_EAST),
    "emea": (["emea"], _EUROPE + _MIDDLE_EAST + _AFRICA + ["pakistan"]),
    "middle east": (["middle east", "mena", "gcc"], _MIDDLE_EAST + ["egypt"]),
    "africa": (["africa"], _AFRICA),
}

KNOWN_COUNTRIES = sorted(
    {country for _, members in REGIONS.values() for country in members}
    | set(COUNTRY_ALIASES)
)

WORLDWIDE_TERMS = [
    "worldwide", "anywhere", "global", "globally", "work from anywhere",
    "all countries", "no location restriction", "no location restrictions",
    "fully distributed",
]

REMOTE_TERMS = ["remote", "remotely", "distributed", "work from home", "wfh"]
OFFICE_TERMS = ["hybrid", "on-site", "onsite", "on site", "in office", "in-office"]

# "Anywhere except India", "Worldwide, excluding EU", "not available in X".
_EXCLUSION_RE = re.compile(
    r"\b(?:except(?:\s+for)?|excluding|excl\.?|other than|but not|"
    r"not\s+(?:available|open|eligible|hiring)\s+(?:in|to|for|from)|"
    r"outside(?:\s+of)?)\b",
    re.IGNORECASE,
)
# "Anywhere in the US" is a country restriction, not a worldwide role.
_ANYWHERE_IN_RE = re.compile(
    r"\b(?:anywhere|globally)\s+(?:in|within|across|from)\b", re.IGNORECASE
)


def contains_term(text, terms) -> bool:
    text = str(text or "").lower()

    return any(
        re.search(
            r"(?<![a-z0-9])" + re.escape(term.lower()) + r"(?![a-z0-9])",
            text,
        )
        for term in terms
    )


def _code_positions(text: str, code: str):
    return re.finditer(
        r"(?<![A-Za-z0-9])" + re.escape(code) + r"(?![A-Za-z0-9])", text
    )


def _country_aliases(country: str) -> list[str]:
    return COUNTRY_ALIASES.get(country, [country])


def normalize_country(value) -> str | None:
    """Map free text such as "USA", "U.K." or "germany" to a canonical name."""
    raw = str(value or "").strip()

    if not raw:
        return None

    compact = raw.replace(".", "").upper()
    if compact in COUNTRY_CODES:
        return COUNTRY_CODES[compact]

    lowered = raw.lower().strip(" .")

    for canonical, aliases in COUNTRY_ALIASES.items():
        if lowered in aliases:
            return canonical

    return lowered


def _mentions_country(text: str, country: str) -> bool:
    if contains_term(text, _country_aliases(country)):
        return True

    return any(
        next(_code_positions(text, code), None)
        for code, name in COUNTRY_CODES.items()
        if name == country
    )


def _countries_in(text: str) -> set[str]:
    found = {c for c in KNOWN_COUNTRIES if contains_term(text, _country_aliases(c))}
    found |= {
        name for code, name in COUNTRY_CODES.items()
        if next(_code_positions(text, code), None)
    }
    return found


def _regions_in(text: str) -> set[str]:
    return {
        region for region, (aliases, _) in REGIONS.items()
        if contains_term(text, aliases)
    }


def _covers(text: str, country: str) -> bool:
    """Does the text name the country, or a region that contains it?"""
    if _mentions_country(text, country):
        return True

    return any(country in REGIONS[region][1] for region in _regions_in(text))


def get_candidate_country(profile: dict | None) -> str | None:
    profile = profile if isinstance(profile, dict) else {}

    country = normalize_country(profile.get("country"))

    if country:
        return country.title()

    location = str(profile.get("location") or "")
    lowered = location.lower()

    # The last place named wins: "Karachi, Pakistan", "Austin, TX, USA".
    best, best_pos = None, -1
    for candidate in KNOWN_COUNTRIES:
        for alias in _country_aliases(candidate):
            for m in re.finditer(
                r"(?<![a-z0-9])" + re.escape(alias) + r"(?![a-z0-9])", lowered
            ):
                if m.start() > best_pos:
                    best, best_pos = candidate, m.start()
    for code, name in COUNTRY_CODES.items():
        for m in _code_positions(location, code):
            if m.start() > best_pos:
                best, best_pos = name, m.start()

    if best:
        return best.title()

    default = normalize_country(settings.DEFAULT_CANDIDATE_COUNTRY)
    return default.title() if default else None


def classify_remote_eligibility(job: dict, candidate_country: str | None) -> str:
    """worldwide | eligible | unknown | restricted | non_remote

    Order matters:
      1. office and hybrid jobs are never remote-eligible;
      2. an exclusion naming the candidate's country (or a region containing
         it) wins over everything else;
      3. a worldwide term wins over a country mention
         ("Worldwide, US time zones preferred");
      4. a named country or region decides eligible / restricted;
      5. a bare city with no remote wording, from a source that does not
         mark the job remote, is an office job.
    """

    if job.get("remote") is False:
        return "non_remote"

    original = str(job.get("remote_scope") or "").strip()

    if not original:
        return "unknown"

    country = normalize_country(candidate_country)

    if contains_term(original, OFFICE_TERMS) and not contains_term(
        original, REMOTE_TERMS + WORLDWIDE_TERMS
    ):
        return "non_remote"

    match = _EXCLUSION_RE.search(original)
    included = original[: match.start()] if match else original
    excluded = original[match.end():] if match else ""

    if excluded and (
        not country
        or _covers(excluded, country)
    ) and (_countries_in(excluded) or _regions_in(excluded)):
        # Without a candidate country an exclusion list can't be checked.
        return "restricted" if country else "unknown"

    if contains_term(_ANYWHERE_IN_RE.sub(" ", included), WORLDWIDE_TERMS):
        return "worldwide"

    if country and _covers(included, country):
        return "eligible"

    if _countries_in(included) or _regions_in(included):
        # Limited to places that do not include the candidate. Without a
        # known candidate country eligibility cannot be confirmed.
        return "restricted" if country else "unknown"

    if excluded and country:
        # "Remote, except India" for a candidate outside India.
        return "worldwide"

    if job.get("remote") is not True and not contains_term(
        original, REMOTE_TERMS + WORLDWIDE_TERMS
    ):
        # "Berlin" or "San Francisco, CA" from a company job board.
        return "non_remote"

    return "unknown"


# ----------------------------------------------------------------------
# Title / seniority filters
# ----------------------------------------------------------------------

SENIORITY_WORDS = {
    "junior", "senior", "sr", "sr.", "jr", "jr.", "lead", "principal",
    "staff", "intern", "entry", "level", "entry-level", "mid", "mid-level",
}

# Words that describe the arrangement, not the role.
TITLE_NOISE_WORDS = {
    "freelance", "freelancer", "contract", "contractor", "remote",
    "part-time", "full-time", "temporary", "self-employed", "independent",
}

EXCLUDED_ROLE_TERMS = [
    "developer relations", "developer advocate", "developer evangelist",
    "ai marketer", "ai marketing", "ads reviewer", "content reviewer",
    "copywriter", "linguist", "ai trainer", "data annotator",
    "ai tutor", "ai writer", "rater",
]

# Role families. A preference and a job match when they share a family
# (or an adjacent one). Phrases are matched on word boundaries.
ROLE_FAMILIES = {
    "backend": [
        "backend", "back-end", "back end", "server-side", "api developer",
        "api engineer", "python", "django", "fastapi", "flask", "node.js",
        "nodejs", "node", "golang", "go developer", "ruby", "rails",
        "php", "laravel", "java", "spring", ".net", "c#",
    ],
    "frontend": [
        "frontend", "front-end", "front end", "react", "vue", "angular",
        "next.js", "nextjs", "ui engineer", "ui developer", "javascript",
        "typescript",
    ],
    "fullstack": ["full stack", "full-stack", "fullstack", "mern", "mean"],
    "software": [
        "software engineer", "software developer", "software engineering",
        "software development", "application developer", "web developer",
        "web engineer", "programmer", "sde", "product engineer",
    ],
    "ai": [
        "ai", "a.i.", "artificial intelligence", "machine learning", "ml",
        "llm", "llms", "genai", "gen ai", "generative ai", "nlp",
        "deep learning", "computer vision", "prompt engineer", "mlops",
        "reinforcement learning", "agentic", "ai agents",
        "rag",
    ],
    "automation": [
        "automation", "automations", "rpa", "workflow", "integration engineer",
        "integrations engineer", "integration developer", "no-code", "low-code",
        "zapier", "n8n", "make.com",
    ],
    "data": [
        "data analyst", "data scientist", "data engineer", "data engineering",
        "analytics engineer", "bi developer", "business intelligence",
        "data science", "analytics",
    ],
    "devops": [
        "devops", "sre", "site reliability", "platform engineer",
        "cloud engineer", "infrastructure engineer", "kubernetes",
    ],
    "mobile": [
        "mobile", "ios", "android", "flutter", "react native", "swift",
        "kotlin",
    ],
    "qa": [
        "qa", "quality assurance", "test engineer", "sdet", "test automation",
        "tester",
    ],
}

# Which job families satisfy a preference family.
ADJACENT_FAMILIES = {
    "fullstack": {"fullstack", "backend", "frontend", "software"},
    "backend": {"backend", "fullstack", "software"},
    "frontend": {"frontend", "fullstack", "software"},
    "software": {"software", "backend", "frontend", "fullstack"},
    "ai": {"ai", "automation"},
    "automation": {"automation", "ai"},
}

# A job title must name a hands-on technical role to count for a family.
# This keeps out "AI Product Manager", "React Recruiter" and the like.
ROLE_NOUNS = [
    "engineer", "engineering", "developer", "development", "dev",
    "programmer", "architect", "scientist", "specialist", "sde", "sre",
    "devops", "analyst", "intern", "internship", "trainee", "consultant",
    "technician", "expert", "builder", "coder", "lead", "tester", "qa",
    "researcher", "mlops", "devsecops",
]
NON_TECH_ROLE_TERMS = [
    "recruiter", "recruiting", "talent", "sales", "account executive",
    "marketing", "marketer", "product manager", "project manager",
    "customer success", "support specialist", "writer", "designer",
    "hr ", "human resources", "operations manager", "business development",
]


def _clean_title(title) -> str:
    words = str(title or "").lower().replace("/", " ").split()
    return " ".join(w for w in words if w.strip("()[],") not in TITLE_NOISE_WORDS)


def title_families(title) -> set[str]:
    text = _clean_title(title)
    return {
        family for family, terms in ROLE_FAMILIES.items()
        if contains_term(text, terms)
    }


def _core_phrase(title) -> str:
    text = _clean_title(title)
    core = " ".join(w for w in text.split() if w not in SENIORITY_WORDS)
    return core.strip() or text


def _is_technical_role(job_title) -> bool:
    return contains_term(job_title, ROLE_NOUNS) and not contains_term(
        job_title, NON_TECH_ROLE_TERMS
    )


def title_matches_preferences(job_title, preferred_titles):
    """Does the job title fit any of the user's target titles?

    Titles are compared by role family, so "Full-Stack Developer" accepts
    "Backend Engineer (Python)" and "IT and AI Automation" accepts
    "AI Automation Engineer". A preference with no known family falls back
    to its core phrase ("Data Analyst II" matches "Data Analyst").
    """

    preferred_titles = [t for t in preferred_titles or [] if str(t).strip()]

    if not preferred_titles:
        return True

    if contains_term(job_title, EXCLUDED_ROLE_TERMS):
        return False

    job_families = title_families(job_title)
    technical = _is_technical_role(job_title)

    for preferred in preferred_titles:
        wanted = set()
        for family in title_families(preferred):
            wanted |= ADJACENT_FAMILIES.get(family, {family})

        if wanted and technical and job_families & wanted:
            return True

        core = _core_phrase(preferred)
        if core and contains_term(_clean_title(job_title), [core]):
            return True

    return False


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

    # The titles in Preferences plus the active resume's titles: the
    # Preferences titles are pre-filled from the first resume, so without the
    # resume's own titles a new resume would find the same jobs as the old one.
    preferred_titles = []
    seen_titles = set()
    for title in [
        *(preferences.get("titles") or []),
        *((profile or {}).get("titles") or []),
    ]:
        if isinstance(title, str) and title.strip() and title.strip().lower() not in seen_titles:
            seen_titles.add(title.strip().lower())
            preferred_titles.append(title.strip())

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
