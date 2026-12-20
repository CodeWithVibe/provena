"""Local embedding and reranking models (cached Hugging Face weights, loaded once, offline)."""
import os
from functools import lru_cache

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

from .config import settings

EMBED_MODEL = settings().embed_model      # configurable in .env; logs and records carry whatever name is set
RERANK_MODEL = settings().rerank_model


def _threads():
    import torch
    torch.set_num_threads(max(1, os.cpu_count() or 1))


@lru_cache
def embedder():
    _threads()
    from sentence_transformers import SentenceTransformer
    return SentenceTransformer(EMBED_MODEL, device="cpu")


@lru_cache
def reranker():
    _threads()
    from sentence_transformers import CrossEncoder
    return CrossEncoder(RERANK_MODEL, device="cpu", max_length=512)


def embed(texts: list[str], batch_size: int = 16) -> list[list[float]]:
    vecs = embedder().encode(texts, batch_size=batch_size, normalize_embeddings=True, show_progress_bar=False)
    return [v.tolist() for v in vecs]


def rerank(query: str, texts: list[str]) -> list[float]:
    if not texts:
        return []
    return [float(s) for s in reranker().predict([(query, t) for t in texts], batch_size=16)]


def index_chunks(conn, only_missing: bool = True) -> int:
    """Embed chunks without a vector and mark their versions as indexed in staging."""
    rows = conn.execute("SELECT chunk_id, text FROM chunk" + (" WHERE embedding IS NULL" if only_missing else "")
                        + " ORDER BY chunk_id").fetchall()
    for i in range(0, len(rows), 64):
        batch = rows[i:i + 64]
        vecs = embed([r["text"] for r in batch])
        with conn.cursor() as cur:
            cur.executemany("UPDATE chunk SET embedding=%s::vector WHERE chunk_id=%s",
                            [(str(v), r["chunk_id"]) for v, r in zip(vecs, batch)])
        conn.commit()
    conn.execute("UPDATE asset_version SET embedding_model=%s, index_status='PRODUCTION'"
                 " WHERE version_id IN (SELECT DISTINCT version_id FROM chunk WHERE embedding IS NOT NULL)",
                 (EMBED_MODEL,))
    return len(rows)


def cached() -> bool:
    """Whether both local model weights are in the Hugging Face cache (no download needed)."""
    from huggingface_hub import try_to_load_from_cache
    return all(isinstance(try_to_load_from_cache(m, "config.json"), str) for m in (EMBED_MODEL, RERANK_MODEL))
