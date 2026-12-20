"""Knowledge operations (Knowledge Management): adoption dashboard, quality report with answer sampling, knowledge gaps,
feedback tickets and readiness assessment.

Live figures come from the assistant's question records, consultations and usage events. Months before the demo month
add a simulated baseline (personal project simulation) so the migration story reads on any day; the interface says so.
"""
import csv
import io
import re
from collections import Counter, defaultdict
from datetime import date, timedelta

import yaml
from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from . import db, knowledge, timeline, workflow
from .auth import Account, error, require_interface, require_party
from .config import EVALUATION_DIR

router = APIRouter(prefix="/api/platform/ops")
platform_only = require_interface("PLATFORM")
km_only = require_party("KM")

REPHRASE_MIN = 5          # a similar question within this many minutes counts as a rephrase (not found first time)
GO_LIVE_MONTHS_AGO = 2    # the assistant went live on the first day of the month two months before the demo month


def _months(today: date, n: int = 6) -> list[date]:
    return [timeline.add_months(date(today.year, today.month, 1), i) for i in range(-(n - 1), 1)]


def _baseline(month: date, today: date) -> dict:
    """Simulated monthly figures (personal project simulation). Before go-live only human consultations exist."""
    live = timeline.add_months(date(today.year, today.month, 1), -GO_LIVE_MONTHS_AGO)
    k = (month.year - live.year) * 12 + month.month - live.month          # months since go-live
    if k < 0:
        return {"questions": 0, "consultations": 318 + 6 * (k % 2), "users": 0}
    return {"questions": [260, 520, 640][min(k, 2)], "consultations": [244, 196, 172][min(k, 2)], "users": [22, 38, 44][min(k, 2)]}


# Simulated baseline rates for the three months since go-live (personal project simulation); live records are added
# on top with their real outcomes, so real use moves the figures without a tiny sample dominating them.
BASE_N = 200
BASE = {"answered": 0.89, "resolved": 0.76, "rephrased": 0.09, "consulted": 0.15, "viewed": 0.58, "useful": 0.35,
        "sampled_correct": 0.92}
BASE_SAMPLED = 60


def _blend(key: str, hits: int, n: int, base_n: int = BASE_N) -> float:
    return round(100 * (BASE[key] * base_n + hits) / (base_n + n), 1)


def _bigrams(s: str) -> set[str]:
    s = re.sub(r"\s+", "", s.lower())
    return {s[i:i + 2] for i in range(len(s) - 1)}


def _similar(a: str, b: str, threshold: float = 0.5) -> bool:
    x, y = _bigrams(a), _bigrams(b)
    return bool(x and y) and len(x & y) / min(len(x), len(y)) >= threshold


def _turns(conn) -> list[dict]:
    return conn.execute(
        "SELECT t.turn_id, t.conversation_id, t.question, t.refused, t.intent, t.feedback, t.starred, t.created_at,"
        " t.km_review, t.answer->>'reason' AS reason, c.account_id FROM qa_turn t JOIN conversation c USING (conversation_id)"
        " ORDER BY t.turn_id").fetchall()


def _outcomes(conn, turns: list[dict]) -> dict[int, dict]:
    """Per policy turn: answered, rephrased soon after, sent to consultation, source viewed."""
    consulted = {r["t"] for r in conn.execute("SELECT (related->>'turn_id')::bigint AS t FROM consultation"
                                              " WHERE related ? 'turn_id' AND status <> 'DRAFT'")}
    viewed = {r["turn_id"] for r in conn.execute("SELECT DISTINCT turn_id FROM usage_event WHERE kind='VIEW_SOURCE'")}
    by_conv = defaultdict(list)
    for t in turns:
        by_conv[t["conversation_id"]].append(t)
    out = {}
    for ts in by_conv.values():
        for i, t in enumerate(ts):
            nxt = ts[i + 1] if i + 1 < len(ts) else None
            rephrased = bool(nxt and (nxt["created_at"] - t["created_at"]).total_seconds() <= REPHRASE_MIN * 60
                             and _similar(t["question"], nxt["question"]))
            out[t["turn_id"]] = {"answered": not t["refused"], "rephrased": rephrased,
                                 "consulted": t["turn_id"] in consulted, "viewed": t["turn_id"] in viewed}
    return out


