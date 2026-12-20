"""Command line: python -m provena.cli init-env | init-db | ingest | index"""
import secrets
import sys

from .config import REPO_ROOT


def init_env() -> None:
    """Create .env from .env.example with random local passwords. Never overwrites an existing .env."""
    env, example = REPO_ROOT / ".env", REPO_ROOT / ".env.example"
    if env.exists():
        print(".env already exists; left unchanged.")
        return
    text = example.read_text(encoding="utf-8")
    for key in ("POSTGRES_PASSWORD", "NEO4J_PASSWORD", "PROVENA_JWT_SECRET"):
        text = text.replace(f"{key}=", f"{key}={secrets.token_urlsafe(24)}", 1)
    env.write_text(text, encoding="utf-8")
    print("Created .env with random local passwords.")


def init_db() -> None:
    from . import db

    with db.connect() as conn:
        db.init_schema(conn)
    db.init_graph()
    print("Database schema and reference data created; graph constraints created.")
    ingest()


def ingest() -> None:
    """Parse all approved sources into assets, versions, clauses and chunks for the demo date."""
    from . import db
    from . import ingest as ing

    from . import graph

    with db.connect() as conn:
        counts = ing.ingest_all(conn)
        from . import demo
        counts["demo_requests"] = demo.seed_requests(conn, lang=_demo_lang())
        conn.commit()
        counts |= graph.build(conn)
    print(f"Sources ingested and graph built: {counts}")


def index() -> None:
    """Embed every chunk that has no vector yet (local model, offline)."""
    from . import db, models

    with db.connect() as conn:
        n = models.index_chunks(conn)
    print(f"Chunks embedded: {n}")


def _demo_lang() -> str:
    """Language of the simulated questions seeded on first setup (PROVENA_DEMO_LANG: en or zh, default en)."""
    from .config import settings
    return "zh" if settings().provena_demo_lang.strip().lower() == "zh" else "en"


def reset_demo(lang: str = "") -> None:
    """Return the demo to its clean starting state (requests, history, logs, settings and sources).
    `reset-demo en` seeds the simulated usage in English, for recordings in the English interface."""
    from . import db, demo

    with db.connect() as conn:
        counts = demo.reset(conn, lang=lang if lang in ("en", "zh") else _demo_lang())
    print(f"Demo data reset: {counts}")


def demo_answers() -> None:
    """Record answers to the common questions for the offline demo mode (uses the configured model service)."""
    from . import answer, db

    with db.connect() as conn:
        print(f"Recorded demo answers: {answer.record_demo_answers(conn)}")


if __name__ == "__main__":
    commands = {"init-env": init_env, "init-db": init_db, "ingest": ingest, "index": index, "reset-demo": reset_demo, "demo-answers": demo_answers}
    if len(sys.argv) not in (2, 3) or sys.argv[1] not in commands or (len(sys.argv) == 3 and sys.argv[1] != "reset-demo"):
        sys.exit(f"usage: python -m provena.cli {{{'|'.join(commands)}}}  (reset-demo accepts an optional language: zh|en)")
    commands[sys.argv[1]](*sys.argv[2:])
