"""
Matching agent (MATCH-1..3): embed_text -> vector_search -> score_job.

Two passes, following the PRD's cost note ("embeddings plus a cheap
first-pass filter; the larger model only for the top N"):
1. heuristic score for every candidate job;
2. LLM score + rationale for the top LLM_RATIONALE_TOP_N jobs.
Jobs the user already rejected or applied to are skipped (feedback).
Cannot call apply tools.
"""

import logging
from concurrent.futures import ThreadPoolExecutor, wait

from core.config import settings
from services.job_repository import get_jobs_by_ids
from services.match_repository import get_decided_job_ids, save_match
from tools.embedding import embed_text
from tools.scoring import (
    deterministic_rationale,
    heuristic_score,
    llm_assess_job,
)
from tools.vector_store import vector_search


logger = logging.getLogger(__name__)


def profile_text(profile: dict) -> str:
    parts = []

    if profile.get("titles"):
        parts.append("Titles: " + ", ".join(profile["titles"]))

    if profile.get("summary"):
        parts.append(profile["summary"])

    if profile.get("skills"):
        parts.append("Skills: " + ", ".join(profile["skills"]))

    for entry in (profile.get("experience") or [])[:5]:
        parts.append(str(entry))

    for entry in (profile.get("projects") or [])[:3]:
        parts.append(str(entry))

    return "\n".join(parts)[:4000]


def matching_agent(state: dict) -> dict:
    profile = state.get("profile") or {}
    job_refs = state.get("jobs") or []
    user_id = state.get("user_id")
    resume_id = state.get("resume_id")
    preferences = state.get("job_preferences") or {}

    if user_id is None or resume_id is None:
        raise ValueError("user_id and resume_id are required for matching.")

    if not job_refs:
        return {"matches": [], "stats": {"candidates": 0}}

    text = profile_text(profile)

    if not text.strip():
        raise ValueError(
            "The resume profile is empty. Correct it via PATCH /resumes/{id}."
        )

    decided = get_decided_job_ids(user_id)
    refs = [ref for ref in job_refs if ref["db_job_id"] not in decided]
    jobs_by_id = get_jobs_by_ids([ref["db_job_id"] for ref in refs])

    similarities = vector_search(
        embed_text(text),
        [f"{ref['source']}:{ref['source_job_id']}" for ref in refs],
    )

    candidates = []

    for ref in refs:
        job_row = jobs_by_id.get(ref["db_job_id"])

        if job_row is None:
            continue

        job = {
            "title": job_row.title,
            "company": job_row.company,
            "description": job_row.description,
            "remote_scope": job_row.remote_scope,
        }

        similarity = similarities.get(f"{ref['source']}:{ref['source_job_id']}")
        heuristic = heuristic_score(profile, job, similarity, preferences)

        candidates.append({"ref": ref, "job": job, "heuristic": heuristic})

    candidates.sort(key=lambda item: item["heuristic"]["score"], reverse=True)
    candidates = candidates[:max(settings.MATCH_TOP_N, settings.LLM_RATIONALE_TOP_N)]

    llm_top = candidates[:settings.LLM_RATIONALE_TOP_N]
    llm_failures = 0

    def assess(item):
        try:
            return llm_assess_job(profile, item["job"])
        except Exception as error:  # noqa: BLE001 - keep heuristic result
            logger.warning(
                "LLM scoring failed for job %s: %s",
                item["ref"]["db_job_id"], error,
            )
            return None

    assessments = []
    llm_timed_out = 0

    if llm_top:
        # One budget for the whole step, so a slow provider can't hold the
        # run for (jobs x timeout x retries).
        executor = ThreadPoolExecutor(max_workers=4)
        futures = [executor.submit(assess, item) for item in llm_top]
        done, _ = wait(futures, timeout=settings.MATCHING_LLM_BUDGET_SECONDS)

        for future in futures:
            if future in done:
                assessments.append(future.result())
            else:
                llm_timed_out += 1
                assessments.append(None)

        executor.shutdown(wait=False, cancel_futures=True)

        if llm_timed_out:
            logger.warning(
                "LLM scoring budget reached; %d jobs keep heuristic scores",
                llm_timed_out,
            )

    for item, assessment in zip(llm_top, assessments):
        item["llm"] = assessment
        if assessment is None:
            llm_failures += 1

    scored = []

    for item in candidates:
        heuristic = item["heuristic"]
        assessment = item.get("llm")

        if assessment is not None:
            score = round(0.4 * heuristic["score"] + 0.6 * assessment.score, 1)
            matched_skills = assessment.matched_skills or heuristic["matched_skills"]
            gaps = assessment.gaps
            rationale = assessment.reason.strip()
            scored_by = "llm"
        else:
            score = heuristic["score"]
            matched_skills = heuristic["matched_skills"]
            gaps = []
            rationale = deterministic_rationale(item["job"], heuristic)
            scored_by = "heuristic"

        if item["ref"].get("location_verification_required"):
            rationale += (
                " Location eligibility is not stated in the posting - "
                "please verify you can be hired from your country."
            )

        scored.append({
            **item,
            "score": score,
            "details": {
                "matched_skills": matched_skills,
                "gaps": gaps,
                "components": heuristic["components"],
                "heuristic_score": heuristic["score"],
                "llm_score": assessment.score if assessment else None,
                "scored_by": scored_by,
                "remote_eligibility": item["ref"].get("remote_eligibility"),
                "location_verification_required": item["ref"].get(
                    "location_verification_required", False
                ),
            },
            "rationale": rationale,
        })

    scored.sort(key=lambda item: item["score"], reverse=True)
    scored = scored[:settings.MATCH_TOP_N]

    matches = []
    seen_matches = set()

    for item in scored:
        match_id = save_match(
            user_id=user_id,
            job_id=item["ref"]["db_job_id"],
            resume_id=resume_id,
            score=item["score"],
            rationale=item["rationale"],
            details=item["details"],
        )

        if match_id in seen_matches:
            continue  # same posting from two boards

        seen_matches.add(match_id)
        matches.append({
            "match_id": match_id,
            "job_id": item["ref"]["db_job_id"],
            "title": item["job"]["title"],
            "company": item["job"]["company"],
            "score": float(item["score"]),
        })

    stats = {
        "candidates": len(job_refs),
        "skipped_already_decided": len(job_refs) - len(refs),
        "llm_scored": len(llm_top) - llm_failures,
        "llm_failures": llm_failures,
        "llm_timed_out": llm_timed_out,
        "saved_matches": len(matches),
    }

    return {"matches": matches, "stats": stats}
