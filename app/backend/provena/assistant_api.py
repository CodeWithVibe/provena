"""Business-unit assistant API: ask, history, favourites, feedback, sources, terms, graph, policy updates, consultations.

Every endpoint applies the account's classification in the query; nothing outside the account's access is returned.
"""
import logging
import re
import tempfile
import uuid
from datetime import date, timedelta
from pathlib import Path

import yaml
from fastapi import APIRouter, Depends
from fastapi.responses import Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from . import answer, db, llm, sources, timeline
from .auth import Account, current_account, error, require_interface
from .workflow import write_log
from .config import ASSETS_DIR, EVALUATION_DIR, settings

router = APIRouter(prefix="/api/assistant")
assistant_only = require_interface("ASSISTANT")


class AskBody(BaseModel):
    question: str
    conversation_id: str | None = None
    mode: str = "CURRENT"          # version_mode
    as_of: date | None = None
    regions: list[str] = []


@router.post("/ask")
def ask(body: AskBody, account: Account = Depends(assistant_only)):
    q = body.question.strip()
    if not q or len(q) > 1000:
        raise error(422, "error.invalid_question")
    if body.mode not in ("CURRENT", "AS_OF", "COMPARE"):
        raise error(422, "error.invalid_question")
    d = body.as_of if body.mode == "AS_OF" and body.as_of else timeline.demo_date()
    with db.connect() as conn:
        cid = body.conversation_id
        prior = []
        if cid:
            owner = conn.execute("SELECT account_id FROM conversation WHERE conversation_id=%s", (cid,)).fetchone()
            if not owner or owner["account_id"] != account.account_id:
                raise error(404, "error.not_found")
            prior = [dict(r) for r in conn.execute(
                "SELECT intent, answer->>'reason' AS reason FROM qa_turn WHERE conversation_id=%s ORDER BY turn_id", (cid,))]
        try:
            out = (answer.ask(conn, q, account.visible_classifications, d, body.regions, body.mode, prior=prior)
                   if llm.configured() else answer.offline(q, d, body.regions, body.mode, prior))
        except llm.LLMUnavailable as e:
            raise error(503, str(e))
        if cid:
            conn.execute("UPDATE conversation SET updated_at=now() WHERE conversation_id=%s", (cid,))
        else:
            cid = "C-" + uuid.uuid4().hex[:10]
            conn.execute("INSERT INTO conversation (conversation_id, account_id, title) VALUES (%s,%s,%s)",
                         (cid, account.account_id, q[:80]))
        row = conn.execute(
            "INSERT INTO qa_turn (conversation_id, question, as_of, regions, version_mode, answer, refused, intent)"
            " VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING turn_id, created_at",
            (cid, q, d, body.regions, body.mode, Jsonb(out), out["refused"], out["intent"])).fetchone()
    return {"conversation_id": cid, "turn_id": row["turn_id"], "question": q, "starred": False, "feedback": None, **out}


@router.get("/conversations")
def conversations(account: Account = Depends(assistant_only)):
    with db.connect() as conn:
        return conn.execute("SELECT conversation_id, title, pinned, updated_at FROM conversation"
                            " WHERE account_id=%s AND hidden_at IS NULL ORDER BY pinned DESC, updated_at DESC LIMIT 100",
                            (account.account_id,)).fetchall()


class ConversationUpdate(BaseModel):
    title: str | None = None
    pinned: bool | None = None
    hidden: bool | None = None


@router.patch("/conversations/{cid}")
def update_conversation(cid: str, body: ConversationUpdate, account: Account = Depends(assistant_only)):
    """Rename, pin, or remove from the list. Removal only hides it: the record stays for audit."""
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM conversation WHERE conversation_id=%s AND account_id=%s AND hidden_at IS NULL",
                           (cid, account.account_id)).fetchone()
        if not row:
            raise error(404, "error.not_found")
        if body.title is not None:
            title = body.title.strip()[:80]
            if not title:
                raise error(422, "error.invalid_question")
            conn.execute("UPDATE conversation SET title=%s WHERE conversation_id=%s", (title, cid))
        if body.pinned is not None:
            conn.execute("UPDATE conversation SET pinned=%s WHERE conversation_id=%s", (body.pinned, cid))
        if body.hidden:
            conn.execute("UPDATE conversation SET hidden_at=now() WHERE conversation_id=%s", (cid,))
            write_log(conn, account, "HIDE_CONVERSATION", "conversation", cid, before={"title": row["title"]})
    return {"ok": True}


