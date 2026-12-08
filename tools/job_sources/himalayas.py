from tools.job_sources.base import JobSource


class HimalayasAdapter(JobSource):
    """Himalayas public jobs API (max 20 jobs per page)."""

    name = "himalayas"
    attribution = "Jobs from Himalayas (https://himalayas.app)"
    pages = 5
    page_size = 20

    def _fetch(self):
        jobs = []

        for page in range(self.pages):
            data = self.get_json(
                "https://himalayas.app/jobs/api",
                params={"limit": self.page_size, "offset": page * self.page_size},
            )

            page_jobs = data.get("jobs") or []
            jobs.extend(page_jobs)

            if len(page_jobs) < self.page_size:
                break

        return jobs
