# Production image for the FastAPI backend (Railway, or any Docker host).
# All data lives under /data: mount a persistent volume there.
FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /usr/local/bin/uv

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PATH="/app/.venv/bin:$PATH" \
    HOME=/home/app \
    DATABASE_URL=sqlite:////data/job_agent.db \
    CHECKPOINT_DB_PATH=/data/checkpoints.db \
    CHROMA_PATH=/data/chroma \
    UPLOAD_DIR=/data/uploads/resumes

RUN groupadd --system app && useradd --system --gid app --create-home --home-dir /home/app app

WORKDIR /app

# Dependencies first (cached until pyproject.toml / uv.lock change).
COPY pyproject.toml uv.lock ./
# No uv cache: it would land in /home/app/.cache owned by root, and the
# "app" user couldn't write the embedding model there.
RUN uv sync --frozen --no-dev --no-install-project --no-cache

COPY . .
RUN sed -i 's/\r$//' docker-entrypoint.sh && chmod +x docker-entrypoint.sh \
    && chown -R app:app /home/app

# Download the embedding model now, so the first job search doesn't.
USER app
RUN python -c "from chromadb.utils.embedding_functions import DefaultEmbeddingFunction as E; E()(['warm up'])"
USER root

EXPOSE 8000
ENTRYPOINT ["./docker-entrypoint.sh"]
# One worker: SQLite, in-memory rate limits and background runs need a single process.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
