"""Tech team: parsing and chunking checks, index build, retrieval test bench, release records (release / roll back),
retrieval quality, system status, models and field configuration.

The test bench runs retrieval only (local models, no LLM call), so it costs no tokens.
"""
import time
from collections import Counter
from datetime import date

import yaml
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from . import db, knowledge, llm, models, retrieval, timeline, workflow
from .auth import Account, error, require_interface, require_party
from .config import EVALUATION_DIR, settings

router = APIRouter(prefix="/api/platform/tech")
platform_only = require_interface("PLATFORM")
tt_only = require_party("TT")

SHORT, LONG = 80, 1500          # chunk length bounds (characters) for the chunking check


@router.get("/versions")
def versions(account: Account = Depends(platform_only)):
    """Parsing and chunking figures per version in the knowledge base."""
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT v.version_id, v.asset_id, v.title_en, v.title_zh, v.lifecycle_status, v.page_count, v.file_format,"
            " v.machine_readability, v.extraction_quality, v.ingestion_status, v.index_status, v.embedding_model,"
            " v.revision_table, count(c.chunk_id) AS chunks, count(c.embedding) AS embedded,"
            " count(DISTINCT c.page) AS pages_with_text, count(c.chunk_id) FILTER (WHERE c.clause_no IS NULL) AS no_clause,"
            " coalesce(round(avg(length(c.text))), 0) AS avg_len, coalesce(min(length(c.text)), 0) AS min_len,"
            " coalesce(max(length(c.text)), 0) AS max_len,"
            " count(c.chunk_id) FILTER (WHERE length(c.text) < %(s)s) AS short, count(c.chunk_id) FILTER (WHERE length(c.text) > %(l)s) AS long,"
            " greatest((SELECT count(*) FROM clause k WHERE k.version_id = v.version_id), count(DISTINCT c.clause_no)) AS clauses,"
            " (SELECT array_agg(clause_no) FROM clause k WHERE k.version_id = v.version_id) AS clause_nos"
            " FROM asset_version v LEFT JOIN chunk c USING (version_id) GROUP BY v.version_id ORDER BY v.asset_id, v.version_id",
            {"s": SHORT, "l": LONG}).fetchall()
    out = []
    for r in rows:
        rev = [x["clause"] for x in (r.pop("revision_table") or [])]
        have = set(r.pop("clause_nos") or [])
        r["revision_clauses"] = len(rev)
        r["revision_found"] = sum(1 for c in rev if c in have)
        r["empty_pages"] = max(0, (r["page_count"] or 0) - r["pages_with_text"])
        issues = []
        if r["empty_pages"]:
            issues.append("empty_pages")
        if r["revision_found"] < r["revision_clauses"]:
            issues.append("revision_missing")
        if r["short"] or r["long"]:
            issues.append("length")
        if r["chunks"] and r["embedded"] < r["chunks"]:
            issues.append("not_embedded")
        r["issues"] = issues
        out.append(r)
    return out


@router.get("/versions/{version_id}/chunks")
def chunks(version_id: str, account: Account = Depends(platform_only)):
    with db.connect() as conn:
        return conn.execute(
            "SELECT chunk_id, clause_no, page, text, length(text) AS len, embedding IS NOT NULL AS embedded"
            " FROM chunk WHERE version_id=%s ORDER BY page, chunk_id", (version_id,)).fetchall()


@router.get("/length-histogram")
def histogram(account: Account = Depends(platform_only)):
    edges = [0, 80, 200, 400, 700, 1000, 1500]
    with db.connect() as conn:
        lens = [r["n"] for r in conn.execute("SELECT length(text) AS n FROM chunk")]
    buckets = Counter(next((i for i in range(len(edges) - 1, -1, -1) if n >= edges[i]), 0) for n in lens)
    return {"edges": edges, "counts": [buckets.get(i, 0) for i in range(len(edges))], "total": len(lens),
            "short": SHORT, "long": LONG}


@router.post("/index/build")
def build_index(account: Account = Depends(tt_only)):
    """Embed every chunk that has no vector yet (local model) and mark complete versions as indexed."""
    t0 = time.time()
    with db.connect() as conn:
        todo = conn.execute("SELECT chunk_id, text FROM chunk WHERE embedding IS NULL ORDER BY chunk_id").fetchall()
        for i in range(0, len(todo), 32):
            batch = todo[i:i + 32]
            for row, vec in zip(batch, models.embed([r["text"] for r in batch])):
                conn.execute("UPDATE chunk SET embedding=%s WHERE chunk_id=%s", (str(vec), row["chunk_id"]))
        conn.execute("UPDATE asset_version v SET embedding_model=%s, chunk_count=(SELECT count(*) FROM chunk c WHERE c.version_id=v.version_id)"
                     " WHERE EXISTS (SELECT 1 FROM chunk c WHERE c.version_id=v.version_id)", (models.EMBED_MODEL,))
        workflow.write_log(conn, account, "BUILD_INDEX", "index", models.EMBED_MODEL, after={"embedded": len(todo)})
    return {"embedded": len(todo), "seconds": round(time.time() - t0, 1)}


