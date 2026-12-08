from tools.job_sources.base import JobSource


class RemotiveAdapter(JobSource):
    """Remotive public API. Listings are delayed ~24h; do not redistribute."""

    name = "remotive"
    attribution = "Jobs from Remotive (https://remotive.com)"

    def _fetch(self):
        data = self.get_json(
            "https://remotive.com/api/remote-jobs",
            timeout=30,
        )

        return data.get("jobs") or []
