"""Ingestion: every clause is parsed with coordinates, metadata follows the timeline, and the licence gate holds."""
from datetime import date

import pytest

from provena import db, ingest, sources

DEMO = date(2026, 12, 13)


@pytest.fixture(scope="module")
def conn():
    with db.connect() as c:
        ingest.ingest_all(c, DEMO, external=False)
        if (sources.ORIGINALS_DIR / "us-31cfr1010-230.pdf").exists():
            ingest.ingest_external(c, only={"EXT-US-CFR-1010-230", "EXT-UK-JMLSG"})
        yield c
        c.rollback()


def test_every_clause_is_parsed_in_order_with_coordinates(conn):
    for p in sources.policies():
        vid = f"{p.meta['asset_id']}@{p.meta['version']}"
        rows = conn.execute("SELECT clause_no, bbox FROM clause WHERE version_id=%s ORDER BY page,"
                            " (bbox->0->>'top')::float", (vid,)).fetchall()
        assert [r["clause_no"] for r in rows] == [c.clause_no for c in p.clauses], vid
        assert all(r["bbox"] and r["bbox"][0]["x1"] > r["bbox"][0]["x0"] for r in rows), vid


def test_chunks_inherit_classification_and_lifecycle(conn):
    rows = conn.execute("SELECT DISTINCT v.version_id, v.classification, v.lifecycle_status, c.classification AS cc,"
                        " c.lifecycle_status AS cl FROM chunk c JOIN asset_version v USING (version_id)").fetchall()
    assert all(r["classification"] == r["cc"] and r["lifecycle_status"] == r["cl"] for r in rows)
    status = {r["version_id"]: r["lifecycle_status"] for r in rows}
    assert status["INT-CDD-PRO@3.2"] == "PENDING_EFFECTIVE" and status["INT-CDD-PRO@3.1"] == "EFFECTIVE"
    assert status["INT-REMOTE@1.0"] == "EXPIRED" and status["INT-TRAIN@1.4"] == "WITHDRAWN"


def test_version_chain_and_change_markers(conn):
    v = conn.execute("SELECT supersedes FROM asset_version WHERE version_id='INT-CDD-PRO@3.2'").fetchone()
    assert v["supersedes"] == "INT-CDD-PRO@3.1"
    rows = conn.execute("SELECT clause_no, change_marker FROM clause WHERE version_id='INT-CDD-PRO@3.2'"
                        " AND change_marker <> 'UNCHANGED'").fetchall()
    marks = {r["clause_no"]: r["change_marker"] for r in rows}
    assert marks == {"3.5": "NEW", "4.6": "NEW", "8.1": "MODIFIED"}


def test_dates_in_chunks_are_resolved(conn):
    assert conn.execute("SELECT count(*) AS n FROM chunk WHERE text LIKE '%{{%'").fetchone()["n"] == 0


def test_licence_gate_blocks_rejected_sources(conn):
    if not (sources.ORIGINALS_DIR / "us-31cfr1010-230.pdf").exists():
        pytest.skip("external originals are local only")
    ids = {r["asset_id"] for r in conn.execute("SELECT asset_id FROM asset").fetchall()}
    assert "EXT-US-CFR-1010-230" in ids and "EXT-UK-JMLSG" not in ids


def test_glossary_is_loaded_and_linked_to_clauses(conn):
    assert conn.execute("SELECT count(*) AS n FROM term").fetchone()["n"] >= 50
    linked = conn.execute("SELECT linked_terms FROM clause WHERE version_id='INT-BO-MAN@2.0' AND clause_no='5.1'").fetchone()
    assert {"TRUST", "SETTLOR", "TRUSTEE", "PROTECTOR"} <= set(linked["linked_terms"])


def test_graph_edges_are_typed_grounded_and_connected(conn):
    from provena import graph
    onto, seed = graph.ontology(), graph.seed()
    nodes, edges = graph.collect(conn)
    ids = {n["entity_id"] for n in nodes}
    internal = [e for e in edges if not str(e["to"]).startswith("EXT-") and not str(e["from"]).startswith("EXT-")]
    assert all(e["from"] in ids and e["to"] in ids for e in internal)
    assert {e["rel"] for e in edges} <= set(onto["relationships"])
    clauses = {f"{p.meta['asset_id']}@{p.meta['version']}#{c.clause_no}" for p in sources.policies() for c in p.clauses}
    terms = {n["entity_id"][5:] for n in nodes if n["type"] == "Term"}
    for a, rel, b, basis in seed["edges"]:
        assert a in terms and b in terms and basis in clauses, (a, rel, b, basis)
    classed = [t for ts in seed["domain_class"].values() for t in ts]
    assert len(classed) == len(set(classed)) and set(classed) <= terms
    assert set(seed["domain_class"]) <= set(onto["classes"])
    confidential = {n["entity_id"] for n in nodes if n["classification"] == "CONFIDENTIAL"}
    assert "INT-CSN@1.0#3.3" in confidential