def _turns(conn, where: str, args: tuple) -> list[dict]:
    rows = conn.execute(
        "SELECT t.turn_id, t.conversation_id, t.question, t.answer, t.starred, t.feedback, t.created_at"
        f" FROM qa_turn t JOIN conversation c USING (conversation_id) WHERE {where} ORDER BY t.turn_id", args).fetchall()
    return [{"turn_id": r["turn_id"], "conversation_id": r["conversation_id"], "question": r["question"],
             "starred": r["starred"], "feedback": r["feedback"], "created_at": r["created_at"], **r["answer"]} for r in rows]


@router.get("/conversations/{cid}")
def conversation(cid: str, account: Account = Depends(assistant_only)):
    with db.connect() as conn:
        turns = _turns(conn, "c.conversation_id=%s AND c.account_id=%s AND c.hidden_at IS NULL", (cid, account.account_id))
    if not turns:
        raise error(404, "error.not_found")
    return {"conversation_id": cid, "turns": turns}


@router.get("/favourites")
def favourites(account: Account = Depends(assistant_only)):
    with db.connect() as conn:
        return _turns(conn, "c.account_id=%s AND t.starred AND c.hidden_at IS NULL", (account.account_id,))[::-1]


class TurnUpdate(BaseModel):
    starred: bool | None = None
    feedback: str | None = None
    note: str | None = None          # optional reason for "wrong" (feeds the knowledge-gap view)


@router.patch("/turns/{turn_id}")
def update_turn(turn_id: int, body: TurnUpdate, account: Account = Depends(assistant_only)):
    if body.feedback not in (None, "", "USEFUL", "WRONG"):            # "" clears the feedback
        raise error(422, "error.not_found")
    with db.connect() as conn:
        row = conn.execute("SELECT c.account_id FROM qa_turn t JOIN conversation c USING (conversation_id)"
                           " WHERE turn_id=%s", (turn_id,)).fetchone()
        if not row or row["account_id"] != account.account_id:
            raise error(404, "error.not_found")
        if body.starred is not None:
            conn.execute("UPDATE qa_turn SET starred=%s WHERE turn_id=%s", (body.starred, turn_id))
        if body.feedback is not None:
            conn.execute("UPDATE qa_turn SET feedback=%s, feedback_note=NULL WHERE turn_id=%s", (body.feedback or None, turn_id))
        if body.note is not None:
            conn.execute("UPDATE qa_turn SET feedback_note=%s WHERE turn_id=%s", (body.note.strip()[:1000] or None, turn_id))
    return {"ok": True}


@router.get("/common-questions")
def common_questions(account: Account = Depends(assistant_only)):
    data = yaml.safe_load((EVALUATION_DIR / "common_questions.yaml").read_text(encoding="utf-8"))
    return data["questions"]


# Sources ----------------------------------------------------------------------
def _visible_version(conn, version_id: str, account: Account) -> dict:
    v = conn.execute("SELECT v.*, a.owner_dept, a.steward_dept FROM asset_version v JOIN asset a USING (asset_id)"
                     " WHERE version_id=%s AND classification = ANY(%s)",
                     (version_id, account.visible_classifications)).fetchone()
    if not v:
        raise error(404, "error.not_found")
    return v


def source_path(v: dict) -> Path:
    folder = sources.INTERNAL_DIR / "pdf" if v["asset_id"].startswith("INT-") else sources.ORIGINALS_DIR
    return folder / v["ext"].get("file", "-")


