"""Database access: PostgreSQL (metadata, chunks, work items) and Neo4j (ontology and graph)."""
import re
from contextlib import contextmanager
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

from . import knowledge
from .config import settings

SCHEMA_FILE = Path(__file__).with_name("schema.sql")

# Overridden by tests to point at the test database
_db_name: str | None = None


def use_database(name: str | None) -> None:
    global _db_name
    _db_name = name


@contextmanager
def connect():
    with psycopg.connect(settings().dsn(_db_name), row_factory=dict_row) as conn:
        yield conn


def render_schema() -> str:
    """Expand {{enum:x}} and {{array:x}} placeholders from the data dictionary."""

    def sql_list(enum: str) -> str:
        return ", ".join(f"'{v}'" for v in knowledge.enum_values(enum))

    sql = SCHEMA_FILE.read_text(encoding="utf-8")
    sql = re.sub(r"\{\{enum:(\w+)\}\}", lambda m: f"({sql_list(m.group(1))})", sql)
    sql = re.sub(r"\{\{array:(\w+)\}\}", lambda m: f"ARRAY[{sql_list(m.group(1))}]::text[]", sql)
    return sql


def init_schema(conn) -> None:
    """Drop and recreate all tables, then load reference data. Development and demo reset only."""
    conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    conn.execute(render_schema())
    seed_reference_data(conn)


# Enum checks that grow with the data dictionary; refreshed at startup so new values need no reset
SYNCED_CHECKS = [("audit_log", "action", "audit_action")]


def sync_checks(conn) -> None:
    for table, column, enum in SYNCED_CHECKS:
        values = ", ".join(f"'{v}'" for v in knowledge.enum_values(enum))
        conn.execute(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {table}_{column}_check")
        conn.execute(f"ALTER TABLE {table} ADD CONSTRAINT {table}_{column}_check CHECK ({column} IN ({values}))")


def seed_reference_data(conn) -> None:
    accts = knowledge.demo_accounts()["accounts"]
    for a in accts:
        conn.execute(
            "INSERT INTO account VALUES (%s,%s,%s,%s,%s,%s)",
            (a["account_id"], a["role"], a["department"], a["interface"], a.get("party"),
             a["max_classification"]),
        )
    std = knowledge.metadata_standard()
    conn.execute("INSERT INTO metadata_standard_version VALUES (%s,%s,%s)",
                 (std["standard_version"], std["status"], None))
    for entity, fields in std["entities"].items():
        for code, f in fields.items():
            conn.execute(
                "INSERT INTO field_registry (entity, field_code, scope, data_type, enum_code, filled_by,"
                " required, filterable, status, standard_version) VALUES (%s,%s,'CORE',%s,%s,%s,%s,%s,'ACTIVE',%s)",
                (entity, code, f["type"], f.get("enum"), f["filled_by"], f.get("required", False),
                 f.get("filterable", False), std["standard_version"]),
            )
    with conn.cursor() as cur:
        cur.executemany("INSERT INTO workflow_transition VALUES (%s,%s,%s,%s,%s)", knowledge.transition_rows())


def init_graph() -> None:
    """Create Neo4j uniqueness constraints for the ontology and graph layers."""
    from neo4j import GraphDatabase

    s = settings()
    with GraphDatabase.driver(s.neo4j_uri, auth=(s.neo4j_user, s.neo4j_password)) as driver:
        for stmt in (
            "CREATE CONSTRAINT entity_type_code IF NOT EXISTS FOR (t:EntityType) REQUIRE t.code IS UNIQUE",
            "CREATE CONSTRAINT entity_id IF NOT EXISTS FOR (e:Entity) REQUIRE e.entity_id IS UNIQUE",
        ):
            driver.execute_query(stmt)


def graph_ok() -> bool:
    from neo4j import GraphDatabase

    s = settings()
    try:
        with GraphDatabase.driver(s.neo4j_uri, auth=(s.neo4j_user, s.neo4j_password)) as driver:
            driver.verify_connectivity()
        return True
    except Exception:
        return False
