from tools.job_sources.base import JobSource


class RemoteOKAdapter(JobSource):
    """RemoteOK public API. First element is a legal notice, not a job."""

    name = "remoteok"
    attribution = "Jobs from Remote OK (https://remoteok.com) - link back to the listing"

    def _fetch(self):
        data = self.get_json("https://remoteok.com/api", timeout=30)

        if not isinstance(data, list):
            return []

        return [
            item for item in data
            if isinstance(item, dict) and item.get("id")
        ]
