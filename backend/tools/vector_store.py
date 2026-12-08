"""ChromaDB persistent store for job embeddings."""

import math
import threading

from core.config import settings
from services.job_normalizer import clean_text
from tools.embedding import embed_texts


_collection = None
_lock = threading.Lock()


def get_collection():
    global _collection

    if _collection is None:
        with _lock:
            if _collection is None:
                import chromadb

                client = chromadb.PersistentClient(path=settings.CHROMA_PATH)
                _collection = client.get_or_create_collection(
                    name="jobs",
                    metadata={"hnsw:space": "cosine"},
                )

    return _collection


def vector_id(job: dict) -> str:
    return f"{job['source']}:{job['source_job_id']}"


def job_embedding_text(job: dict) -> str:
    """Title + cleaned description, truncated for the embedding model."""

    title = job.get("title") or ""
    description = clean_text(job.get("description"), 2000)

    return f"{title}. {description}".strip()


def store_jobs(jobs: list[dict]) -> int:
    """Embed and upsert many jobs in one batch. Returns how many were stored."""

    items = []

    for job in jobs:
        text = job_embedding_text(job)

        if len(text) > 20:
            items.append((vector_id(job), text, {
                "title": job.get("title") or "",
                "company": job.get("company") or "",
                "source": job.get("source") or "",
            }))

    if not items:
        return 0

    collection = get_collection()

    for start in range(0, len(items), 64):
        batch = items[start:start + 64]

        collection.upsert(
            ids=[item[0] for item in batch],
            documents=[item[1] for item in batch],
            embeddings=embed_texts([item[1] for item in batch]),
            metadatas=[item[2] for item in batch],
        )

    return len(items)


def process_and_store_job(job, metadata=None):
    """Backwards-compatible single-job helper."""

    return store_jobs([job])


def cosine_similarity(vector_a, vector_b):
    dot_product = sum(a * b for a, b in zip(vector_a, vector_b))

    magnitude_a = math.sqrt(sum(a * a for a in vector_a))
    magnitude_b = math.sqrt(sum(b * b for b in vector_b))

    if magnitude_a == 0 or magnitude_b == 0:
        return 0.0

    return dot_product / (magnitude_a * magnitude_b)


def vector_search(query_vector, job_ids: list[str]) -> dict[str, float]:
    """Cosine similarity of the query against the given job vectors only.

    Restricting to the current run's candidates keeps older ChromaDB records
    out of the ranking. Returns {vector_id: similarity}.
    """

    candidate_ids = list(dict.fromkeys(job_ids))

    if not candidate_ids:
        return {}

    results = get_collection().get(
        ids=candidate_ids,
        include=["embeddings"],
    )

    embeddings = results.get("embeddings")

    if embeddings is None or len(embeddings) == 0:
        return {}

    # Plain Python floats: numpy scalars cannot be checkpointed by LangGraph.
    return {
        job_id: float(cosine_similarity(
            [float(x) for x in query_vector],
            [float(x) for x in vector],
        ))
        for job_id, vector in zip(results["ids"], embeddings)
    }