class TestQuery(BaseModel):
    query: str
    as_of: date | None = None
    regions: list[str] | None = None


@router.post("/test-search")
def test_search(body: TestQuery, account: Account = Depends(platform_only)):
    """Retrieval only, with the tech team's own access level: shows what the assistant would read."""
    t0 = time.time()
    visible = account.visible_classifications
    with db.connect() as conn:
        res = retrieval.search(conn, body.query, visible, body.as_of, body.regions, k=8)
    return {"seconds": round(time.time() - t0, 2), "query_terms": res.query_terms, "terms": [t["term_id"] for t in res.terms],
            "hits": [{"chunk_id": h.chunk_id, "version_id": h.version_id, "clause_no": h.clause_no, "page": h.page,
                      "score": round(h.score, 3), "text": h.text[:400], "lifecycle_status": h.lifecycle_status} for h in res.hits],
            "notices": [{"version_id": h.version_id, "clause_no": h.clause_no, "score": round(h.score, 3)} for h in res.notices]}


# Release records -----------------------------------------------------------------------------------------------------
@router.get("/releases")
def releases(account: Account = Depends(platform_only)):
    with db.connect() as conn:
        return conn.execute(
            "SELECT r.release_id, r.request_id, r.status, r.created_at, q.request_type, q.asset_id, q.title, q.details->>'title_zh' AS title_zh,"
            " (SELECT l.actor_account FROM audit_log l WHERE l.object_id=r.request_id AND l.after_value->>'action'='RELEASE'"
            "  ORDER BY l.occurred_at DESC LIMIT 1) AS decided_by,"
            " (SELECT l.occurred_at FROM audit_log l WHERE l.object_id=r.release_id ORDER BY l.occurred_at DESC LIMIT 1) AS last_at,"
            " q.details->>'version_number' AS version_number,"
            " q.details->>'effective_date' AS effective_date, q.version_id, v.lifecycle_status, v.index_status,"
            " (SELECT l.actor_account FROM audit_log l WHERE l.object_id=r.release_id ORDER BY l.occurred_at DESC LIMIT 1) AS last_actor,"
            " (SELECT l.reason FROM audit_log l WHERE l.object_id=r.release_id ORDER BY l.occurred_at DESC LIMIT 1) AS last_reason"
            " FROM release r JOIN request q USING (request_id) LEFT JOIN asset_version v ON v.version_id=q.version_id"
            " ORDER BY r.created_at DESC").fetchall()


class Reason(BaseModel):
    reason: str | None = None


def _current_id(conn, asset_id: str) -> str | None:
    row = conn.execute("SELECT version_id FROM asset_version WHERE asset_id=%s AND lifecycle_status NOT IN ('DRAFT','APPROVED')"
                       " ORDER BY (lifecycle_status='EFFECTIVE') DESC, effective_date DESC NULLS LAST LIMIT 1", (asset_id,)).fetchone()
    return row["version_id"] if row else None


