"""Hybrid retrieval: keyword + vector + graph, fused with RRF, then reranked.

Permission (classification), licence, validity date and region filters are applied inside every query, so text the
account may not see never leaves the database. Versions not in force on the date are returned separately as
status notices (pending, superseded, expired, withdrawn), never mixed into the evidence.
"""
import re
from dataclasses import dataclass, field
from datetime import date

from functools import lru_cache

import yaml

from . import models, sources, timeline
from .config import ASSETS_DIR, settings

RRF_K = 60
POOL = 20
RERANK_TOP = 14
RERANK_CHARS = 1200
STOP = set("""a an the of to in on for and or is are be by with what which who whom how when why does do did must
should can may we our i you it its this that these those under from as at if any all not no yes than then there their
our us me my about into over per""".split())

VISIBLE_SQL = "classification = ANY(%(visible)s)"
IN_FORCE_SQL = "effective_from <= %(d)s AND (effective_to IS NULL OR effective_to > %(d)s)"
REGION_SQL = "(%(regions)s::text[] IS NULL OR region && %(regions)s::text[])"
# Licence is checked in every query, not only at ingestion: a withdrawn AI-use permission takes effect at once
LICENSED_SQL = ("version_id IN (SELECT version_id FROM asset_version"
                " WHERE licence_review_status = 'APPROVED' AND ai_use_permitted <> 'NO')"
                " AND lifecycle_status NOT IN ('DRAFT', 'APPROVED')")     # staged or rolled-back versions are never used


@dataclass
class Hit:
    chunk_id: str
    version_id: str
    asset_id: str
    clause_no: str | None
    page: int
    text: str
    bbox: list
    classification: str
    lifecycle_status: str
    region: list[str]
    score: float = 0.0
    sources: list[str] = field(default_factory=list)


@dataclass
class Result:
    hits: list[Hit]
    notices: list[Hit]
    outside_access: int
    terms: list[dict]
    query_terms: list[str]


def _terms_from_glossary(conn, query: str) -> tuple[list[dict], list[str]]:
    """Glossary terms named in the query (English or Chinese) and their English search words."""
    q = query.lower()
    found, words = [], []
    for t in conn.execute("SELECT term_id, name_en, name_zh, synonyms, definition_en, definition_zh, region,"
                          " source_clause FROM term").fetchall():
        # a qualified name such as "Owner (Document)" is matched through its synonyms only
        bare = [] if "(" in t["name_en"] and not re.search(r"\((US|UK|HK)\)$", t["name_en"]) else \
            [re.sub(r"\s*\(.*\)$", "", t["name_en"]).lower()]
        names = bare + [s.lower() for s in t["synonyms"]]
        zh = re.sub(r"（.*）$", "", t["name_zh"] or "")
        if re.search(r"_(US|UK|HK)$", t["term_id"]):
            continue                                 # regional variants are reached through the graph
        # multi-word names also match "-ship" forms (beneficial ownership); single words match exactly
        hit = any(re.search(rf"\b{re.escape(n)}{'(s|ship)?' if ' ' in n else 's?'}\b", q) for n in names if len(n) > 3)
        if hit or (zh and len(zh) > 1 and zh in query):
            found.append(dict(t))
            words += names[:2]
    return found, words


@lru_cache
def _aliases() -> dict[str, list[str]]:
    data = yaml.safe_load((ASSETS_DIR / "source_aliases.yaml").read_text(encoding="utf-8"))["aliases"]
    out = {k: [a.lower() for a in v] for k, v in data.items()}
    for sid, src in sources.registry().items():
        out.setdefault(sid, []).append(src["short_name"].lower())
    for p in sources.policies():
        out.setdefault(p.meta["asset_id"], []).append(p.title.lower())
    return out


def referenced_assets(query: str) -> list[str]:
    """Sources the question names explicitly (by title, short name or a known alias)."""
    q = query.lower()
    return [aid for aid, names in _aliases().items() if any(n in q for n in names)]


LOCATOR_RES = [(re.compile(r"\breg(?:ulation)?\.?\s*(\d{1,3}[a-z]?)\b", re.I), "reg. {}"),
               (re.compile(r"\bpara(?:graph)?\.?\s*(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)", re.I), "para. {}"),
               (re.compile(r"第\s*(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)\s*段"), "para. {}")]


