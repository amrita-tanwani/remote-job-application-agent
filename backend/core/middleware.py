"""
Middleware (outermost first): request ID -> logging -> CORS -> rate limit.
Error handling lives in exception handlers; auth is a dependency.
"""

import hmac
import json
import logging
import threading
import time
import uuid
from collections import defaultdict, deque

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.base import BaseHTTPMiddleware

from core.config import settings


logger = logging.getLogger("api")


class JsonFormatter(logging.Formatter):
    """Structured JSON logs. Never log bodies (resume text, tokens, passwords)."""

    def format(self, record):
        data = {
            "time": self.formatTime(record, "%Y-%m-%dT%H:%M:%S"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }

        for key in ("request_id", "method", "path", "status", "latency_ms", "client"):
            value = getattr(record, key, None)
            if value is not None:
                data[key] = value

        if record.exc_info:
            data["exception"] = self.formatException(record.exc_info)

        return json.dumps(data, default=str)


def configure_logging():
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())

    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(logging.INFO)

    # Library noise
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("chromadb").setLevel(logging.WARNING)


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Accept or generate X-Request-ID and log one line per request."""

    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        request_id = request_id[:100]
        request.state.request_id = request_id

        started = time.perf_counter()

        try:
            response = await call_next(request)
        except Exception:
            logger.exception(
                "Unhandled error",
                extra={"request_id": request_id, "path": request.url.path},
            )
            response = JSONResponse(
                status_code=500,
                content={
                    "code": "internal_error",
                    "message": "Internal server error",
                    "request_id": request_id,
                },
            )

        response.headers["X-Request-ID"] = request_id

        logger.info(
            "request",
            extra={
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "latency_ms": round((time.perf_counter() - started) * 1000, 1),
                "client": request.client.host if request.client else None,
            },
        )

        return response


class ProxySecretMiddleware:
    """With PROXY_SECRET set, only the Next.js server (which sends it in
    X-Relay-Proxy) may call the API. Health checks stay open."""

    OPEN_PATHS = {"/api/v1/health", "/api/v1/ready"}

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        secret = settings.PROXY_SECRET
        if scope["type"] != "http" or not secret or scope.get("path") in self.OPEN_PATHS:
            return await self.app(scope, receive, send)

        sent = ""
        for name, value in scope.get("headers") or []:
            if name == b"x-relay-proxy":
                sent = value.decode("latin-1")
                break
        if hmac.compare_digest(sent.encode(), secret.encode()):
            return await self.app(scope, receive, send)

        response = JSONResponse(
            status_code=403,
            content={"code": "forbidden", "message": "This API is only reachable through the Relay app."},
        )
        await response(scope, receive, send)


def client_ip(request: Request) -> str:
    """The caller's IP; trusts X-Forwarded-For only when configured to
    (or when every request is known to come from the Next.js server)."""

    if settings.TRUST_PROXY_HEADERS or settings.PROXY_SECRET:
        forwarded = request.headers.get("X-Forwarded-For", "")
        first = forwarded.split(",")[0].strip()

        if first:
            return first[:64]

    return request.client.host if request.client else "unknown"


_rate_limiters: list = []


def prune_rate_limits():
    """Drop rate-limit keys with no hits left in their window."""
    for limiter in _rate_limiters:
        limiter.prune()


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Simple in-memory sliding-window limit per client IP (single process).

    Stricter on auth (AUTH-4) and on endpoints that start agent runs.
    """

    RULES = [
        # (method, path prefix, max requests, window seconds)
        ("POST", "/api/v1/auth/login", 10, 60),
        ("POST", "/api/v1/auth/register", 5, 60),
        ("POST", "/api/v1/agent/runs", 5, 60),
        ("POST", "/api/v1/matches/", 20, 60),
        ("POST", "/api/v1/resumes", 10, 60),
        ("POST", "/api/v1/extension/client/pair", 10, 60),
        ("POST", "/api/v1/extension/pairing-codes", 10, 60),
        ("POST", "/api/v1/extension/client/sessions/", 30, 60),
        ("POST", "/api/v1/mail/settings/test", 5, 60),
        ("POST", "/api/v1/mail/google/", 10, 60),
    ]
    DEFAULT = (240, 60)

    def __init__(self, app):
        super().__init__(app)
        self.hits: dict[tuple, deque] = defaultdict(deque)
        self.lock = threading.Lock()
        _rate_limiters.append(self)

    def prune(self):
        longest = max([rule[3] for rule in self.RULES] + [self.DEFAULT[1]])
        now = time.monotonic()

        with self.lock:
            for key in [k for k, v in self.hits.items() if not v or now - v[-1] > longest]:
                del self.hits[key]

    def _rule(self, request: Request):
        for method, prefix, limit, window in self.RULES:
            if request.method == method and request.url.path.startswith(prefix):
                return prefix, limit, window

        return "default", *self.DEFAULT

    async def dispatch(self, request: Request, call_next):
        if request.method == "OPTIONS" or not settings.RATE_LIMIT_ENABLED:
            return await call_next(request)

        bucket, limit, window = self._rule(request)
        client = client_ip(request)
        key = (client, bucket)
        now = time.monotonic()

        with self.lock:
            hits = self.hits[key]

            while hits and now - hits[0] > window:
                hits.popleft()

            if len(hits) >= limit:
                retry_after = int(window - (now - hits[0])) + 1
                return JSONResponse(
                    status_code=429,
                    headers={"Retry-After": str(retry_after)},
                    content={
                        "code": "rate_limited",
                        "message": "Too many requests. Please slow down.",
                        "request_id": getattr(request.state, "request_id", None),
                    },
                )

            hits.append(now)

        return await call_next(request)


class BodySizeLimitMiddleware:
    """Reject request bodies over the limit while they stream in, before
    the multipart parser spools them (pure ASGI, so nothing is buffered).

    Resume uploads may be up to MAX_UPLOAD_BYTES (4 MB file + form
    overhead); every other request up to MAX_BODY_BYTES.
    """

    MAX_UPLOAD_BYTES = 6 * 1024 * 1024
    MAX_BODY_BYTES = 1 * 1024 * 1024

    def __init__(self, app):
        self.app = app

    def _limit(self, scope) -> int:
        if scope.get("method") == "POST" and scope.get("path", "").rstrip("/") == "/api/v1/resumes":
            return self.MAX_UPLOAD_BYTES
        return self.MAX_BODY_BYTES

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        limit = self._limit(scope)
        headers = dict(scope.get("headers") or [])
        declared = headers.get(b"content-length")

        if declared is not None:
            try:
                too_big = int(declared) > limit
            except ValueError:
                too_big = True

            if too_big:
                return await self._reject(scope, receive, send, limit)

        received = 0

        async def limited_receive():
            nonlocal received
            message = await receive()

            if message["type"] == "http.request":
                received += len(message.get("body", b""))

                if received > limit:
                    raise _BodyTooLarge()

            return message

        started = False

        async def tracked_send(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _BodyTooLarge:
            if not started:
                await self._reject(scope, receive, send, limit)

    async def _reject(self, scope, receive, send, limit):
        response = JSONResponse(
            status_code=413,
            content={
                "code": "payload_too_large",
                "message": f"Request body is larger than {limit // (1024 * 1024)} MB.",
            },
        )
        await response(scope, receive, send)


class _BodyTooLarge(StarletteHTTPException):
    """An HTTPException, so FastAPI's handlers turn it into a clean 413
    wherever the body is read."""

    def __init__(self):
        super().__init__(status_code=413, detail="Request body is too large.")