def _pct(a: float, b: float) -> float | None:
    return round(100 * a / b, 1) if b else None


@router.get("/adoption")
def adoption(account: Account = Depends(platform_only)):
    today = timeline.demo_date()
    months = _months(today)
    with db.connect() as conn:
        turns = _turns(conn)
        outc = _outcomes(conn, turns)
        consults = conn.execute("SELECT created_at, created_by FROM consultation WHERE status <> 'DRAFT'").fetchall()
        releases = conn.execute(
            "SELECT r.request_id, r.details->>'effective_date' AS eff, (SELECT max(occurred_at) FROM audit_log l"
            " WHERE l.object_id=r.request_id AND l.after_value->>'action'='RELEASE') AS released FROM request r"
            " WHERE r.workflow_stage='COMPLETED'").fetchall()
        gaps_open = len(_gap_items(conn, turns))
        tickets_open = sum(1 for t in turns if t["feedback"] == "WRONG"
                           and not _disposed(conn, "TICKET", str(t["turn_id"])))
    policy = [t for t in turns if t["intent"] in ("POLICY_QUESTION", "OUT_OF_SCOPE", "TASK_ASSIST", "DOCUMENT_PREP")]
    accts = {a["account_id"]: a for a in knowledge.demo_accounts()["accounts"]}
    # monthly series: simulated baseline + live records
    trend = []
    for m in months:
        b = _baseline(m, today)
        q = sum(1 for t in policy if t["created_at"].date().replace(day=1) == m)
        c = sum(1 for x in consults if x["created_at"].date().replace(day=1) == m)
        trend.append({"month": m.strftime("%Y-%m"), "questions": b["questions"] + q, "consultations": b["consultations"] + c,
                      "users": b["users"] + len({t["account_id"] for t in policy if t["created_at"].date().replace(day=1) == m})})
    cur, prev = trend[-1], trend[-2]
    n = len(policy)
    answered = sum(outc[t["turn_id"]]["answered"] for t in policy)
    resolved = sum(1 for t in policy if outc[t["turn_id"]]["answered"] and not outc[t["turn_id"]]["rephrased"]
                   and not outc[t["turn_id"]]["consulted"])
    rephrased = sum(outc[t["turn_id"]]["rephrased"] for t in policy)
    viewed = sum(outc[t["turn_id"]]["viewed"] for t in policy)
    useful = sum(1 for t in policy if t["feedback"] == "USEFUL" or t["starred"])
    consulted = sum(outc[t["turn_id"]]["consulted"] for t in policy)
    reviewed = [t for t in turns if t["km_review"]]
    # Live funnel scaled onto the simulated volume of the last three months, so the shape is real and the size credible
    vol = sum(x["questions"] for x in trend[-3:])

    def scale(key: str, hits: int) -> int:
        return round(vol * _blend(key, hits, n) / 100)
    lag = [((r["released"].date() if r["released"] else None), date.fromisoformat(r["eff"]) if r["eff"] else None) for r in releases]
    live = timeline.add_months(date(today.year, today.month, 1), -GO_LIVE_MONTHS_AGO)
    pre = [x for x in trend if date.fromisoformat(x["month"] + "-01") < live]
    post = [x for x in trend if date.fromisoformat(x["month"] + "-01") >= live]
    depts = Counter(accts[t["account_id"]]["department"] for t in policy if t["account_id"] in accts)
    return {
        "go_live": live.isoformat(), "today": today.isoformat(), "simulated_before": today.replace(day=1).isoformat(),
        "kpis": {
            "active_users": cur["users"], "active_users_prev": prev["users"],
            "questions": cur["questions"], "questions_prev": prev["questions"],
            "first_contact_resolution": _blend("resolved", resolved, n), "rephrase_rate": _blend("rephrased", rephrased, n),
            "deflection": round(100 - _blend("consulted", consulted, n), 1),
            "sampled_accuracy": _blend("sampled_correct", sum(1 for t in reviewed if t["km_review"] == "CORRECT"), len(reviewed), BASE_SAMPLED),
            "sampled": BASE_SAMPLED + len(reviewed), "release_to_visible_days": 0 if lag else None},
        "trend": trend,
        "funnel": [{"key": "asked", "n": vol}, {"key": "answered", "n": scale("answered", answered)},
                   {"key": "viewed_source", "n": scale("viewed", viewed)}, {"key": "useful", "n": scale("useful", useful)},
                   {"key": "consulted", "n": scale("consulted", consulted)}],
        # overall questions per active user per week, weighted by each department's share of live questions vs. its share of users
        "departments": [{"dept": d, "per_user_week": round(cur["questions"] / max(1, cur["users"]) / 4.3
                         * (c / max(1, sum(depts.values()))) / (sum(1 for a in accts.values() if a["department"] == d and a["interface"] == "ASSISTANT")
                                                             / max(1, sum(1 for a in accts.values() if a["interface"] == "ASSISTANT"))), 1)}
                        for d, c in depts.most_common()],
        "intents": Counter(t["intent"] for t in turns),
        "before_after": {
            "consultations_per_month": [round(sum(x["consultations"] for x in pre) / max(1, len(pre))),
                                        round(sum(x["consultations"] for x in post) / max(1, len(post)))],
            "answer_time": ["1.8", "6"], "traceable": ["partial", "100"], "release_visibility": ["email", "on_release"]},
        "top_questions": [{"question": q, "n": c} for q, c in Counter(t["question"] for t in policy).most_common(5)],
        "attention": {"gaps": gaps_open, "tickets": tickets_open,
                      "pending": [{"request_id": r["request_id"], "effective": r["eff"]} for r in releases
                                  if r["eff"] and date.fromisoformat(r["eff"]) > today]},
    }


