"""Corrections and field-change backfill.

A correction is raised against one field; it goes to the party that fills that field (from the metadata standard),
not necessarily the previous step, and the request stays where it is. The receiving party fixes the value or rejects
with a reason. Both appear in the discussion and in the receiver's bell.
"""
from fastapi import APIRouter, Depends
from psycopg import sql
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from . import db, timeline, workflow
from .auth import Account, error, require_interface, require_party
from .platform_api import _current_version, _get, _spec, ext_fields

router = APIRouter(prefix="/api/platform")
platform_only = require_interface("PLATFORM")
PARTY_DEPT = {"KM": "RC_KM", "TT": "KDE"}


def _msg(conn, request_id: str, account: Account, text: str) -> None:
    conn.execute("INSERT INTO discussion_message (request_id, account_id, kind, text) VALUES (%s,%s,'SYSTEM',%s)",
                 (request_id, account.account_id, text))


@router.get("/requests/{request_id}/corrections")
def corrections(request_id: str, account: Account = Depends(platform_only)):
    with db.connect() as conn:
        return conn.execute("SELECT * FROM correction WHERE request_id=%s ORDER BY correction_id", (request_id,)).fetchall()


class Raise(BaseModel):
    field_code: str
    reason: str


@router.post("/requests/{request_id}/corrections", status_code=201)
def raise_correction(request_id: str, body: Raise, account: Account = Depends(platform_only)):
    with db.connect() as conn:
        req = _get(conn, request_id)
        spec = {**_spec(req), **{f["code"]: f for f in ext_fields(conn)}}
        f = spec.get(body.field_code)
        if not f or f["filled_by"] == "SYS" or f["filled_by"] == account.party:
            raise error(422, "error.invalid_transition")
        if not body.reason.strip():
            raise error(422, "error.reason_required")
        to_party = f["filled_by"]
        to_dept = req["owner_dept"] if to_party == "VS" else PARTY_DEPT[to_party]
        row = conn.execute(
            "INSERT INTO correction (request_id, field_code, to_party, to_dept, reason, status, raised_by, old_value)"
            " VALUES (%s,%s,%s,%s,%s,'OPEN',%s,%s) RETURNING correction_id",
            (request_id, body.field_code, to_party, to_dept, body.reason.strip(), account.account_id,
             Jsonb(req["details"].get(body.field_code)))).fetchone()
        _msg(conn, request_id, account, f"RAISE_CORRECTION|{body.field_code}|{body.reason.strip()}")
        workflow.write_log(conn, account, "RAISE_CORRECTION", "request", request_id,
                           after={"field": body.field_code, "to": to_dept}, reason=body.reason.strip())
    return {"correction_id": row["correction_id"]}


def _mine(conn, cid: int, account: Account) -> dict:
    c = conn.execute("SELECT * FROM correction WHERE correction_id=%s", (cid,)).fetchone()
    if not c:
        raise error(404, "error.not_found")
    if c["status"] != "OPEN" or c["to_party"] != account.party or c["to_dept"] != account.department:
        raise error(409, "error.invalid_transition")
    return c


class Fix(BaseModel):
    value: object = None


@router.post("/corrections/{cid}/fix")
def fix(cid: int, body: Fix, account: Account = Depends(platform_only)):
    with db.connect() as conn:
        c = _mine(conn, cid, account)
        req = _get(conn, c["request_id"])
        details = {**req["details"], c["field_code"]: body.value}
        conn.execute("UPDATE request SET details=%s, updated_at=now() WHERE request_id=%s", (Jsonb(details), req["request_id"]))
        # a released version is corrected in place as well, so business units see the fixed value
        if req["version_id"] and c["field_code"] in _spec(req) and c["field_code"] not in ("version_id", "asset_id"):
            conn.execute(sql.SQL("UPDATE asset_version SET {} = %s WHERE version_id=%s").format(sql.Identifier(c["field_code"])),
                         (body.value, req["version_id"]))
        conn.execute("UPDATE correction SET status='FIXED', resolved_by=%s, resolved_at=now(), new_value=%s WHERE correction_id=%s",
                     (account.account_id, Jsonb(body.value), cid))
        _msg(conn, req["request_id"], account, f"FIX_CORRECTION|{c['field_code']}|")
        workflow.write_log(conn, account, "FIX_CORRECTION", "request", req["request_id"],
                           before={c["field_code"]: c["old_value"]}, after={c["field_code"]: body.value})
    return {"ok": True}


class Reject(BaseModel):
    reason: str


@router.post("/corrections/{cid}/reject")
def reject(cid: int, body: Reject, account: Account = Depends(platform_only)):
    if not body.reason.strip():
        raise error(422, "error.reason_required")
    with db.connect() as conn:
        c = _mine(conn, cid, account)
        conn.execute("UPDATE correction SET status='REJECTED', resolved_by=%s, resolved_at=now(), reply=%s WHERE correction_id=%s",
                     (account.account_id, body.reason.strip(), cid))
        _msg(conn, c["request_id"], account, f"REJECT_CORRECTION|{c['field_code']}|{body.reason.strip()}")
        workflow.write_log(conn, account, "REJECT_CORRECTION", "request", c["request_id"],
                           after={"field": c["field_code"]}, reason=body.reason.strip())
    return {"ok": True}


# Field change: backfill the new field on the value stream's own effective versions -----------------------------------
def _backfill_rows(conn, req: dict) -> tuple[str, list[dict]]:
    code = req["details"].get("fc_code")
    rows = conn.execute(
        "SELECT v.version_id, v.asset_id, v.title_en, v.title_zh, v.version_number, v.lifecycle_status, v.ext->%s AS value"
        " FROM asset_version v JOIN asset a USING (asset_id) WHERE a.owner_dept=%s"
        " AND v.lifecycle_status IN ('EFFECTIVE','PENDING_EFFECTIVE') ORDER BY v.asset_id", (code, req["owner_dept"])).fetchall()
    return code, rows