@router.post("/releases/{release_id}/{action}")
def release_action(release_id: str, action: str, body: Reason, account: Account = Depends(tt_only)):
    """Roll back a release that has not taken effect yet (business units stop seeing it), or release it again."""
    if action not in ("rollback", "rerelease", "execute"):
        raise error(404, "error.not_found")
    from . import lifecycle
    with db.connect() as conn:
        r = conn.execute("SELECT r.*, q.version_id, q.asset_id, q.request_type, q.details FROM release r"
                         " JOIN request q USING (request_id) WHERE r.release_id=%s", (release_id,)).fetchone()
        if not r:
            raise error(404, "error.not_found")
        version_id = r["version_id"] or (_current_id(conn, r["asset_id"]) if r["asset_id"] else None)
        if not version_id:
            raise error(409, "error.invalid_transition")
        status = conn.execute("SELECT lifecycle_status FROM asset_version WHERE version_id=%s", (version_id,)).fetchone()
        status = status["lifecycle_status"] if status else None
        today = timeline.demo_date()
        reason = (body.reason or "").strip()
        new_content = r["request_type"] in ("NEW_ASSET", "NEW_VERSION")
        if action == "rollback":
            if r["status"] != "RELEASED" or status != "PENDING_EFFECTIVE":
                raise error(409, "error.invalid_transition")
            if not reason:
                raise error(422, "error.reason_required")
            lifecycle.withdraw_release(conn, version_id, today)
            new = "ROLLED_BACK"
        elif action == "execute":
            if r["status"] != "PENDING" or (new_content and status != "APPROVED"):
                raise error(409, "error.invalid_transition")
            lifecycle.apply_release(conn, {**r, "request_id": r["request_id"]}, version_id, today)
            new = "RELEASED"
        else:
            if r["status"] != "ROLLED_BACK":
                raise error(409, "error.invalid_transition")
            lifecycle.apply_release(conn, r, version_id, today)
            new = "RELEASED"
        conn.execute("UPDATE release SET status=%s WHERE release_id=%s", (new, release_id))
        workflow.write_log(conn, account, "ROLLBACK_RELEASE" if action == "rollback" else "EXECUTE_RELEASE", "release", release_id,
                           before={"status": r["status"]}, after={"status": new}, reason=reason or None)
    return {"status": new}


# Monitoring ----------------------------------------------------------------------------------------------------------
def _report() -> dict:
    return yaml.safe_load((EVALUATION_DIR / "eval_report_v2.yaml").read_text(encoding="utf-8"))


def _active(conn) -> dict:
    """Active component per slot, as configured in Models and tools (names are data, never fixed in the code)."""
    _seed_models(conn)
    return {r["slot"]: r["name"] for r in conn.execute("SELECT slot, name FROM model_registry WHERE active")}


@router.get("/retrieval-quality")
def retrieval_quality(account: Account = Depends(platform_only)):
    """Evaluation run (offline, fixed question set) plus live signals from real questions. Questions that should be
    answered are scored on retrieval, citation and key points; questions that should be refused on the refusal alone."""
    rep = _report()
    qs = {q["id"]: q for q in yaml.safe_load((EVALUATION_DIR / "eval_set_v2.yaml").read_text(encoding="utf-8"))["questions"]}
    by, failed, ans, ref = {}, [], [], []
    for r in rep["results"]:
        c = by.setdefault(r["category"], {"n": 0, "passed": 0, "answer_n": 0, "retrieval": 0, "citation": 0, "facts_ok": 0,
                                          "facts_total": 0, "seconds": 0.0})
        c["n"] += 1
        c["passed"] += bool(r.get("pass"))
        c["seconds"] += r.get("seconds") or 0
        if r.get("expect") == "ANSWER":
            c["answer_n"] += 1
            c["retrieval"] += bool(r.get("retrieval_hit"))
            c["citation"] += bool(r.get("citation_hit"))
            c["facts_ok"] += r.get("facts_ok") or 0
            c["facts_total"] += r.get("facts_total") or 0
            ans.append(r)
        else:
            ref.append(r)
        if not r.get("pass"):
            failed.append({"id": r["id"], "category": r["category"], "question": qs.get(r["id"], {}).get("q", ""), "question_en": qs.get(r["id"], {}).get("q_en"),
                           "expect": r.get("expect"), "retrieval_hit": r.get("retrieval_hit"), "citation_hit": r.get("citation_hit"),
                           "facts": f"{r.get('facts_ok') or 0}/{r.get('facts_total') or 0}" if r.get("expect") == "ANSWER" else None})
    with db.connect() as conn:
        live = conn.execute(
            "SELECT count(*) AS n, count(*) FILTER (WHERE refused) AS refused,"
            " coalesce(avg((answer->>'retrieved')::int) FILTER (WHERE NOT refused), 0) AS retrieved,"
            " count(*) FILTER (WHERE (answer->>'outside_access')::int > 0) AS outside"
            " FROM qa_turn WHERE intent IN ('POLICY_QUESTION','DOCUMENT_PREP','TASK_ASSIST')").fetchone()
        es = conn.execute("SELECT eval_version FROM eval_set WHERE status='ACTIVE'").fetchone()
        conn.execute(llm.LEDGER_SQL)
        ms = conn.execute("SELECT coalesce(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms), 0) AS p50,"
                          " coalesce(percentile_cont(0.9) WITHIN GROUP (ORDER BY ms), 0) AS p90"
                          " FROM llm_usage WHERE purpose='answer'").fetchone()
        active = _active(conn)
    s = rep["summary"]
    ft = sum(r.get("facts_total") or 0 for r in ans)
    return {"eval_version": es["eval_version"] if es else "2.0", "run_date": s["run_date"], "questions": s["questions"], "passed": s["passed"],
            "retrieval_hit_rate": s["retrieval_hit_rate"], "citation_hit_rate": s["citation_hit_rate"],
            "fact_recall": round(sum(r.get("facts_ok") or 0 for r in ans) / ft, 3) if ft else None,
            "refusal_ok": sum(1 for r in ref if r.get("pass")), "refusal_n": len(ref), "leaks": s["leaks"],
            "by_category": [{"category": k, **v, "seconds": round(v["seconds"] / max(1, v["n"]), 1)} for k, v in sorted(by.items())],
            "failed": failed,
            "live": {"questions": live["n"], "no_evidence": live["refused"], "avg_retrieved": round(float(live["retrieved"]), 1),
                     "outside_access": live["outside"], "p50_ms": round(float(ms["p50"])), "p90_ms": round(float(ms["p90"]))},
            "params": {"k": 8, "rrf_k": retrieval.RRF_K, "notice_min": retrieval.NOTICE_MIN},
            "components": {k: active.get(k) for k in ("HELPER", "EMBEDDING", "RERANK", "ANSWER")}}


