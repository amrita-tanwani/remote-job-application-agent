from tools.job_sources.base import JobSource


class GreenhouseAdapter(JobSource):
    """Public Greenhouse Job Board API, one company board token at a time."""

    attribution = "Jobs from the company's Greenhouse job board"

    def __init__(self, board_token: str):
        self.board_token = board_token.strip()
        self.name = "greenhouse"

    @property
    def cache_key(self) -> str:
        return f"greenhouse:{self.board_token}"

    def _fetch(self):
        data = self.get_json(
            f"https://boards-api.greenhouse.io/v1/boards/{self.board_token}/jobs",
            params={"content": "true"},
        )

        jobs = data.get("jobs") or []

        for job in jobs:
            job.setdefault("company_name", self.board_token)

        return jobs
