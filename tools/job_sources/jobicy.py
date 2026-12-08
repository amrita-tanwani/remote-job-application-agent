from tools.job_sources.base import JobSource


class JobicyAdapter(JobSource):
    """Jobicy API. Reported rate limit is about one request per hour."""

    name = "jobicy"
    attribution = "Jobs from Jobicy (https://jobicy.com)"
    min_interval_seconds = 3600

    def _fetch(self):
        data = self.get_json(
            "https://jobicy.com/api/v2/remote-jobs",
            params={"count": 100},
        )

        return data.get("jobs") or []