@router.get("/requests/{request_id}/backfill")
def backfill(request_id: str, account: Account = Depends(platform_only)):
    with db.connect() as conn:
        req = _get(conn, request_id)
        if req["request_type"] != "FIELD_CHANGE":
            raise error(404, "error.not_found")
        code, rows = _backfill_rows(conn, req)
    return {"field_code": code, "rows": rows,
            "editable": req["workflow_stage"] == "BACKFILL" and account.party == "VS" and account.department == req["owner_dept"]}


class Backfill(BaseModel):
    values: dict[str, object]


@router.put("/requests/{request_id}/backfill")
def save_backfill(request_id: str, body: Backfill, account: Account = Depends(require_party("VS"))):
    with db.connect() as conn:
        req = _get(conn, request_id)
        if req["request_type"] != "FIELD_CHANGE" or req["workflow_stage"] != "BACKFILL" or req["owner_dept"] != account.department:
            raise error(409, "error.invalid_transition")
        code, rows = _backfill_rows(conn, req)
        allowed = {r["version_id"] for r in rows}
        for vid, val in body.values.items():
            if vid not in allowed:
                raise error(403, "error.forbidden")
            conn.execute("UPDATE asset_version SET ext = ext || jsonb_build_object(%s::text, %s::jsonb) WHERE version_id=%s",
                         (code, Jsonb(val), vid))
            conn.execute("UPDATE chunk SET ext = ext || jsonb_build_object(%s::text, %s::jsonb) WHERE version_id=%s",
                         (code, Jsonb(val), vid))
        workflow.write_log(conn, account, "BACKFILL_FIELD", "request", request_id, after={"field": code, "versions": len(body.values)})
    return {"ok": True, "today": timeline.demo_date().isoformat()}


# Audit: every recorded action, and the basis of every answer the assistant gave ----------------------------------------
auditors = require_party("KM", "TT")


def _period(sql_parts: list, params: list, col: str, date_from: str | None, date_to: str | None) -> None:
    if date_from:
        sql_parts.append(f"{col} >= %s::date"); params.append(date_from)
    if date_to:
        sql_parts.append(f"{col} < %s::date + 1"); params.append(date_to)


@router.get("/audit")
def audit_log(account_id: str | None = None, action: str | None = None, q: str | None = None,
              date_from: str | None = None, date_to: str | None = None, limit: int = 300,
              object_type: str | None = None, object_id: str | None = None,
              account: Account = Depends(auditors)):
    where, params = ["TRUE"], []
    if account_id == "SYSTEM":
        where.append("actor_kind = 'SYSTEM'")
    elif account_id:
        where.append("actor_account = %s"); params.append(account_id)
    if action:
        where.append("action = %s"); params.append(action)
    if object_type:
        where.append("lower(object_type) = lower(%s)"); params.append(object_type)
    if object_id:
        where.append("object_id = %s"); params.append(object_id)
    if q:
        where.append("(object_id ILIKE %s OR reason ILIKE %s OR after_value::text ILIKE %s)"); params += [f"%{q}%"] * 3
    _period(where, params, "occurred_at", date_from, date_to)
    with db.connect() as conn:
        types = [r["t"] for r in conn.execute("SELECT DISTINCT lower(object_type) AS t FROM audit_log WHERE object_type IS NOT NULL ORDER BY 1")]
        rows = conn.execute(f"SELECT * FROM audit_log WHERE {' AND '.join(where)} ORDER BY log_id DESC LIMIT %s",
                            (*params, min(limit, 2000))).fetchall()
        total = conn.execute("SELECT count(*) AS n FROM audit_log").fetchone()["n"]
    return {"total": total, "object_types": types, "items": [{**r, "occurred_at": r["occurred_at"].isoformat()} for r in rows]}


@router.get("/audit/answers")
def answer_trace(account_id: str | None = None, q: str | None = None, date_from: str | None = None,
                 date_to: str | None = None, limit: int = 200, account: Account = Depends(auditors)):
    """What each question was answered from: the date and version mode used, and the cited clauses with versions."""
    where, params = ["TRUE"], []
    if account_id:
        where.append("c.account_id = %s"); params.append(account_id)
    if q:
        where.append("t.question ILIKE %s"); params.append(f"%{q}%")
    _period(where, params, "t.created_at", date_from, date_to)
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT t.turn_id, t.question, t.as_of, t.regions, t.version_mode, t.refused, t.intent, t.feedback,"
            " t.feedback_note, t.created_at, t.answer, c.account_id, c.conversation_id FROM qa_turn t"
            f" JOIN conversation c USING (conversation_id) WHERE {' AND '.join(where)}"
            " ORDER BY t.turn_id DESC LIMIT %s", (*params, min(limit, 1000))).fetchall()
    out = []
    for r in rows:
        a = r.pop("answer") or {}
        cited = set(str(x) for x in a.get("cited", []))
        out.append({**r, "as_of": r["as_of"].isoformat(), "created_at": r["created_at"].isoformat(),
                    "reason": a.get("reason"), "outside_access": a.get("outside_access", 0),
                    "retrieved": a.get("retrieved", len(a.get("evidence", []))),
                    "sources": [{k: e.get(k) for k in ("ref", "version_id", "asset_id", "title_en", "title_zh",
                                                         "version_number", "clause_no", "page", "lifecycle_status")}
                                for e in a.get("evidence", []) if str(e.get("ref")) in cited],
                    "notices": [n.get("version_id") for n in a.get("notices", []) if isinstance(n, dict)]})
    return out