def locators(query: str) -> list[str]:
    return [fmt.format(m.group(1).upper() if fmt.startswith("reg") else m.group(1))
            for rx, fmt in LOCATOR_RES for m in rx.finditer(query)]


def keywords(query: str, extra: list[str]) -> list[str]:
    toks = re.findall(r"[a-z][a-z0-9'-]+|\d+[a-z]?", (query + " " + " ".join(extra)).lower())
    return list(dict.fromkeys(t for t in toks if t not in STOP and (len(t) > 2 or (t[0].isdigit() and (len(t) > 1 or t[-1].isalpha())))))


def _base_params(visible, d, regions) -> dict:
    return {"visible": visible, "d": d, "regions": [*regions, "ALL"] if regions else None}


def _rows_to_hits(rows) -> list[Hit]:
    return [Hit(r["chunk_id"], r["version_id"], r["asset_id"], r["clause_no"], r["page"], r["text"], r["bbox"],
                r["classification"], r["lifecycle_status"], r["region"]) for r in rows]


COLS = "chunk_id, version_id, asset_id, clause_no, page, text, bbox, classification, lifecycle_status, region"


def keyword_search(conn, words: list[str], where: str, params: dict) -> list[Hit]:
    if not words:
        return []
    tsq = " | ".join(re.sub(r"[^a-z0-9]", "", w) for w in words if re.sub(r"[^a-z0-9]", "", w))
    rows = conn.execute(
        f"SELECT {COLS}, ts_rank_cd(tsv, q, 1) AS s FROM chunk, to_tsquery('english', %(tsq)s) q"
        f" WHERE tsv @@ q AND {where} ORDER BY s DESC LIMIT {POOL}", {**params, "tsq": tsq}).fetchall()
    return _rows_to_hits(rows)


def vector_search(conn, vec: list[float], where: str, params: dict) -> list[Hit]:
    rows = conn.execute(
        f"SELECT {COLS} FROM chunk WHERE embedding IS NOT NULL AND {where}"
        f" ORDER BY embedding <=> %(v)s::vector LIMIT {POOL}", {**params, "v": str(vec)}).fetchall()
    return _rows_to_hits(rows)


def graph_search(conn, term_ids: list[str], where: str, params: dict) -> list[Hit]:
    """Clauses that mention or define the query's terms or their curated neighbours (one hop)."""
    if not term_ids:
        return []
    try:
        from neo4j import GraphDatabase
        st = settings()
        with GraphDatabase.driver(st.neo4j_uri, auth=(st.neo4j_user, st.neo4j_password)) as drv:
            recs = drv.execute_query(
                "MATCH (t:Entity) WHERE t.entity_id IN $ids "
                "OPTIONAL MATCH (t)-[r]-(n:Entity {type: 'Term'}) WHERE type(r) <> 'MENTIONS' "
                "WITH collect(DISTINCT t) + collect(DISTINCT n) AS ts UNWIND ts AS x "
                "MATCH (c:Entity {type: 'Clause'})-[:MENTIONS]->(x) "
                "RETURN c.entity_id AS cid, count(*) AS w ORDER BY w DESC LIMIT 60",
                ids=[f"TERM:{t}" for t in term_ids]).records
    except Exception:
        return []
    keys = [(r["cid"].split("#")[0], r["cid"].split("#")[1]) for r in recs]
    if not keys:
        return []
    rows = conn.execute(
        f"SELECT {COLS} FROM chunk WHERE (version_id, clause_no) IN (SELECT * FROM unnest(%(v)s::text[], %(c)s::text[]))"
        f" AND {where}", {**params, "v": [k[0] for k in keys], "c": [k[1] for k in keys]}).fetchall()
    order = {k: i for i, k in enumerate(keys)}
    return sorted(_rows_to_hits(rows), key=lambda h: order.get((h.version_id, h.clause_no), 999))


