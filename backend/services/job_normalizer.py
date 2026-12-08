"""Normalize raw jobs from every source into one schema (DISC-2)."""

import hashlib
import html
import re

from schemas.job import JobSchema


_TAG = re.compile(r"<[^>]+>")
_SPACE = re.compile(r"\s+")


def clean_text(value, max_length: int | None = None) -> str:
    """Strip HTML tags/entities and collapse whitespace."""

    if not value:
        return ""

    text = html.unescape(_TAG.sub(" ", str(value)))
    text = _SPACE.sub(" ", text).strip()

    if max_length is not None:
        text = text[:max_length]

    return text


def _to_string(value):
    if value is None:
        return None

    if isinstance(value, list):
        joined = ", ".join(str(item) for item in value if item)
        return joined or None

    return str(value)


def _to_bool(value):
    if isinstance(value, bool):
        return value

    if isinstance(value, str):
        normalized = value.strip().lower()

        if normalized in {"true", "1", "yes"}:
            return True

        if normalized in {"false", "0", "no"}:
            return False

    if isinstance(value, int):
        return bool(value)

    return None


def _salary(minimum, maximum, currency=None, period=None):
    if not minimum and not maximum:
        return None

    return {
        "min": minimum or None,
        "max": maximum or None,
        "currency": currency,
        "period": period,
    }


def _identity_hash(title: str, company: str) -> str:
    """Same title at the same company counts as one job across sources."""

    key = f"{_SPACE.sub(' ', title.lower()).strip()}|{company.lower().strip()}"
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def normalize_job(raw_job, source):
    if not isinstance(raw_job, dict):
        return None

    job_id = None
    title = None
    company = None
    description = None
    apply_url = None
    remote_scope = None
    location = None
    remote = None
    posted_at = None
    salary_json = None

    if source == "himalayas":
        job_id = raw_job.get("guid")
        title = raw_job.get("title")
        company = raw_job.get("companyName")
        description = raw_job.get("description")
        apply_url = raw_job.get("applicationLink") or raw_job.get("guid")
        restrictions = raw_job.get("locationRestrictions")
        # An empty restriction list on Himalayas means "hire worldwide".
        remote_scope = (
            "Worldwide"
            if isinstance(restrictions, list) and not restrictions
            else restrictions
        )
        remote = True
        posted_at = raw_job.get("pubDate")
        salary_json = _salary(
            raw_job.get("minSalary"),
            raw_job.get("maxSalary"),
            raw_job.get("currency"),
        )

    elif source == "remotive":
        job_id = raw_job.get("id")
        title = raw_job.get("title")
        company = raw_job.get("company_name")
        description = raw_job.get("description")
        apply_url = raw_job.get("url")
        remote_scope = raw_job.get("candidate_required_location")
        remote = True
        posted_at = raw_job.get("publication_date")
        if raw_job.get("salary"):
            salary_json = {"text": raw_job.get("salary")}

    elif source == "remoteok":
        job_id = raw_job.get("id")
        title = raw_job.get("position")
        company = raw_job.get("company")
        description = raw_job.get("description")
        apply_url = raw_job.get("apply_url") or raw_job.get("url")
        remote_scope = raw_job.get("location")
        location = raw_job.get("location")
        remote = True
        posted_at = raw_job.get("date")
        salary_json = _salary(
            raw_job.get("salary_min"), raw_job.get("salary_max"), "USD", "year"
        )

    elif source == "arbeitnow":
        job_id = raw_job.get("slug")
        title = raw_job.get("title")
        company = raw_job.get("company_name")
        description = raw_job.get("description")
        apply_url = raw_job.get("url")
        location = raw_job.get("location")
        remote_scope = location
        remote = _to_bool(raw_job.get("remote"))
        posted_at = raw_job.get("created_at")
        if isinstance(posted_at, (int, float)):
            from datetime import datetime, timezone
            posted_at = datetime.fromtimestamp(posted_at, tz=timezone.utc).isoformat()

    elif source == "jobicy":
        job_id = raw_job.get("id")
        title = raw_job.get("jobTitle")
        company = raw_job.get("companyName")
        description = raw_job.get("jobDescription") or raw_job.get("jobExcerpt")
        apply_url = raw_job.get("url")
        remote_scope = raw_job.get("jobGeo")
        location = raw_job.get("jobGeo")
        remote = True
        posted_at = raw_job.get("pubDate")
        salary_json = _salary(
            raw_job.get("annualSalaryMin"),
            raw_job.get("annualSalaryMax"),
            raw_job.get("salaryCurrency"),
            "year",
        )

    elif source == "greenhouse":
        job_id = raw_job.get("id")
        title = raw_job.get("title")
        company = raw_job.get("company_name")
        description = raw_job.get("content")
        apply_url = raw_job.get("absolute_url")
        location = (raw_job.get("location") or {}).get("name") if isinstance(
            raw_job.get("location"), dict
        ) else raw_job.get("location")
        remote_scope = location
        # Company boards list office jobs too: only "Remote" in the
        # location makes a Greenhouse job remote.
        remote = "remote" in str(location or "").lower()
        posted_at = raw_job.get("updated_at")

    elif source == "lever":
        job_id = raw_job.get("id")
        title = raw_job.get("text")
        company = raw_job.get("company")
        description = raw_job.get("descriptionPlain") or raw_job.get("description")
        apply_url = raw_job.get("applyUrl") or raw_job.get("hostedUrl")

        categories = raw_job.get("categories") or {}
        location = categories.get("location")
        remote_scope = location
        workplace = str(raw_job.get("workplaceType") or "").lower()
        if workplace == "remote":
            remote = True
        elif workplace in {"onsite", "on-site", "hybrid"}:
            remote = False
        else:
            remote = "remote" in str(location or "").lower()

        posted_at = raw_job.get("createdAt")
        if isinstance(posted_at, (int, float)):
            from datetime import datetime, timezone
            posted_at = datetime.fromtimestamp(
                posted_at / 1000, tz=timezone.utc
            ).isoformat()

    else:
        return None

    if not job_id or not title or not company or not apply_url:
        return None

    title = clean_text(title, 255)
    company = clean_text(company, 255)
    description = _to_string(description)
    apply_url = str(apply_url).strip()

    if not title or not company or not apply_url.startswith("http"):
        return None

    remote_scope = _to_string(remote_scope)
    location = _to_string(location)

    if remote_scope:
        remote_scope = remote_scope[:255]

    if posted_at is not None:
        posted_at = str(posted_at)

    job = JobSchema(
        source=source,
        source_job_id=str(job_id),
        title=title,
        company=company,
        description=description,
        apply_url=apply_url,
        remote_scope=remote_scope,
        location=location,
        remote=remote,
        salary_json=salary_json,
        posted_at=posted_at,
        content_hash=_identity_hash(title, company),
    )

    return job.model_dump()