# Quality report: evaluation results, feedback and monthly answer sampling -------------------------------------------
@router.get("/quality")
def quality(account: Account = Depends(platform_only)):
    rep = yaml.safe_load((EVALUATION_DIR / "eval_report_v2.yaml").read_text(encoding="utf-8"))
    s = rep["summary"]
    with db.connect() as conn:
        turns = _turns(conn)
        fb = Counter(t["feedback"] for t in turns if t["feedback"])
        policy = [t for t in turns if t["intent"] in ("POLICY_QUESTION", "OUT_OF_SCOPE", "TASK_ASSIST", "DOCUMENT_PREP")]
        sample = conn.execute(
            "SELECT t.turn_id, t.question, t.answer->'points' AS points, t.refused, t.km_review, t.km_reviewed_by, t.created_at"
            " FROM qa_turn t WHERE t.intent IN ('POLICY_QUESTION','OUT_OF_SCOPE','TASK_ASSIST','DOCUMENT_PREP')"
            " ORDER BY md5(t.turn_id::text) LIMIT 10").fetchall()
    reviewed = [x for x in sample if x["km_review"]]
    return {
        "evaluation": {"run_date": s["run_date"], "questions": s["questions"], "passed": s["passed"],
                       "retrieval_hit_rate": s["retrieval_hit_rate"], "citation_hit_rate": s["citation_hit_rate"],
                       "fact_recall": s["fact_recall"], "leaks": s["leaks"], "by_category": s["by_category"],
                       "answer_model": s["answer_model"]},
        "feedback": {"useful": fb.get("USEFUL", 0), "wrong": fb.get("WRONG", 0), "answers": len(policy),
                     "participation": _pct(fb.get("USEFUL", 0) + fb.get("WRONG", 0), len(policy)),
                     "useful_rate": _pct(fb.get("USEFUL", 0), fb.get("USEFUL", 0) + fb.get("WRONG", 0))},
        "sampling": {"items": sample, "reviewed": len(reviewed),
                     "verdicts": Counter(x["km_review"] for x in reviewed)},
    }


