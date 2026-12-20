"""Build the Neo4j knowledge graph from the catalogue (PostgreSQL) plus curated concept edges.

Ontology layer: (:EntityType) nodes from knowledge/assets/ontology.yaml.
Graph layer: (:Entity {entity_id, type, classification}) nodes with typed relationships.
Every node from a document carries that document's classification, so permission filters apply to graph queries.
"""
import re

import yaml
from neo4j import GraphDatabase

from . import sources
from .config import REPO_ROOT, settings

KNOWLEDGE = REPO_ROOT / "knowledge" / "assets"


def _yaml(name: str) -> dict:
    return yaml.safe_load((KNOWLEDGE / name).read_text(encoding="utf-8"))


def ontology() -> dict:
    return _yaml("ontology.yaml")


def seed() -> dict:
    return _yaml("graph_seed.yaml")


def clause_entity(ref: str) -> str:
    """'INT-CDD-PRO@3.1#3.2' -> entity id of that clause (same form)."""
    return ref


def collect(conn) -> tuple[list[dict], list[dict]]:
    """Nodes and edges as plain dicts (also used by tests without Neo4j)."""
    nodes: dict[str, dict] = {}
    edges: list[dict] = []

    def node(eid, type_, **props):
        nodes.setdefault(eid, {"entity_id": eid, "type": type_, "classification": "PUBLIC", **props})

    def edge(a, rel, b, **props):
        edges.append({"from": a, "rel": rel, "to": b, "props": props})

    regs = sources.registry()
    for v in conn.execute("SELECT v.*, a.owner_dept, a.steward_dept FROM asset_version v JOIN asset a USING (asset_id)"):
        external = v["asset_id"].startswith("EXT-")
        node(v["asset_id"], "ExternalSource" if external else "Asset", name_en=v["title_en"],
             name_zh=v["title_zh"], classification=v["classification"])
        node(v["version_id"], "Version", name_en=f"{v['title_en']} v{v['version_number']}",
             lifecycle_status=v["lifecycle_status"], classification=v["classification"])
        edge(v["asset_id"], "HAS_VERSION", v["version_id"])
        if v["supersedes"]:
            edge(v["version_id"], "SUPERSEDES", v["supersedes"])
        for r in v["region"]:
            node(f"REGION:{r}", "Region", code=r)
            edge(v["asset_id"], "APPLIES_IN", f"REGION:{r}")
        node(f"DEPT:{v['owner_dept']}", "Department", code=v["owner_dept"])
        node(f"DEPT:{v['steward_dept']}", "Department", code=v["steward_dept"])
        edge(v["asset_id"], "OWNED_BY", f"DEPT:{v['owner_dept']}")
        edge(v["asset_id"], "STEWARDED_BY", f"DEPT:{v['steward_dept']}")
        if external:
            body = regs[v["asset_id"]]["issuing_body"]
            node(f"ISSUER:{body}", "IssuingBody", name_en=body)
            edge(v["asset_id"], "ISSUED_BY", f"ISSUER:{body}")

    for c in conn.execute("SELECT c.*, v.classification FROM clause c JOIN asset_version v USING (version_id)"):
        cid = f"{c['version_id']}#{c['clause_no']}"
        node(cid, "Clause", clause_no=c["clause_no"], page=c["page"], classification=c["classification"])
        edge(c["version_id"], "HAS_CLAUSE", cid)
        for t in c["linked_terms"]:
            edge(cid, "MENTIONS", f"TERM:{t}")

    ids = {p.meta["asset_id"] for p in sources.policies()}
    for p in sources.policies():
        vid = f"{p.meta['asset_id']}@{p.meta['version']}"
        if p.meta.get("parent"):
            edge(p.meta["asset_id"], "CHILD_OF", p.meta["parent"])
        for ref in sorted(set(re.findall(r"\bINT-[A-Z]+(?:-[A-Z]+)*\b", p.body)) & ids - {p.meta["asset_id"], p.meta.get("parent")}):
            edge(p.meta["asset_id"], "REFERS_TO", ref)
        for cl in p.clauses:
            for b in cl.basis:
                edge(f"{vid}#{cl.clause_no}", "BASED_ON", b.source_id, locator=b.locator, quote=b.quote)

    for t in conn.execute("SELECT * FROM term"):
        node(f"TERM:{t['term_id']}", "Term", name_en=t["name_en"], name_zh=t["name_zh"], region=t["region"])
        ref, _, loc = t["source_clause"].partition("#")
        edge(f"TERM:{t['term_id']}", "DEFINED_IN", t["source_clause"] if ref.startswith("INT-") else ref,
             **({} if ref.startswith("INT-") else {"locator": loc}))

    s = seed()
    for cls, terms in s["domain_class"].items():
        for t in terms:
            if f"TERM:{t}" in nodes:
                nodes[f"TERM:{t}"]["domain_class"] = cls
    for a, rel, b, basis in s["edges"]:
        edge(f"TERM:{a}", rel, f"TERM:{b}", basis=basis)
    return list(nodes.values()), edges


def build(conn) -> dict[str, int]:
    nodes, edges = collect(conn)
    onto = ontology()
    st = settings()
    with GraphDatabase.driver(st.neo4j_uri, auth=(st.neo4j_user, st.neo4j_password)) as driver:
        driver.execute_query("MATCH (n) WHERE n:Entity OR n:EntityType DETACH DELETE n")
        driver.execute_query(
            "UNWIND $rows AS r CREATE (:EntityType {code: r.code, zh: r.zh, desc: r.desc, fibo: r.fibo})",
            rows=[{"code": k, **v, "fibo": (onto["fibo_base"] + v["fibo"]) if v["fibo"] else None}
                  for k, v in onto["classes"].items()])
        driver.execute_query(
            "UNWIND $rows AS r CREATE (e:Entity) SET e = r WITH e "
            "MATCH (t:EntityType {code: CASE WHEN e.domain_class IS NULL THEN e.type ELSE e.domain_class END}) "
            "CREATE (e)-[:INSTANCE_OF]->(t)", rows=nodes)
        for rel in sorted({e["rel"] for e in edges}):
            rows = [{"a": e["from"], "b": e["to"], "props": e["props"]} for e in edges if e["rel"] == rel]
            driver.execute_query(
                f"UNWIND $rows AS r MATCH (a:Entity {{entity_id: r.a}}), (b:Entity {{entity_id: r.b}}) "
                f"CREATE (a)-[x:{rel}]->(b) SET x = r.props", rows=rows)
        n = driver.execute_query("MATCH (:Entity)-[r]->(:Entity) RETURN count(r) AS n").records[0]["n"]
    return {"nodes": len(nodes), "edges": n, "edges_collected": len(edges)}
