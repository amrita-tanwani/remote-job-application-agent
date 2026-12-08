from tools.job_sources.base import JobSource


class LeverAdapter(JobSource):
    """Public Lever Postings API, one company site at a time."""

    attribution = "Jobs from the company's Lever job site"

    def __init__(self, site_name: str):
        self.site_name = site_name.strip()
        self.name = "lever"

    @property
    def cache_key(self) -> str:
        return f"lever:{self.site_name}"

    def _fetch(self):
        data = self.get_json(
            f"https://api.lever.co/v0/postings/{self.site_name}",
            params={"mode": "json"},
        )

        if not isinstance(data, list):
            return []

        for job in data:
            job.setdefault("company", self.site_name)

        return data