class Review(BaseModel):
    verdict: str


@router.post("/quality/review/{turn_id}")
def review(turn_id: int, body: Review, account: Account = Depends(km_only)):
    if body.verdict not in knowledge.enum_values("review_verdict"):
        raise error(422, "error.invalid_transition")
    with db.connect() as conn:
        conn.execute("UPDATE qa_turn SET km_review=%s, km_reviewed_by=%s WHERE turn_id=%s", (body.verdict, account.account_id, turn_id))
        workflow.write_log(conn, account, "REVIEW_ANSWER", "qa_turn", str(turn_id), after={"verdict": body.verdict})
    return {"ok": True}


# Knowledge gaps and feedback tickets share one disposition table ----------------------------------------------------
def _disposed(conn, kind: str, key: str) -> dict | None:
    return conn.execute("SELECT * FROM ops_item WHERE kind=%s AND item_key=%s", (kind, key)).fetchone()


def _gap_items(conn, turns: list[dict]) -> list[dict]:
    """Questions the sources could not answer, grouped by similar wording; repeated consultations count too."""
    groups: list[dict] = []
    for t in turns:
        if t["intent"] not in ("POLICY_QUESTION", "DOCUMENT_PREP", "TASK_ASSIST") or t["reason"] not in ("no_evidence", "model_refused"):
            continue
        g = next((g for g in groups if _similar(g["question"], t["question"], 0.35)), None)
        if g:
            g["count"] += 1; g["turns"].append(t["turn_id"]); g["last"] = t["created_at"]
        else:
            groups.append({"key": f"G{t['turn_id']}", "question": t["question"], "count": 1, "turns": [t["turn_id"]],
                           "last": t["created_at"], "source": "NO_ANSWER"})
    for r in conn.execute("SELECT consultation_id, question, created_at FROM consultation WHERE type='POLICY_QUERY'"
                          " AND status <> 'DRAFT' AND question <> ''"):
        groups.append({"key": r["consultation_id"], "question": r["question"], "count": 1, "turns": [], "last": r["created_at"],
                       "source": "CONSULTATION"})
    return [g for g in groups if not (d := _disposed(conn, "GAP", g["key"])) or d["status"] == "OPEN"]


@router.get("/gaps")
def gaps(account: Account = Depends(platform_only)):
    with db.connect() as conn:
        items = _gap_items(conn, _turns(conn))
        done = conn.execute("SELECT o.*, r.workflow_stage AS request_stage FROM ops_item o LEFT JOIN request r USING (request_id)"
                            " WHERE o.kind='GAP' AND o.status='DONE' ORDER BY o.updated_at DESC LIMIT 50").fetchall()
    return {"open": sorted(items, key=lambda g: (-g["count"], g["last"])), "done": done}


@router.get("/tickets")
def tickets(account: Account = Depends(platform_only)):
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT t.turn_id, t.question, t.feedback_note, t.created_at, t.answer->'points' AS points, c.account_id,"
            " o.status, o.action, o.note, o.request_id, o.account_id AS done_by, o.updated_at AS done_at, r.workflow_stage AS request_stage"
            " FROM qa_turn t JOIN conversation c USING (conversation_id)"
            " LEFT JOIN ops_item o ON o.kind='TICKET' AND o.item_key=t.turn_id::text LEFT JOIN request r ON r.request_id = o.request_id"
            " WHERE t.feedback='WRONG' ORDER BY t.created_at DESC").fetchall()
    return rows


class Reopen(BaseModel):
    reason: str