def rrf(lists: dict[str, list[Hit]]) -> list[Hit]:
    merged: dict[str, Hit] = {}
    for name, hits in lists.items():
        for rank, h in enumerate(hits):
            m = merged.setdefault(h.chunk_id, h)
            m.score += 1 / (RRF_K + rank + 1)
            m.sources.append(name)
    return sorted(merged.values(), key=lambda h: h.score, reverse=True)


NOTICE_MIN = 0.1   # reranker score below which a passage is not about the question


def search(conn, query: str, visible: list[str], as_of: date | None = None, regions: list[str] | None = None,
           k: int = 8, extra_words: list[str] | None = None, use_rerank: bool = True) -> Result:
    d = as_of or timeline.demo_date()
    terms, term_words = _terms_from_glossary(conn, query)
    words = keywords(query, term_words + (extra_words or []))
    vec = models.embed([query + " " + " ".join(extra_words or [])])[0]
    params = _base_params(visible, d, regions)
    where = f"{VISIBLE_SQL} AND {LICENSED_SQL} AND {IN_FORCE_SQL} AND {REGION_SQL}"
    internal, external = f"{where} AND asset_id LIKE 'INT-%%'", f"{where} AND asset_id NOT LIKE 'INT-%%'"
    # Internal and external pools are searched separately so long external texts cannot crowd out policy clauses
    refs = referenced_assets(query + " " + " ".join(extra_words or []))
    sub_ref = (m.group(1) if (m := re.search(r"\d\(([0-9]+[A-Za-z]?)\)", query)) else None)
    locs = locators(query)
    params["refs"], params["locs"] = refs, [f"{l}%" for l in locs]
    lists = {"keyword": keyword_search(conn, words, internal, params) + keyword_search(conn, words, external, params),
             "vector": vector_search(conn, vec, internal, params) + vector_search(conn, vec, external, params),
             "graph": graph_search(conn, [t["term_id"] for t in terms], where, params)}
    if refs:   # the question names a source: also search inside it
        rwhere = f"{where} AND asset_id = ANY(%(refs)s)"
        lists["reference"] = rrf({"k": keyword_search(conn, words, rwhere, params)[:8],
                                  "v": vector_search(conn, vec, rwhere, params)[:8]})
        for h in lists["reference"]:
            h.score, h.sources = 0.0, []
    if locs:   # an explicit regulation or paragraph number, ranked by the question's words
        tsq = " | ".join(re.sub(r"[^a-z0-9]", "", w) for w in words if re.sub(r"[^a-z0-9]", "", w)) or "x"
        lists["locator"] = _rows_to_hits(conn.execute(
            f"SELECT {COLS} FROM chunk WHERE {where} AND clause_no LIKE ANY(%(locs)s)"
            f" ORDER BY (text ~ %(sub)s) DESC, ts_rank_cd(tsv, to_tsquery('english', %(tsq)s), 1) DESC LIMIT 6",
            {**params, "tsq": tsq, "sub": rf"\({sub_ref}\) [A-Z]" if sub_ref else "^$"}).fetchall())
    fused = rrf(lists)
    pinned = [h for h in fused if "locator" in h.sources or "reference" in h.sources][:6]
    fused = list({h.chunk_id: h for h in pinned + _interleave(fused)}.values())[:RERANK_TOP + len(pinned) // 2]

    # Status notices: relevant versions not in force on the date (visible only)
    nwhere = f"{VISIBLE_SQL} AND {LICENSED_SQL} AND NOT ({IN_FORCE_SQL}) AND {REGION_SQL}"
    nlists = {"vector": vector_search(conn, vec, nwhere, params)[:6],
              "keyword": keyword_search(conn, words, nwhere, params)[:6]}
    if refs:
        nlists["reference"] = vector_search(conn, vec, f"{nwhere} AND asset_id = ANY(%(refs)s)", params)[:4]
    notices = rrf(nlists)[:5]
    forced = changed_clauses(conn, refs, visible, d) if refs else []
    # Material outside the account's access: counted, never returned
    hidden = conn.execute(
        f"SELECT text, version_id FROM chunk WHERE NOT ({VISIBLE_SQL}) AND {LICENSED_SQL} AND {IN_FORCE_SQL} AND {REGION_SQL}"
        f" AND embedding IS NOT NULL ORDER BY embedding <=> %(v)s::vector LIMIT 3", {**params, "v": str(vec)}).fetchall()

    notices = [h for h in notices if h.chunk_id not in {f.chunk_id for f in forced}]
    named_notices = [h for h in notices if h.asset_id in refs]
    if use_rerank:   # one batch for all three groups
        texts = [h.text[:RERANK_CHARS] for h in fused + notices] + [r["text"][:RERANK_CHARS] for r in hidden]
        scores = models.rerank(query + " " + " ".join(extra_words or []), texts)
        for h, sc in zip(fused + notices, scores):
            h.score = sc
        hidden_scores = scores[len(fused) + len(notices):]
        fused.sort(key=lambda h: h.score, reverse=True)
    else:
        hidden_scores = [0.0] * len(hidden)
    hits = fused[:k]
    # an explicitly cited regulation or paragraph is always kept as evidence
    exact = [h for h in lists.get("locator", [])[:2] if sub_ref and re.search(rf"\({sub_ref}\) [A-Z]", h.text)] or lists.get("locator", [])[:1]
    for h in exact:
        if h.chunk_id not in {x.chunk_id for x in hits}:
            h.sources = h.sources or ["locator"]
            hits = hits[:k - 1] + [h] if len(hits) >= k else hits + [h]
    floor = hits[min(2, len(hits) - 1)].score if hits else float("inf")
    # Unprompted notices only warn of a version that is still to come (pending), and only when clearly relevant;
    # superseded or withdrawn versions are reported only when the question names the source (below)
    # a pending version of a document already among the hits only needs to be relevant, not as strong as the hits
    hit_assets = {h.asset_id for h in hits}
    notices = sorted([h for h in notices if h.lifecycle_status == "PENDING_EFFECTIVE" and h.score >= NOTICE_MIN
                      and (h.score >= floor or h.asset_id in hit_assets)],
                     key=lambda h: h.score, reverse=True)[:2] if use_rerank else []
    # prefer the clauses that actually change (revision table) of a pending version already flagged
    if use_rerank and notices:
        changed = [h for h in changed_clauses(conn, list({h.asset_id for h in notices}), visible, d)
                   if h.chunk_id not in {f.chunk_id for f in forced}]
        if changed:
            for h, sc in zip(changed, models.rerank(query + " " + " ".join(extra_words or []), [h.text[:RERANK_CHARS] for h in changed])):
                h.score = sc
            best = sorted([h for h in changed if h.score >= NOTICE_MIN], key=lambda h: h.score, reverse=True)[:2]
            if best:
                notices = best
    # a source the question names is always reported when it is not in force; its changed clauses come along
    for h in named_notices[:1] + forced:
        if h.chunk_id not in {n.chunk_id for n in notices}:
            notices.append(h)
    notices = notices[:5]
    outside = len({r["version_id"] for r, sc in zip(hidden, hidden_scores) if sc >= floor}) if use_rerank else 0
    return Result(hits, notices, outside, terms, words)


def changed_clauses(conn, refs: list[str], visible: list[str], d: date) -> list[Hit]:
    """Clauses listed in the revision table of a named source's newer version (pending or recently effective)."""
    cols = ", ".join(f"c.{c.strip()}" for c in COLS.split(","))
    rows = conn.execute(
        f"SELECT {cols} FROM chunk c JOIN asset_version v USING (version_id), jsonb_array_elements(v.revision_table) r"
        " WHERE c.asset_id = ANY(%s) AND c.classification = ANY(%s) AND r->>'clause' = c.clause_no"
        " AND v.licence_review_status = 'APPROVED' AND v.ai_use_permitted <> 'NO'"
        " AND v.effective_date > %s ORDER BY c.chunk_id LIMIT 4", (refs, visible, d)).fetchall()
    return _rows_to_hits(rows)


def _interleave(fused: list[Hit]) -> list[Hit]:
    """Keep the RRF order but make sure internal clauses and external passages both reach the reranker."""
    ints = [h for h in fused if h.asset_id.startswith("INT-")]
    exts = [h for h in fused if not h.asset_id.startswith("INT-")]
    out = []
    for i in range(max(len(ints), len(exts))):
        out += ints[i:i + 1] + exts[i:i + 1]
    return out
