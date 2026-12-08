"""Fetch every job source and show how many jobs survive each filter.

    uv run python -m scripts.check_job_sources "Python Developer" "Backend Developer"
"""

import json
import sys

from agents.discovery_agent import filter_jobs, search_jobs
from services.job_deduplicator import deduplicate_jobs


if __name__ == "__main__":
    titles = sys.argv[1:] or ["Python Developer", "Backend Developer"]
    jobs, stats = search_jobs()
    unique = deduplicate_jobs(jobs)
    eligible, rejected, country = filter_jobs(unique, {"titles": titles}, {})

    print(json.dumps(stats, indent=2))
    print(f"normalized={len(jobs)} unique={len(unique)} eligible={len(eligible)}")
    print(f"filtered out: {rejected}  (candidate country: {country})")

    for job in eligible[:15]:
        print(f"- [{job['source']}] {job['title']} @ {job['company']} "
              f"({job['remote_eligibility']}: {job.get('remote_scope')})")
