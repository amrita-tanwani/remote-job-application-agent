"""
Per-account login throttle (AUTH-4).

The IP rate limit stops one client from guessing fast; this stops many
clients (or a spoofed IP) from guessing one account's password. After
LOGIN_MAX_FAILURES failed attempts in LOGIN_FAILURE_WINDOW_MINUTES the
account refuses logins for the rest of that window. A successful login
clears the count.

In memory, single process (same as RateLimitMiddleware).
"""

import threading
import time
from collections import defaultdict, deque

from core.config import settings


_failures: dict[str, deque] = defaultdict(deque)
_lock = threading.Lock()


def _key(email: str) -> str:
    return email.strip().lower()


def _prune(hits: deque, now: float, window: float):
    while hits and now - hits[0] > window:
        hits.popleft()


def retry_after_seconds(email: str) -> int:
    """Seconds until this account may try again, or 0 if it may now."""

    window = settings.LOGIN_FAILURE_WINDOW_MINUTES * 60
    now = time.monotonic()

    with _lock:
        hits = _failures.get(_key(email))
        if not hits:
            return 0

        _prune(hits, now, window)

        if len(hits) < settings.LOGIN_MAX_FAILURES:
            return 0

        return int(window - (now - hits[0])) + 1


def record_failure(email: str):
    window = settings.LOGIN_FAILURE_WINDOW_MINUTES * 60
    now = time.monotonic()

    with _lock:
        hits = _failures[_key(email)]
        _prune(hits, now, window)
        hits.append(now)

        # Bound memory if someone sprays many addresses.
        if len(_failures) > 50_000:
            for stale in [k for k, v in _failures.items() if not v][:10_000]:
                _failures.pop(stale, None)


def record_success(email: str):
    with _lock:
        _failures.pop(_key(email), None)


def reset():
    """Tests only."""
    with _lock:
        _failures.clear()
