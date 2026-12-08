"""Local sentence embeddings (ChromaDB's default all-MiniLM-L6-v2 ONNX model)."""

import threading


_embedding_function = None
_lock = threading.Lock()


def _get_embedding_function():
    global _embedding_function

    if _embedding_function is None:
        with _lock:
            if _embedding_function is None:
                from chromadb.utils.embedding_functions import (
                    DefaultEmbeddingFunction,
                )
                _embedding_function = DefaultEmbeddingFunction()

    return _embedding_function


def embed_texts(texts: list[str]) -> list[list[float]]:
    """Embed many texts in one call."""

    if not texts:
        return []

    if any(not isinstance(text, str) or not text.strip() for text in texts):
        raise ValueError("Every text must be a non-empty string.")

    vectors = _get_embedding_function()(texts)

    return [list(map(float, vector)) for vector in vectors]


def embed_text(text: str) -> list[float]:
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Text must be a non-empty string.")

    return embed_texts([text])[0]
