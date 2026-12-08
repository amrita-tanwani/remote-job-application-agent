def deduplicate_jobs(jobs):
    """Drop repeated jobs: same (source, id), or same title+company elsewhere.

    The first occurrence wins, so list higher-quality sources first.
    """

    unique_jobs = []
    seen_hashes = set()
    seen_ids = set()

    for job in jobs:
        source_key = (job.get("source"), job.get("source_job_id"))
        content_hash = job.get("content_hash")

        if source_key in seen_ids:
            continue

        if content_hash and content_hash in seen_hashes:
            continue

        seen_ids.add(source_key)

        if content_hash:
            seen_hashes.add(content_hash)

        unique_jobs.append(job)

    return unique_jobs