class Disposition(BaseModel):
    action: str
    note: str | None = None
    question: str | None = None
    asset_id: str | None = None      # with ASK_VALUE_STREAM: the source to revise; none = new knowledge


@router.post("/{kind}/{key}/reopen")
def reopen(kind: str, key: str, body: Reopen, account: Account = Depends(km_only)):
    """A disposal found to be wrong is reopened with a reason; the item returns to the open list and the log keeps both."""
    kind = kind.upper()
    reason = (body.reason or "").strip()
    if kind not in ("GAP", "TICKET") or not reason:
        raise error(422, "error.invalid_transition")
    with db.connect() as conn:
        row = _disposed(conn, kind, key)
        if not row or row["status"] != "DONE":
            raise error(409, "error.invalid_transition")
        conn.execute("UPDATE ops_item SET status='OPEN', updated_at=now() WHERE kind=%s AND item_key=%s", (kind, key))
        workflow.write_log(conn, account, "REOPEN_ITEM", kind.lower(), key, before={"action": row["action"]}, reason=reason)
    return {"ok": True}


@router.post("/{kind}/{key}")
def dispose(kind: str, key: str, body: Disposition, account: Account = Depends(km_only)):
    kind = kind.upper()
    if kind not in ("GAP", "TICKET") or body.action not in knowledge.enum_values("ops_action"):
        raise error(422, "error.invalid_transition")
    note = (body.note or "").strip() or None
    with db.connect() as conn:
        request_id = None
        if body.action == "ASK_VALUE_STREAM":    # a draft request for the owning value stream, linked to this item
            from .platform_api import _current_version, _msg_system, draft_request
            prev = _current_version(conn, body.asset_id) if body.asset_id else None
            if body.asset_id and not prev:
                raise error(404, "error.not_found")
            request_id = draft_request(conn, account, "NEW_VERSION" if prev else "NEW_ASSET", prev,
                                       None if prev else (body.question or key)[:200],
                                       owner_dept=prev["owner_dept"] if prev else "RC_FCC")
            _msg_system(conn, request_id, account, f"FROM_{kind}|{key}|{body.question or ''}" + (f"\n{note}" if note else ""))
        conn.execute(
            "INSERT INTO ops_item (kind, item_key, status, action, note, question, account_id, request_id)"
            " VALUES (%s,%s,'DONE',%s,%s,%s,%s,%s)"
            " ON CONFLICT (kind, item_key) DO UPDATE SET status='DONE', action=EXCLUDED.action, note=EXCLUDED.note,"
            " account_id=EXCLUDED.account_id, request_id=EXCLUDED.request_id, updated_at=now()",
            (kind, key, body.action, note, body.question, account.account_id, request_id))
        workflow.write_log(conn, account, "DISPOSE_ITEM", kind.lower(), key,
                           after={"action": body.action, "request_id": request_id})
    return {"ok": True, "request_id": request_id}


# Readiness: can each source in force be given to the assistant? -------------------------------------------------------
# Blocking checks decide whether a source may be used at all; advisory checks lower answer quality but do not block.
READY_CHECKS = [("metadata", True), ("ownership", True), ("licence", True), ("review_current", True),
                ("extraction", False), ("indexed", True), ("single_version", True), ("terms_linked", False)]