@router.get("/sources/{version_id}")
def source_meta(version_id: str, account: Account = Depends(current_account)):
    with db.connect() as conn:
        v = _visible_version(conn, version_id, account)
        clauses = conn.execute("SELECT clause_no, page, bbox, change_marker, linked_terms FROM clause"
                               " WHERE version_id=%s ORDER BY page, clause_no", (version_id,)).fetchall()
    v = {k: (x.isoformat() if isinstance(x, date) else x) for k, x in v.items()}
    v["has_file"] = source_path(v).exists()
    return {"version": v, "clauses": clauses}


@router.get("/sources/{version_id}/page/{page}")
def source_page(version_id: str, page: int, account: Account = Depends(current_account)):
    """One page of the original as a small PDF. The whole document is never sent."""
    import fitz
    with db.connect() as conn:
        v = _visible_version(conn, version_id, account)
    path = source_path(v)
    if not path.exists():
        raise error(404, "error.not_found")
    with fitz.open(path) as doc:
        if not 1 <= page <= doc.page_count:
            raise error(404, "error.not_found")
        out = fitz.open()
        out.insert_pdf(doc, from_page=page - 1, to_page=page - 1)
        data = out.tobytes()
        pages = doc.page_count
    return Response(data, media_type="application/pdf", headers={"X-Page-Count": str(pages)})


def describe_ref(conn, ref: str | None, visible: list[str]) -> dict | None:
    """A reference such as INT-CDD-PRO@3.1#3.2 or EXT-US-CFR-1010-230#(e), as a document name the user can read.
    None when the document is outside the account's access."""
    if not ref:
        return None
    doc, _, loc = ref.partition("#")
    asset, _, ver = doc.partition("@")
    v = conn.execute(
        "SELECT version_id, asset_id, title_en, title_zh, version_number FROM asset_version"
        " WHERE asset_id=%s AND classification = ANY(%s) AND (%s = '' OR version_number=%s)"
        " ORDER BY (lifecycle_status='EFFECTIVE') DESC, effective_date DESC LIMIT 1",
        (asset, visible, ver, ver)).fetchone()
    if not v:
        return None
    return {**v, "clause_no": loc or None, "internal": asset.startswith("INT-")}


def _clause_cite(conn, version_id: str, clause_no: str, visible: list[str]) -> dict | None:
    row = conn.execute(
        "SELECT k.chunk_id, k.text, k.page, k.bbox, k.clause_no, v.*, a.owner_dept, a.asset_type FROM chunk k"
        " JOIN asset_version v USING (version_id) JOIN asset a ON a.asset_id = v.asset_id"
        " WHERE k.version_id=%s AND (k.clause_no=%s OR k.clause_no LIKE %s) AND v.classification = ANY(%s)"
        " ORDER BY (k.clause_no=%s) DESC, k.chunk_id LIMIT 1",
        (version_id, clause_no, clause_no + " %", visible, clause_no)).fetchone()
    if not row:
        return None
    return {"ref": "", "chunk_id": row["chunk_id"], "version_id": version_id, "asset_id": row["asset_id"],
            "title_en": row["title_en"], "title_zh": row["title_zh"], "version_number": row["version_number"],
            "clause_no": row["clause_no"], "page": row["page"], "bbox": row["bbox"], "text": row["text"],
            "classification": row["classification"], "lifecycle_status": row["lifecycle_status"], "region": row["region"],
            "source_type": row["source_type"], "asset_type": row["asset_type"],
            "effective_date": row["effective_date"].isoformat() if row["effective_date"] else None,
            "supersedes": row["supersedes"], "owner_dept": row["owner_dept"], "issuing_body": row["issuing_body"],
            "last_review_date": row["last_review_date"].isoformat() if row["last_review_date"] else None,
            "score": 0, "extras": answer.extras(conn, row.get("ext"))}


