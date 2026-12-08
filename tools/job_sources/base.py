"""
JobSource adapter interface (DISC-1).

Every source is a plug-in with:
- a descriptive User-Agent (PRD: respect each source's terms),
- retries with exponential backoff on network errors / 429 / 5xx,
- an in-process response cache (default 60 minutes),
- a minimum interval between real requests (per-source rate limit),
- attribution text kept alongside the jobs.
"""

import logging
import threading
import time
from abc import ABC, abstractmethod

import requests

from core.config import settings


logger = logging.getLogger(__name__)


class JobSource(ABC):

    name: str = "base"
    attribution: str = ""
    # Minimum seconds between real HTTP fetches of this source.
    min_interval_seconds: float = 0

    _cache: dict[str, tuple[float, list]] = {}
    _last_fetch: dict[str, float] = {}
    _lock = threading.Lock()

    @property
    def cache_key(self) -> str:
        return self.name

    @abstractmethod
    def _fetch(self) -> list[dict]:
        """Fetch raw jobs from the source (no caching)."""

    def fetch_jobs(self) -> list[dict]:
        ttl = settings.JOB_SOURCE_CACHE_MINUTES * 60
        now = time.time()

        with self._lock:
            cached = self._cache.get(self.cache_key)

            if cached and now - cached[0] < ttl:
                return cached[1]

            last = self._last_fetch.get(self.cache_key, 0)

            if cached and now - last < self.min_interval_seconds:
                # Respect the source's rate limit: serve stale data.
                return cached[1]

        jobs = self._fetch()

        with self._lock:
            self._cache[self.cache_key] = (time.time(), jobs)
            self._last_fetch[self.cache_key] = time.time()

        return jobs

    # ------------------------------------------------------------------
    # HTTP helper
    # ------------------------------------------------------------------
    def get_json(
        self,
        url: str,
        params: dict | None = None,
        timeout: float = 20,
        retries: int = 3,
    ):
        headers = {
            "User-Agent": settings.JOB_SOURCE_USER_AGENT,
            "Accept": "application/json",
        }

        last_error = None

        for attempt in range(retries):
            try:
                response = requests.get(
                    url,
                    params=params,
                    headers=headers,
                    timeout=timeout,
                )

                if response.status_code == 429 or response.status_code >= 500:
                    raise requests.HTTPError(
                        f"{response.status_code} from {self.name}",
                        response=response,
                    )

                response.raise_for_status()
                return response.json()

            except (requests.RequestException, ValueError) as error:
                last_error = error

                status = getattr(
                    getattr(error, "response", None), "status_code", None
                )

                # 4xx other than 429 will not get better by retrying.
                if status is not None and 400 <= status < 500 and status != 429:
                    break

                if attempt < retries - 1:
                    time.sleep(2 ** attempt)

        raise RuntimeError(f"{self.name} request failed: {last_error}")