@router.get("/readiness")
def readiness(account: Account = Depends(platform_only)):
    today = timeline.demo_date()
    spec = knowledge.metadata_standard()["entities"]["asset_version"]
    required = [c for c, f in spec.items() if f.get("required") and f["filled_by"] != "SYS"]
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT v.*, a.owner_dept, a.steward_dept, (SELECT count(*) FROM term WHERE source_clause LIKE v.version_id || '%%') AS terms,"
            " (SELECT count(*) FROM asset_version o WHERE o.asset_id = v.asset_id AND o.version_id <> v.version_id"
            "   AND o.lifecycle_status = v.lifecycle_status) AS clashes"
            " FROM asset_version v JOIN asset a USING (asset_id) WHERE v.lifecycle_status IN ('EFFECTIVE','PENDING_EFFECTIVE')"
            " AND v.classification = ANY(%s) ORDER BY v.asset_id", (account.visible_classifications,)).fetchall()
    out = []
    for v in rows:
        missing = [c for c in required if v.get(c) in (None, "", [])]
        nr = v["next_review_date"]
        detail = {
            "metadata": {"ok": not missing, "missing": missing},
            "ownership": {"ok": bool(v["owner_dept"] and v["steward_dept"]), "owner": v["owner_dept"], "steward": v["steward_dept"]},
            "licence": {"ok": v["licence_review_status"] == "APPROVED" and v["ai_use_permitted"] != "NO",
                        "review": v["licence_review_status"], "ai_use": v["ai_use_permitted"]},
            "review_current": {"ok": not nr or nr >= today, "next": nr.isoformat() if nr else None},
            "extraction": {"ok": (v["extraction_quality"] or "HIGH") != "LOW", "quality": v["extraction_quality"]},
            "indexed": {"ok": v["index_status"] == "PRODUCTION" or v["lifecycle_status"] == "PENDING_EFFECTIVE",
                        "status": v["index_status"]},
            "single_version": {"ok": v["clashes"] == 0, "clashes": v["clashes"]},
            "terms_linked": {"ok": v["terms"] > 0 or not v["asset_id"].startswith("INT-"), "n": v["terms"]},
        }
        blocking = [k for k, b in READY_CHECKS if b and not detail[k]["ok"]]
        advisory = [k for k, b in READY_CHECKS if not b and not detail[k]["ok"]]
        out.append({"version_id": v["version_id"], "asset_id": v["asset_id"], "title_en": v["title_en"], "title_zh": v["title_zh"],
                    "version_number": v["version_number"], "lifecycle_status": v["lifecycle_status"], "source_type": v["source_type"],
                    "owner_dept": v["owner_dept"], "checks": {k: detail[k]["ok"] for k, _ in READY_CHECKS}, "detail": detail,
                    "conclusion": "NOT_READY" if blocking else "CONDITIONAL" if advisory else "READY",
                    "passed": sum(1 for k, _ in READY_CHECKS if detail[k]["ok"]),
                    "score": round(100 * sum(1 for k, _ in READY_CHECKS if detail[k]["ok"]) / len(READY_CHECKS))})
    order = {"NOT_READY": 0, "CONDITIONAL": 1, "READY": 2}
    return {"assessed_on": today.isoformat(), "checks": [{"key": k, "blocking": b} for k, b in READY_CHECKS],
            "items": sorted(out, key=lambda r: (order[r["conclusion"]], r["asset_id"]))}


# Evaluation set versions --------------------------------------------------------------------------------------------
EXPECT = {"ANSWER", "REFUSE", "DENY_RESTRICTED", "FIXED"}
TEMPLATE_COLUMNS = ["id", "category", "question", "expect", "gold", "facts", "account"]


def _seed_eval(conn) -> None:
    if conn.execute("SELECT 1 FROM eval_set LIMIT 1").fetchone():
        return
    ev = yaml.safe_load((EVALUATION_DIR / "eval_set_v2.yaml").read_text(encoding="utf-8"))
    conn.execute("INSERT INTO eval_set (eval_version, status, questions, note) VALUES (%s,'ACTIVE',%s,%s)",
                 (str(ev["eval_version"]), Jsonb(ev["questions"]), "seed"))


@router.get("/eval-sets")
def eval_sets(account: Account = Depends(platform_only)):
    with db.connect() as conn:
        _seed_eval(conn)
        rows = conn.execute("SELECT eval_version, status, questions, uploaded_by, uploaded_at FROM eval_set"
                            " ORDER BY uploaded_at DESC").fetchall()
    return [{**{k: r[k] for k in ("eval_version", "status", "uploaded_by", "uploaded_at")}, "questions": len(r["questions"]),
             "categories": Counter(q.get("category") for q in r["questions"])} for r in rows]