@router.get("/system-status")
def system_status(account: Account = Depends(platform_only)):
    """Each dependency is checked live; model names come from the configuration, so a replaced model shows its own name."""
    st = settings()
    out = {}
    t0 = time.time()
    with db.connect() as conn:
        conn.execute("SELECT 1")
        out["postgres"] = {"ok": True, "ms": round((time.time() - t0) * 1000),
                           "size_mb": round(conn.execute("SELECT pg_database_size(current_database()) AS n").fetchone()["n"] / 1e6),
                           "chunks": conn.execute("SELECT count(*) AS n FROM chunk").fetchone()["n"]}
        conn.execute(llm.LEDGER_SQL)       # the call ledger is created with the first model call
        usage = conn.execute(
            "SELECT purpose, model, sum(prompt_tokens + completion_tokens) AS tokens, count(*) AS calls,"
            " round(avg(ms)) AS ms, max(created_at) AS last FROM llm_usage WHERE created_at >= date_trunc('month', now())"
            " GROUP BY 1, 2 ORDER BY 3 DESC").fetchall()
        last = conn.execute("SELECT max(created_at) AS t FROM llm_usage").fetchone()["t"]
        active = _active(conn)
    try:
        from neo4j import GraphDatabase
        t0 = time.time()
        with GraphDatabase.driver(st.neo4j_uri, auth=(st.neo4j_user, st.neo4j_password)) as d:
            d.verify_connectivity()
            with d.session() as s:
                n = s.run("MATCH (n) RETURN count(n) AS n").single()["n"]
        out["neo4j"] = {"ok": True, "ms": round((time.time() - t0) * 1000), "nodes": n}
    except Exception:
        out["neo4j"] = {"ok": False}
    out["retrieval_models"] = {"ok": models.cached(), "names": [models.EMBED_MODEL, models.RERANK_MODEL]}
    out["generation"] = {"ok": bool(st.llm_base_url and st.llm_api_key), "names": [st.answer_model, st.helper_model],
                         "last_call": last}
    by_model = Counter()
    for u in usage:
        by_model[u["model"]] += int(u["tokens"])
    return {**out, "checked_at": time.strftime("%Y-%m-%d %H:%M:%S"), "usage": usage, "active": active,
            "budget": [{"model": m, "used": n, "limit": st.monthly_token_budget} for m, n in by_model.most_common()]}


DEFAULT_MODELS = [  # slot, name, location, endpoint; the first per slot is the one in use
    ("ANSWER", None, "CLOUD", "openai-compatible"), ("ANSWER", "local-llm-placeholder", "LOCAL", "http://127.0.0.1:11434/v1"),
    ("HELPER", None, "CLOUD", "openai-compatible"),
    ("EMBEDDING", models.EMBED_MODEL, "LOCAL", None), ("RERANK", models.RERANK_MODEL, "LOCAL", None),
    ("PARSER", "pdfplumber", "LOCAL", None), ("CHUNKER", "clause-aware", "LOCAL", None), ("CHUNKER", "fixed-window", "LOCAL", None),
    ("VECTOR_STORE", "PostgreSQL + pgvector", "LOCAL", None), ("GRAPH_STORE", "Neo4j", "LOCAL", None),
]


