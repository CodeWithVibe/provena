"""Tests run against a separate database (provena_test) so development data is untouched."""
import sys
from pathlib import Path

import psycopg
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from provena import db  # noqa: E402
from provena.config import settings  # noqa: E402

TEST_DB = "provena_test"


@pytest.fixture(scope="session", autouse=True)
def test_database():
    with psycopg.connect(settings().dsn(), autocommit=True) as conn:
        exists = conn.execute("SELECT 1 FROM pg_database WHERE datname=%s", (TEST_DB,)).fetchone()
        if not exists:
            conn.execute(f"CREATE DATABASE {TEST_DB}")
    db.use_database(TEST_DB)
    with db.connect() as conn:
        db.init_schema(conn)
    yield
    db.use_database(None)


@pytest.fixture()
def client():
    from fastapi.testclient import TestClient

    from provena.main import app

    return TestClient(app)


def login(client, account_id: str) -> dict:
    r = client.post("/api/auth/login", json={"account_id": account_id})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


RM, CDD, VS, KM, TT = "cb-rm-demo", "ops-cdd-demo", "fcc-vs-demo", "rc-km-demo", "kde-tt-demo"
