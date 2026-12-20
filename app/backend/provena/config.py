"""Settings read from the local .env file at the repository root (never committed)."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]
KNOWLEDGE_DIR = REPO_ROOT / "knowledge"
STANDARDS_DIR = KNOWLEDGE_DIR / "standards"      # knowledge management standards: dictionary, metadata standard, workflow, accounts
ASSETS_DIR = KNOWLEDGE_DIR / "assets"            # knowledge assets: glossary, ontology, graph, timeline, aliases
EVALUATION_DIR = KNOWLEDGE_DIR / "evaluation"    # evaluation set, report, common questions


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=REPO_ROOT / ".env", extra="ignore")

    postgres_host: str = "127.0.0.1"
    postgres_port: int = 25432
    postgres_user: str = "provena"
    postgres_password: str = ""
    postgres_db: str = "provena"

    neo4j_uri: str = "bolt://127.0.0.1:27687"
    neo4j_user: str = "neo4j"
    neo4j_password: str = ""

    provena_jwt_secret: str = ""
    provena_demo_lang: str = "en"              # language of the simulated questions seeded on first setup (en or zh)

    llm_base_url: str = ""
    llm_api_key: str = ""
    answer_model: str = "qwen4-max"            # answers
    helper_model: str = "deepseek-v4.1-flash-1017"  # query expansion and evaluation judge (kept separate)
    embed_model: str = "BAAI/bge-m3"           # local embedding model (changing it needs a full re-index)
    rerank_model: str = "BAAI/bge-reranker-v2-m3"  # local reranking model
    monthly_token_budget: int = 0              # optional monthly token limit per model (0 = none shown)
    token_hours: int = 12

    def dsn(self, db: str | None = None) -> str:
        return (
            f"host={self.postgres_host} port={self.postgres_port} user={self.postgres_user} "
            f"password={self.postgres_password} dbname={db or self.postgres_db}"
        )


@lru_cache
def settings() -> Settings:
    return Settings()
