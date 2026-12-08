from tools.job_sources.base import JobSource


class ArbeitnowAdapter(JobSource):
    """Arbeitnow job board API (Europe / Germany focus)."""

    name = "arbeitnow"
    attribution = "Jobs from Arbeitnow (https://www.arbeitnow.com)"
    pages = 3

    def _fetch(self):
        jobs = []

        for page in range(1, self.pages + 1):
            data = self.get_json(
                "https://www.arbeitnow.com/api/job-board-api",
                params={"page": page},
            )

            page_jobs = data.get("data") or []
            jobs.extend(page_jobs)

            if not (data.get("links") or {}).get("next"):
                break

        return jobs
