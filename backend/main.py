"""App factory: routers, middleware and exception handlers."""

import asyncio
import logging
from contextlib import asynccontextmanager, suppress
from http import HTTPStatus
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.exceptions import HTTPException as StarletteHTTPException

from core.config import settings
from core.middleware import (
    BodySizeLimitMiddleware,
    ProxySecretMiddleware,
    RateLimitMiddleware,
    RequestContextMiddleware,
    configure_logging,
)
from database.connection import engine
from routers.agent import router as agent_router
from routers.applications import router as applications_router
from routers.approvals import router as approvals_router
from routers.audit import router as audit_router
from routers.auth import router as auth_router
from routers.auth import users_router
from routers.extension import client_router as extension_client_router
from routers.mail import router as mail_router
from routers.extension import router as extension_router
from routers.matches import router as matches_router
from routers.preferences import router as preferences_router
from routers.resume import router as resume_router


configure_logging()
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    from services.maintenance import maintenance_loop, recover_after_restart

    if settings.CHECK_MIGRATIONS:
        from database.migrations_check import pending_migration_message

        problem = await asyncio.to_thread(pending_migration_message)
        if problem:
            logger.error(problem)
            raise RuntimeError(problem)

    Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
    await asyncio.to_thread(recover_after_restart)
    sweeper = asyncio.create_task(maintenance_loop())

    logger.info(
        "API started (model=%s, base_url=%s)",
        settings.MODEL_NAME,
        settings.API_BASE_URL,
    )

    yield

    sweeper.cancel()
    with suppress(asyncio.CancelledError):
        await sweeper

    logger.info("API stopped")


app = FastAPI(
    title="AI Remote Job Application Agent",
    description=(
        "Upload a resume, let AI agents find and rank remote jobs, approve "
        "each application, and keep a full audit trail. Nothing is submitted "
        "without your explicit approval."
    ),
    version="1.1.0",
    lifespan=lifespan
)


# Middleware: the last one added runs first (outermost).
app.add_middleware(RateLimitMiddleware)
# Before rate limiting: requests without the frontend's secret stop here.
app.add_middleware(ProxySecretMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,  # bearer tokens in headers, no cookies
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Request-ID"],
    expose_headers=["X-Request-ID"],
)
app.add_middleware(RequestContextMiddleware)
app.add_middleware(BodySizeLimitMiddleware)


for router in (
    auth_router,
    users_router,
    resume_router,
    preferences_router,
    agent_router,
    matches_router,
    approvals_router,
    applications_router,
    audit_router,
    extension_router,
    extension_client_router,
    mail_router,
):
    app.include_router(router)


# --------------------------------------------------
# Consistent error bodies: code, message, request_id
# --------------------------------------------------

def _request_id(request: Request):
    return getattr(request.state, "request_id", None)


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    try:
        code = HTTPStatus(exc.status_code).phrase.lower().replace(" ", "_")
    except ValueError:
        code = "error"

    return JSONResponse(
        status_code=exc.status_code,
        headers=getattr(exc, "headers", None),
        content={
            "code": code,
            "message": exc.detail if isinstance(exc.detail, str) else code,
            "detail": exc.detail,
            "request_id": _request_id(request),
        },
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = [
        {key: value for key, value in error.items() if key in ("loc", "msg", "type")}
        for error in exc.errors()
    ]

    return JSONResponse(
        status_code=422,
        content={
            "code": "validation_error",
            "message": "Request validation failed.",
            "detail": errors,
            "request_id": _request_id(request),
        },
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled application error", extra={
        "request_id": _request_id(request),
    })

    return JSONResponse(
        status_code=500,
        content={
            "code": "internal_error",
            "message": "Internal server error",
            "request_id": _request_id(request),
        },
    )


# --------------------------------------------------
# System
# --------------------------------------------------

@app.get("/api/v1/health", tags=["System"])
async def health_check():
    return {"status": "healthy", "service": "AI Remote Job Application Agent"}


@app.get("/api/v1/ready", tags=["System"])
def readiness_check():
    checks = {}

    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        checks["database"] = "connected"
    except Exception:  # noqa: BLE001
        logger.exception("Database readiness check failed")
        checks["database"] = "unavailable"

    try:
        from agents.graph import job_application_graph  # noqa: F401
        checks["checkpointer"] = "ready"
    except Exception:  # noqa: BLE001
        logger.exception("Checkpointer readiness check failed")
        checks["checkpointer"] = "unavailable"

    checks["llm_configured"] = bool(settings.API_KEY and settings.MODEL_NAME)

    ready = all(value in ("connected", "ready", True) for value in checks.values())

    return JSONResponse(
        status_code=200 if ready else 503,
        content={"status": "ready" if ready else "not_ready", **checks},
    )