@router.get("/sources/{version_id}/clauses/{clause_no}")
def source_clause(version_id: str, clause_no: str, account: Account = Depends(current_account)):
    """One clause shown like a citation, for jumps from terms, the graph and policy updates."""
    with db.connect() as conn:
        c = _clause_cite(conn, version_id, clause_no, account.visible_classifications)
    if not c:
        raise error(404, "error.not_found")
    return c


# Terms and graph ----------------------------------------------------------------
def _neo4j(query: str, **params):
    from neo4j import GraphDatabase
    st = settings()
    with GraphDatabase.driver(st.neo4j_uri, auth=(st.neo4j_user, st.neo4j_password)) as drv:
        return drv.execute_query(query, **params).records


def _labels() -> dict:
    onto = yaml.safe_load((ASSETS_DIR / "ontology.yaml").read_text(encoding="utf-8"))
    # REQUIRES -> "Requires", PART_OF -> "Part of"; class names in CamelCase -> "Due Diligence Measure"
    en = lambda code: code.replace("_", " ").capitalize() if code.isupper() else re.sub(r"(?<!^)(?=[A-Z])", " ", code)
    return {"classes": {k: {"en": en(k), "zh": v["zh"]} for k, v in onto["classes"].items()},
            "relationships": {k: {"en": en(k), "zh": v["zh"]} for k, v in onto["relationships"].items()}}


@router.get("/terms/{term_id}")
def term(term_id: str, account: Account = Depends(current_account)):
    visible = account.visible_classifications
    with db.connect() as conn:
        t = conn.execute("SELECT * FROM term WHERE term_id=%s", (term_id,)).fetchone()
        if not t:
            raise error(404, "error.not_found")
        variants = conn.execute("SELECT term_id, name_en, name_zh, region, definition_en, definition_zh FROM term"
                                " WHERE term_id = ANY(%s) ORDER BY term_id",
                                ([f"{term_id}_{r}" for r in ("US", "UK", "HK")],)).fetchall()   # regional variants only
        source = describe_ref(conn, t["source_clause"], visible)
        # Related clauses: current internal clauses that mention the term (reviewed links), at most two
        clauses = conn.execute(
            "SELECT c.version_id, c.clause_no, v.title_en, v.title_zh, v.version_number FROM clause c"
            " JOIN asset_version v USING (version_id) WHERE %s = ANY(c.linked_terms) AND v.lifecycle_status='EFFECTIVE'"
            " AND v.classification = ANY(%s) AND v.version_id || '#' || c.clause_no <> coalesce(%s, '')"
            " ORDER BY cardinality(c.linked_terms), v.asset_id, c.clause_no LIMIT 2",
            (term_id, visible, t["source_clause"])).fetchall()
        # Standard term: the group term a regional or local term maps to (empty = this term is the standard)
        standard = conn.execute("SELECT term_id, name_en, name_zh FROM term WHERE term_id=%s",
                                (t["standard_term"] or term_id,)).fetchone()
    labels = _labels()["relationships"]
    terms = [{"term_id": r["id"].removeprefix("TERM:"), "name_en": r["en"], "name_zh": r["zh"],
              "rel": r["rel"], "rel_label": labels.get(r["rel"])} for r in _neo4j(
        "MATCH (a:Entity {entity_id: $id})-[r]-(b:Entity {type: 'Term'}) WHERE r.basis IS NOT NULL AND type(r) <> 'VARIANT_OF' "  # variants have their own section
        "RETURN DISTINCT b.entity_id AS id, b.name_en AS en, b.name_zh AS zh, type(r) AS rel ORDER BY id LIMIT 3",
        id=f"TERM:{term_id}")]
    related = [{"kind": "clause", **c} for c in clauses] + [{"kind": "term", **x} for x in terms]
    return {**t, "variants": variants, "source": source, "related": related[:3], "standard": standard}


CURATED_FIRST = {"REQUIRES": 0, "PART_OF": 1, "HAS_PART": 1, "DEFINED_IN": 2, "BASED_ON": 3}