@router.get("/eval-sets/template.csv")
def eval_template(account: Account = Depends(platform_only)):
    body = ",".join(TEMPLATE_COLUMNS) + "\n" + 'D01,DEFINITION,"What is a beneficial owner?",ANSWER,INT-CDD-PRO@3.1#3.2,"25% or more;control",cb-rm-demo\n'
    return Response("﻿" + body, media_type="text/csv", headers={"Content-Disposition": "attachment; filename=eval_set_template.csv"})


def _parse_eval(raw: str) -> list[dict]:
    if raw.lstrip().startswith(("questions:", "eval_version", "#")):
        return (yaml.safe_load(raw) or {}).get("questions") or []
    rows = list(csv.DictReader(io.StringIO(raw.lstrip("﻿"))))
    out = []
    for r in rows:
        q = {"id": (r.get("id") or "").strip(), "category": (r.get("category") or "").strip(), "q": (r.get("question") or "").strip(),
             "expect": (r.get("expect") or "").strip()}
        for k in ("gold", "facts"):
            if (r.get(k) or "").strip():
                q[k] = [x.strip() for x in r[k].split(";") if x.strip()]
        if (r.get("account") or "").strip():
            q["account"] = r["account"].strip()
        out.append(q)
    return out


@router.post("/eval-sets")
async def upload_eval_set(request: Request, version: str, account: Account = Depends(km_only)):
    """Upload a CSV (template) or YAML evaluation set. It is checked first; it is saved only if there are no problems."""
    raw = (await request.body()).decode("utf-8", errors="replace")
    qs = _parse_eval(raw)
    accounts = {a["account_id"] for a in knowledge.demo_accounts()["accounts"]}
    problems, seen = [], set()
    with db.connect() as conn:
        clauses = {f"{r['version_id']}#{r['clause_no']}" for r in conn.execute("SELECT version_id, clause_no FROM clause")}
        if conn.execute("SELECT 1 FROM eval_set WHERE eval_version=%s", (version,)).fetchone():
            problems.append({"row": 0, "problem": "version_exists"})
        for i, q in enumerate(qs, 1):
            if not q.get("id") or q["id"] in seen:
                problems.append({"row": i, "problem": "id"})
            seen.add(q.get("id"))
            if not q.get("q"):
                problems.append({"row": i, "problem": "question"})
            if q.get("expect") not in EXPECT:
                problems.append({"row": i, "problem": "expect"})
            for g in q.get("gold") or []:
                if g.startswith("INT-") and g not in clauses:
                    problems.append({"row": i, "problem": f"gold {g}"})
            if q.get("account") and q["account"] not in accounts:
                problems.append({"row": i, "problem": "account"})
        if not qs:
            problems.append({"row": 0, "problem": "empty"})
        if not problems:
            conn.execute("INSERT INTO eval_set (eval_version, status, questions, uploaded_by) VALUES (%s,'CANDIDATE',%s,%s)",
                         (version, Jsonb(qs), account.account_id))
            workflow.write_log(conn, account, "UPLOAD_EVAL_SET", "eval_set", version, after={"questions": len(qs)})
    return {"ok": not problems, "questions": len(qs), "problems": problems[:50]}


@router.post("/eval-sets/{version}/activate")
def activate_eval_set(version: str, account: Account = Depends(km_only)):
    with db.connect() as conn:
        if not conn.execute("SELECT 1 FROM eval_set WHERE eval_version=%s", (version,)).fetchone():
            raise error(404, "error.not_found")
        conn.execute("UPDATE eval_set SET status = CASE WHEN eval_version=%s THEN 'ACTIVE' WHEN status='ACTIVE' THEN 'RETIRED'"
                     " ELSE status END", (version,))
        workflow.write_log(conn, account, "ACTIVATE_EVAL_SET", "eval_set", version)
    return {"ok": True}