def _seed_models(conn) -> None:
    if conn.execute("SELECT 1 FROM model_registry LIMIT 1").fetchone():
        return
    st, seen = settings(), set()
    for slot, name, loc, ep in DEFAULT_MODELS:
        name = name or (st.answer_model if slot == "ANSWER" else st.helper_model)
        conn.execute("INSERT INTO model_registry (slot, name, location, endpoint, active) VALUES (%s,%s,%s,%s,%s)"
                     " ON CONFLICT DO NOTHING", (slot, name, loc, ep, slot not in seen))
        seen.add(slot)


@router.get("/models")
def models_tools(account: Account = Depends(platform_only)):
    with db.connect() as conn:
        _seed_models(conn)
        return conn.execute("SELECT model_id, slot, name, location, endpoint, note, active FROM model_registry ORDER BY model_id").fetchall()


class NewModel(BaseModel):
    slot: str
    name: str
    location: str
    endpoint: str | None = None
    note: str | None = None


@router.post("/models")
def add_model(body: NewModel, account: Account = Depends(tt_only)):
    if body.slot not in knowledge.enum_values("model_slot") or body.location not in knowledge.enum_values("model_location") or not body.name.strip():
        raise error(422, "error.invalid_transition")
    with db.connect() as conn:
        _seed_models(conn)      # the configured models stay registered even when an option is added before the page is opened
        row = conn.execute("INSERT INTO model_registry (slot, name, location, endpoint, note, added_by) VALUES (%s,%s,%s,%s,%s,%s)"
                           " ON CONFLICT (slot, name) DO NOTHING RETURNING model_id",
                           (body.slot, body.name.strip(), body.location, (body.endpoint or "").strip() or None,
                            (body.note or "").strip() or None, account.account_id)).fetchone()
        if row:
            workflow.write_log(conn, account, "CONFIGURE_MODEL", "model", str(row["model_id"]), after=body.model_dump())
    return {"ok": True}


@router.post("/models/{model_id}/activate")
def activate_model(model_id: int, account: Account = Depends(tt_only)):
    with db.connect() as conn:
        m = conn.execute("SELECT slot, name FROM model_registry WHERE model_id=%s", (model_id,)).fetchone()
        if not m:
            raise error(404, "error.not_found")
        before = conn.execute("SELECT name FROM model_registry WHERE slot=%s AND active", (m["slot"],)).fetchone()
        conn.execute("UPDATE model_registry SET active = (model_id = %s) WHERE slot=%s", (model_id, m["slot"]))
        workflow.write_log(conn, account, "CONFIGURE_MODEL", "model", str(model_id),
                           before={"slot": m["slot"], "active": before and before["name"]}, after={"slot": m["slot"], "active": m["name"]})
    return {"ok": True}


@router.get("/fields")
def fields(account: Account = Depends(platform_only)):
    spec = knowledge.metadata_standard()
    with db.connect() as conn:
        reg = conn.execute("SELECT * FROM field_registry ORDER BY entity, field_code").fetchall()
    counts = Counter((e, f["filled_by"]) for e, fs in spec["entities"].items() for f in fs.values())
    return {"standard_version": "v1.3", "registry": reg,
            "counts": [{"entity": e, "party": p, "n": n} for (e, p), n in sorted(counts.items())]}


# Demo clock (test environment): move "today" and run the daily lifecycle job at once --------------------------------
class Clock(BaseModel):
    day: str | None = None      # ISO date; empty = back to the real date


@router.get("/clock")
def clock(account: Account = Depends(platform_only)):
    return {"today": timeline.demo_date().isoformat(), "real": date.today().isoformat(), "overridden": timeline._override is not None}


@router.post("/clock")
def set_clock(body: Clock, account: Account = Depends(tt_only)):
    from . import lifecycle
    with db.connect() as conn:
        d = date.fromisoformat(body.day) if body.day else None
        changes = lifecycle.set_clock(conn, d)
        workflow.write_log(conn, account, "SET_DEMO_CLOCK", "app_setting", "demo_clock",
                           after={"date": body.day or None, "changes": len(changes)})
    return {"today": timeline.demo_date().isoformat(), "changes": changes}


@router.post("/reset-demo")
def reset_demo(lang: str = "zh", account: Account = Depends(tt_only)):
    """Return the demo to its clean starting state; the reset itself is the first entry of the new audit log."""
    from . import demo
    with db.connect() as conn:
        counts = demo.reset(conn, lang="en" if lang == "en" else "zh")
        workflow.write_log(conn, account, "RESET_DEMO_DATA", "app_setting", "demo_data", after=counts)
    return counts