@router.get("/graph")
def graph(focus: str, account: Account = Depends(current_account)):
    """One-hop neighbourhood of a term or clause node, at most eight neighbours, reviewed relationships first.
    Nodes outside the account's access are dropped. Each relationship carries its basis as a readable document name."""
    visible = account.visible_classifications
    recs = _neo4j(
        "MATCH (f:Entity {entity_id: $id}) OPTIONAL MATCH (f)-[r]-(n:Entity) "
        "WHERE (n.classification IS NULL OR n.classification IN $visible) AND type(r) <> 'INSTANCE_OF' "
        "AND NOT (f.type = 'Term' AND type(r) = 'MENTIONS') "
        "RETURN f, type(r) AS rel, startNode(r) = f AS out, properties(r) AS props, n LIMIT 60",
        id=focus, visible=visible)
    if not recs:
        raise error(404, "error.not_found")
    f = dict(recs[0]["f"])
    nodes, edges = {f["entity_id"]: f}, []
    for r in recs:
        if r["n"] is None:
            continue
        n = dict(r["n"])
        a, b = (f["entity_id"], n["entity_id"]) if r["out"] else (n["entity_id"], f["entity_id"])
        props = r["props"] or {}
        edges.append({"from": a, "to": b, "rel": r["rel"], "other": n, "basis_ref": props.get("basis"),
                      "locator": props.get("locator"), "curated": r["rel"] != "MENTIONS"})
    edges.sort(key=lambda e: (not e["curated"], CURATED_FIRST.get(e["rel"], 9), e["other"]["entity_id"]))
    kept, seen = [], set()
    for e in edges:
        oid = e["other"]["entity_id"]
        if oid in seen or len(seen) >= 8:
            continue
        seen.add(oid)
        nodes[oid] = e.pop("other")
        kept.append(e)
    with db.connect() as conn:
        for n in nodes.values():                        # clause and version nodes get the document name
            if n["type"] in ("Clause", "Version"):
                d = describe_ref(conn, n["entity_id"], visible)
                if d:
                    n.update(title_en=d["title_en"], title_zh=d["title_zh"], version_number=d["version_number"],
                             version_id=d["version_id"])
        for e in kept:
            # Basis: reviewed relationships carry a clause; DEFINED_IN and BASED_ON point at it; MENTIONS is the clause itself
            ref = e.pop("basis_ref") or (e["to"] if e["rel"] in ("DEFINED_IN", "MENTIONS") and "#" in e["to"]
                                          else e["from"] if "#" in e["from"] else None)
            if not ref and e["rel"] in ("DEFINED_IN", "BASED_ON") and e["locator"]:
                ref = f"{e['to']}#{e['locator']}"
            e["basis"] = describe_ref(conn, ref, visible) if ref else None
    reviewed = None                        # the graph around a term is reviewed with the term
    if focus.startswith("TERM:"):
        with db.connect() as conn:
            r = conn.execute("SELECT last_reviewed FROM term WHERE term_id=%s", (focus[5:],)).fetchone()
            reviewed = r["last_reviewed"].isoformat() if r and r["last_reviewed"] else None
    return {"focus": focus, "nodes": list(nodes.values()), "edges": kept, "labels": _labels(), "reviewed": reviewed}


@router.get("/graph/concepts")
def concept_graph(account: Account = Depends(current_account)):
    """All glossary terms and curated concept relationships, for the full-screen 3D view."""
    nodes = [dict(r["t"]) for r in _neo4j("MATCH (t:Entity {type: 'Term'}) RETURN t")]
    with db.connect() as conn:
        edges = [{"from": r["a"], "to": r["b"], "rel": r["rel"],
                  "basis": describe_ref(conn, r["basis"], account.visible_classifications)} for r in _neo4j(
            "MATCH (a:Entity {type: 'Term'})-[r]->(b:Entity {type: 'Term'}) "
            "RETURN a.entity_id AS a, b.entity_id AS b, type(r) AS rel, r.basis AS basis")]
    return {"nodes": nodes, "edges": edges, "labels": _labels()}


# Policy updates ------------------------------------------------------------------
@router.get("/policy-updates")
def policy_updates(account: Account = Depends(assistant_only)):
    """Versions that took effect in the last 120 days, will take effect, or were withdrawn or expired recently."""
    today = timeline.demo_date()
    since = today - timedelta(days=120)
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT v.version_id, v.asset_id, v.title_en, v.title_zh, v.version_number, a.asset_type, v.region,"
            " v.classification, v.source_type, v.lifecycle_status, v.effective_date, v.expiry_date, v.withdrawal_date,"
            " v.withdrawal_reason, v.supersedes, v.revision_table, a.owner_dept FROM asset_version v JOIN asset a USING (asset_id)"
            " WHERE v.classification = ANY(%(vis)s) AND v.source_type = 'INTERNAL' AND ("
            " (v.lifecycle_status IN ('EFFECTIVE','PENDING_EFFECTIVE') AND v.effective_date >= %(since)s)"
            " OR (v.withdrawal_date >= %(since)s) OR (v.expiry_date >= %(since)s AND v.expiry_date < %(today)s))"
            " ORDER BY coalesce(v.withdrawal_date, v.expiry_date, v.effective_date) DESC",
            {"vis": account.visible_classifications, "since": since, "today": today}).fetchall()
        turns = _turns(conn, "c.account_id=%s", (account.account_id,))
    out = []
    for r in rows:
        kind = ("WITHDRAWN" if r["withdrawal_date"] else "EXPIRED" if r["expiry_date"] and r["expiry_date"] < today
                else r["lifecycle_status"])
        changes = []
        for c in (r["revision_table"] or []):
            changes.append({"clause_no": c["clause"], "change": c["change"], "summary_en": c.get("summary", ""),
                            "summary_zh": c.get("summary_zh", "")})
        related = [{"turn_id": t["turn_id"], "conversation_id": t["conversation_id"], "question": t["question"]}
                   for t in turns if any(e["asset_id"] == r["asset_id"] and e["version_id"] != r["version_id"]
                                         for e in t.get("evidence", []))]
        out.append({**{k: (v.isoformat() if isinstance(v, date) else v) for k, v in r.items() if k != "revision_table"},
                    "update_kind": kind, "changes": changes, "related_questions": related})
    return out


@router.get("/policy-updates/{version_id}/changes")
def policy_changes(version_id: str, account: Account = Depends(assistant_only)):
    """Each changed clause of a version beside the same clause in the version it supersedes."""
    visible = account.visible_classifications
    with db.connect() as conn:
        v = _visible_version(conn, version_id, account)
        old_vid = v["supersedes"]
        out = []
        for c in (v["revision_table"] or []):
            new = _clause_cite(conn, version_id, c["clause"], visible)
            old = _clause_cite(conn, old_vid, c["clause"], visible) if old_vid else None
            terms = conn.execute(
                "SELECT t.term_id, t.name_en, t.name_zh FROM clause k JOIN term t ON t.term_id = ANY(k.linked_terms)"
                " WHERE k.version_id=%s AND k.clause_no=%s ORDER BY t.term_id", (version_id, c["clause"])).fetchall()
            out.append({"clause_no": c["clause"], "change": c["change"], "summary_en": c.get("summary", ""),
                        "summary_zh": c.get("summary_zh", ""), "new": new, "old": old, "terms": terms})
    return {"version_id": version_id, "supersedes": old_vid, "asset_id": v["asset_id"], "changes": out}


# Client errors ---------------------------------------------------------------------
class ClientError(BaseModel):
    message: str
    stack: str = ""
    url: str = ""


_client_log = logging.getLogger("provena.client")


@router.post("/client-errors", status_code=204)
def client_error(body: ClientError, account: Account = Depends(assistant_only)):
    """A display error in the browser, kept in the server log (and a local file) so it can be fixed."""
    line = f"{account.account_id} {body.url[:200]} {body.message[:500]} | {body.stack[:2000]}"
    _client_log.warning(line)
    with open(Path(tempfile.gettempdir()) / "provena-client-errors.log", "a", encoding="utf-8") as fh:
        fh.write(f"{date.today().isoformat()} {line}\n")


# Consultations -------------------------------------------------------------------
class ConsultBody(BaseModel):
    type: str
    question: str
    related: dict = {}
    submit: bool = True


ROUTING = {"POLICY_QUERY": "RC_FCC", "TERM_FEEDBACK": "RC_KM", "GRAPH_FEEDBACK": "RC_KM"}


@router.post("/consultations", status_code=201)
def create_consultation(body: ConsultBody, account: Account = Depends(assistant_only)):
    if body.type not in ROUTING or not body.question.strip():
        raise error(422, "error.reason_required")
    with db.connect() as conn:
        n = conn.execute("SELECT coalesce(max(substr(consultation_id, 3)::int), 0) AS n FROM consultation").fetchone()["n"] + 1
        cid = f"Q-{n:04d}"
        conn.execute("INSERT INTO consultation (consultation_id, type, status, created_by, handler_dept, question, related)"
                     " VALUES (%s,%s,%s,%s,%s,%s,%s)",
                     (cid, body.type, "SUBMITTED" if body.submit else "DRAFT", account.account_id,
                      ROUTING[body.type], body.question.strip()[:2000], Jsonb(body.related)))
    return {"consultation_id": cid}


@router.get("/consultations")
def my_consultations(account: Account = Depends(assistant_only)):
    with db.connect() as conn:
        return conn.execute("SELECT * FROM consultation WHERE created_by=%s ORDER BY created_at DESC",
                            (account.account_id,)).fetchall()


class ConsultAction(BaseModel):
    action: str                      # edit | submit | withdraw | delete
    question: str | None = None


@router.patch("/consultations/{qid}")
def consultation_action(qid: str, body: ConsultAction, account: Account = Depends(assistant_only)):
    """Drafts can be edited, submitted or deleted; a submitted query not yet handled can be withdrawn to a draft.
    Answered or closed queries cannot be changed."""
    with db.connect() as conn:
        c = conn.execute("SELECT * FROM consultation WHERE consultation_id=%s AND created_by=%s",
                         (qid, account.account_id)).fetchone()
        if not c:
            raise error(404, "error.not_found")
        allowed = {"DRAFT": {"edit", "submit", "delete"}, "SUBMITTED": {"withdraw"}}.get(c["status"], set())
        if body.action not in allowed:
            raise error(409, "error.invalid_transition")
        if body.action == "edit":
            q = (body.question or "").strip()
            if not q:
                raise error(422, "error.reason_required")
            conn.execute("UPDATE consultation SET question=%s, updated_at=now() WHERE consultation_id=%s", (q[:2000], qid))
        elif body.action == "delete":
            conn.execute("DELETE FROM consultation WHERE consultation_id=%s", (qid,))
        else:
            status = "SUBMITTED" if body.action == "submit" else "DRAFT"
            conn.execute("UPDATE consultation SET status=%s, updated_at=now() WHERE consultation_id=%s", (status, qid))
        write_log(conn, account, "UPDATE_CONSULTATION", "consultation", qid,
                  before={"status": c["status"]}, after={"action": body.action})
    return {"ok": True}


def cite_markers(text: str) -> list[str]:
    return re.findall(r"\[(S?\d+)\]", text)


class UsageEvent(BaseModel):
    kind: str
    turn_id: int | None = None


@router.post("/events", status_code=204)
def usage_event(body: UsageEvent, account: Account = Depends(assistant_only)):
    """Lightweight usage signal for the adoption funnel (e.g. a source opened). No content is stored."""
    from . import knowledge
    if body.kind in knowledge.enum_values("usage_event_kind"):
        with db.connect() as conn:
            conn.execute("INSERT INTO usage_event (account_id, kind, turn_id) VALUES (%s,%s,%s)",
                         (account.account_id, body.kind, body.turn_id))
    return Response(status_code=204)
