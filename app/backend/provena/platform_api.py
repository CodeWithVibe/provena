"""Knowledge Management Platform API (second line and tech team): requests, lifecycle, discussion, calendar,
catalogue, glossary, metadata standard and policy queries.

The form is driven by the metadata standard: each party edits only the fields it fills (filled_by), and only while
the request is at that party's stage. Every change is written to the operation log.
"""
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from . import db, knowledge, timeline, workflow
from .auth import Account, error, require_interface, require_party
from .menus import PARTY_STAGES

router = APIRouter(prefix="/api/platform")
platform_only = require_interface("PLATFORM")

# Stage order shown in the lifecycle progress bar, by pathway; EFFECTIVE is the date the version takes effect
STEPS = {
    "CONTENT": ["SUBMISSION", "CATALOGUING", "APPROVAL", "INGESTION", "ACCEPTANCE", "RELEASE", "EFFECTIVE"],
    "METADATA": ["SUBMISSION", "CATALOGUING", "APPROVAL", "RELEASE", "EFFECTIVE"],
    "FIELD": ["SUBMISSION", "ASSESSMENT", "APPROVAL", "IMPLEMENTATION", "BACKFILL", "ENABLEMENT"],
}
PATHWAY = {"NEW_ASSET": "CONTENT", "NEW_VERSION": "CONTENT", "WITHDRAWAL": "CONTENT", "EXTENSION": "METADATA",
           "CHANGE_REQUEST": "METADATA", "FIELD_CHANGE": "FIELD"}
PLAN_DAYS = 5   # planned working time per step, for the grey planned dates of steps not yet started
STAGE_PARTY = knowledge.workflow()["handler_party"]
# Steps where the handling party fills in fields; approval and release are review steps (no editing)
FILL_STAGES = {"SUBMISSION", "CATALOGUING", "INGESTION", "ASSESSMENT", "IMPLEMENTATION", "BACKFILL"}


def _version_fields() -> dict:
    return knowledge.metadata_standard()["entities"]["asset_version"]


# A field change describes the new field: the value stream says what and why, Knowledge Management defines the spec
FIELD_CHANGE_SPEC = {
    "fc_label_zh": {"type": "string", "filled_by": "VS", "required": False},     # optional: the platform runs fully in English
    "fc_label_en": {"type": "string", "filled_by": "VS", "required": True},
    "fc_reason": {"type": "text", "filled_by": "VS", "required": True},
    "fc_code": {"type": "string", "filled_by": "KM", "required": True},
    "fc_type": {"type": "enum", "enum": "field_data_type", "filled_by": "KM", "required": True},
    "fc_filled_by": {"type": "enum", "enum": "party", "filled_by": "KM", "required": True},
    "fc_required": {"type": "enum", "enum": "yes_no", "filled_by": "KM", "required": False},
    "fc_filterable": {"type": "enum", "enum": "yes_no", "filled_by": "KM", "required": False},
}


def _spec(req: dict) -> dict:
    return FIELD_CHANGE_SPEC if req["request_type"] == "FIELD_CHANGE" else _version_fields()


def ext_fields(conn) -> list[dict]:
    """Extension fields added by field changes (requested or active), shown with the version fields."""
    return [{"code": r["field_code"], "type": "string" if r["data_type"] not in ("date", "integer") else r["data_type"],
             "enum": None, "filled_by": r["filled_by"], "required": r["required"], "label_en": r["label_en"],
             "label_zh": r["label_zh"], "status": r["status"]}
            for r in conn.execute("SELECT * FROM field_registry WHERE scope='EXTENSION' AND entity='asset_version'"
                                  " AND status IN ('REQUESTED','ACTIVE') ORDER BY field_code")]


def _steps(req: dict, history: list[dict], today: date) -> list[dict]:
    """Progress bar: done (date, who), current (days waiting, returned?), or not started (planned date)."""
    steps = STEPS[PATHWAY[req["request_type"]]]
    stage = req["workflow_stage"]
    out, entered = [], None
    done_at = {}
    for h in history:                                   # last completion of each step wins
        if h["action"] not in ("RETURN", "RECALL") and h["from"] in steps:
            done_at[h["from"]] = h
    last = history[-1] if history else None
    cur_idx = steps.index(stage) if stage in steps else (len(steps) - 1 if stage == "COMPLETED" else -1)
    for i, s in enumerate(steps):
        item = {"step": s, "state": "todo"}
        if s == "EFFECTIVE":
            eff = req["details"].get("effective_date")
            if stage == "COMPLETED" and eff and date.fromisoformat(eff) <= today:
                item |= {"state": "done", "date": eff, "actor": "SYSTEM"}
            elif eff:
                item |= {"state": "current" if stage == "COMPLETED" else "todo", "planned": eff}
        elif i < cur_idx or stage == "COMPLETED":
            h = done_at.get(s)
            item |= {"state": "done", "date": h["date"] if h else None, "actor": h["actor"] if h else None,
                     "dept": h["dept"] if h else None}
        elif i == cur_idx and stage not in ("COMPLETED", "RECALLED"):
            since = last["date"] if last else req["created_at"].date().isoformat()
            entered = date.fromisoformat(since[:10])
            item |= {"state": "current", "waiting_days": max(0, (today - entered).days),
                     "attempt": 1 + sum(1 for h in history if h["to"] == s and h["action"] == "RETURN")}
            if last and last["action"] == "RETURN" and last["to"] == s:
                item |= {"returned": True, "reason": last["reason"], "reason_en": last["reason_en"]}
        else:
            base = entered or today
            item["planned"] = (base + timedelta(days=PLAN_DAYS * 7 // 5 * (i - max(cur_idx, 0)))).isoformat()
        out.append(item)
    if stage == "RECALLED":
        out.append({"step": "RECALLED", "state": "recalled", "date": last["date"] if last else None,
                    "reason": last["reason"] if last else None})
    return out


def _history(conn, request_id: str) -> list[dict]:
    rows = conn.execute(
        "SELECT occurred_at, actor_account, before_value, after_value, reason FROM audit_log"
        " WHERE object_type='request' AND object_id=%s AND action='WORKFLOW_ACTION' ORDER BY log_id", (request_id,)).fetchall()
    accts = {a["account_id"]: a for a in knowledge.demo_accounts()["accounts"]}
    return [{"date": r["occurred_at"].date().isoformat(), "at": r["occurred_at"].isoformat(), "actor": r["actor_account"],
             "dept": accts.get(r["actor_account"], {}).get("department"), "from": r["before_value"]["workflow_stage"],
             "to": r["after_value"]["workflow_stage"], "action": r["after_value"]["action"], "reason": r["reason"],
             "reason_en": r["after_value"].get("reason_en")}
            for r in rows]


def _current_version(conn, asset_id: str | None) -> dict | None:
    if not asset_id:
        return None
    return conn.execute(
        "SELECT v.*, a.asset_type, a.owner_dept, a.steward_dept FROM asset_version v JOIN asset a USING (asset_id)"
        " WHERE asset_id=%s AND lifecycle_status NOT IN ('DRAFT','APPROVED')"
        " ORDER BY (lifecycle_status='EFFECTIVE') DESC, effective_date DESC LIMIT 1", (asset_id,)).fetchone()


def _fields(req: dict, prev: dict | None, ext: list[dict] | None = None) -> list[dict]:
    """All version fields with their value and source: filled in this request, inherited, system, or to be filled."""
    out = []
    spec = dict(_spec(req))
    if req["request_type"] != "FIELD_CHANGE":       # the asset type is asset-level: chosen once, inherited by every version
        spec = {"asset_type": knowledge.metadata_standard()["entities"]["asset"]["asset_type"], **spec}
        for e in ext or []:
            spec[e["code"]] = e
            if prev and e["code"] in (prev.get("ext") or {}):
                prev = {**prev, e["code"]: prev["ext"][e["code"]]}
    for code, f in spec.items():
        if f.get("reserved") or code == "ext":      # extension fields are shown by the field registry (later batch)
            continue
        val = req["details"].get(code)
        source = "request" if val not in (None, "", []) else None
        if source is None and prev and prev.get(code) not in (None, "", []) and code not in ("version_id", "version_number"):
            val, source = prev[code], "inherited"
        if isinstance(val, (date, datetime)):
            val = val.isoformat()
        out.append({"code": code, "type": f["type"], "enum": f.get("enum"), "filled_by": f["filled_by"],
                    "label_en": f.get("label_en"), "label_zh": f.get("label_zh"),
                    "required": f.get("required", False), "fixed": f.get("fixed"), "value": val, "source": source,
                    "changed": source == "request" and prev is not None and prev.get(code) is not None
                    and str(prev.get(code)) != str(val)})
    return out


def request_status(stage: str, returned: bool, steps: list[dict]) -> tuple[str, str]:
    """Status tag (matches the progress bar) and lifecycle group: TO_SUBMIT, IN_PROGRESS, PENDING_EFFECTIVE,
    EFFECTIVE or RECALLED. Released versions waiting for their effective date are no longer in progress."""
    if stage == "RECALLED":
        return "RECALLED", "RECALLED"
    if stage == "COMPLETED":
        eff = next((s for s in steps if s["step"] == "EFFECTIVE"), None)
        return ("PENDING_EFFECTIVE", "PENDING_EFFECTIVE") if eff and eff["state"] != "done" else ("EFFECTIVE", "EFFECTIVE")
    if stage == "SUBMISSION":
        return ("RETURNED" if returned else "DRAFT"), "TO_SUBMIT"
    return ("RETURNED" if returned else stage), "IN_PROGRESS"


def _brief(conn, req: dict, account: Account, today: date) -> dict:
    hist = _history(conn, req["request_id"])
    steps = _steps(req, hist, today)
    returned = bool(hist and hist[-1]["action"] == "RETURN")
    status, group = request_status(req["workflow_stage"], returned, steps)
    return {**{k: req[k] for k in ("request_id", "request_type", "workflow_stage", "owner_dept", "current_handler_dept",
                                     "return_count", "asset_id", "title")},
            "version_number": req["details"].get("version_number"), "updated_at": req["updated_at"],
            "effective_date": req["details"].get("effective_date"), "title_zh": req["details"].get("title_zh"),
            "returned": returned, "steps": steps, "status": status, "group": group,
            "submitted": bool(hist) and any(h["action"] == "SUBMIT" for h in hist)}


def _get(conn, request_id: str) -> dict:
    req = conn.execute("SELECT * FROM request WHERE request_id=%s", (request_id,)).fetchone()
    if not req:
        raise error(404, "error.not_found")
    return req


@router.get("/requests")
def list_requests(box: str = "todo", account: Account = Depends(platform_only)):
    """todo: at my party's stage and handled by my department; submitted: my department's requests in progress."""
    today = timeline.demo_date()
    with db.connect() as conn:
        if box == "todo":
            rows = conn.execute("SELECT * FROM request WHERE current_handler_dept=%s AND workflow_stage = ANY(%s)"
                                " ORDER BY updated_at DESC", (account.department, PARTY_STAGES.get(account.party, []))).fetchall()
        elif box == "submitted":
            rows = conn.execute("SELECT * FROM request WHERE owner_dept=%s AND workflow_stage <> 'SUBMISSION'"
                                " ORDER BY updated_at DESC", (account.department,)).fetchall()
        elif box == "lifecycle":       # lifecycle management: every request once submitted (or withdrawn)
            scope = "owner_dept=%s AND " if account.party == "VS" else ""
            rows = conn.execute(f"SELECT * FROM request WHERE {scope}(workflow_stage <> 'SUBMISSION' OR return_count > 0)"
                                " ORDER BY updated_at DESC", (account.department,) if scope else ()).fetchall()
        else:
            rows = conn.execute("SELECT * FROM request ORDER BY updated_at DESC").fetchall()
        return [_brief(conn, r, account, today) for r in rows]


@router.get("/requests/{request_id}")
def request_detail(request_id: str, account: Account = Depends(platform_only)):
    today = timeline.demo_date()
    with db.connect() as conn:
        req = _get(conn, request_id)
        prev = _current_version(conn, req["asset_id"])
        hist = _history(conn, request_id)
        mine = STAGE_PARTY.get(req["workflow_stage"]) == account.party and req["current_handler_dept"] == account.department
        return {**_brief(conn, req, account, today), "details": req["details"], "created_by": req["created_by"],
                "created_at": req["created_at"], "history": hist, "fields": _fields(req, prev, ext_fields(conn)),
                "open_corrections": conn.execute("SELECT count(*) AS n FROM correction WHERE request_id=%s AND status='OPEN'",
                                                 (request_id,)).fetchone()["n"],
                "previous_version": prev["version_id"] if prev else None,
                "previous_title_zh": prev["title_zh"] if prev else None,
                "editable": mine and req["workflow_stage"] in FILL_STAGES,
                "allowed_actions": workflow.allowed_actions(conn, account, req),
                "files": conn.execute("SELECT file_id, file_name, size_bytes, uploaded_at FROM request_file"
                                      " WHERE request_id=%s ORDER BY file_id", (request_id,)).fetchall()}


class NewRequest(BaseModel):
    request_type: str
    asset_id: str | None = None
    title: str | None = None
    lang: str = "zh"            # interface language: names the field label typed in the new field-change dialog


@router.post("/requests", status_code=201)
def create_request(body: NewRequest, account: Account = Depends(require_party("VS"))):
    with db.connect() as conn:
        prev = _current_version(conn, body.asset_id)
        if body.asset_id and not prev:
            raise error(404, "error.not_found")
        if prev and prev["owner_dept"] != account.department:
            raise error(403, "error.forbidden")
        return {"request_id": draft_request(conn, account, body.request_type, prev, body.title, lang=body.lang)}


def draft_request(conn, account: Account, request_type: str, prev: dict | None, title: str | None,
                  owner_dept: str | None = None, lang: str = "zh") -> str:
    """Create a draft at the submission step; details are inherited from the current version when there is one."""
    title = title or (prev["title_en"] if prev else "")
    if not title:
        raise error(422, "error.invalid_question")
    req = workflow.create_request(conn, account, request_type, title, owner_dept)
    details = {}
    if prev:
        details = {"title_en": prev["title_en"], "title_zh": prev["title_zh"], "region": prev["region"]}
        details["version_number"] = prev["version_number"]       # extension, withdrawal, change: same version
        if request_type == "NEW_VERSION":
            major, _, minor = prev["version_number"].partition(".")
            details["version_number"] = f"{major}.{int(minor or 0) + 1}"
    elif request_type == "FIELD_CHANGE":
        details = {"fc_label_en" if lang == "en" else "fc_label_zh": title}
    else:
        details["asset_id"] = f"INT-NEW-{req['request_id'][-4:]}"       # system-generated code for new knowledge
    conn.execute("UPDATE request SET asset_id=%s, version_id=%s, details=%s WHERE request_id=%s",
                 (prev["asset_id"] if prev else None,
                  prev["version_id"] if prev and request_type not in ("NEW_ASSET", "NEW_VERSION") else None,
                  Jsonb(details), req["request_id"]))
    return req["request_id"]


class DetailsPatch(BaseModel):
    details: dict


@router.patch("/requests/{request_id}")
def update_details(request_id: str, body: DetailsPatch, account: Account = Depends(platform_only)):
    """Edit own-party fields while the request is at this party's stage. Other parties' fields are rejected."""
    with db.connect() as conn:
        req = _get(conn, request_id)
        spec = {**_spec(req), **({f["code"]: f for f in ext_fields(conn)} if req["request_type"] != "FIELD_CHANGE" else {})}
        if (STAGE_PARTY.get(req["workflow_stage"]) != account.party or req["current_handler_dept"] != account.department
                or req["workflow_stage"] not in FILL_STAGES):
            raise error(409, "error.invalid_transition")
        bad = [k for k in body.details if k not in spec or spec[k]["filled_by"] != account.party]
        if bad:
            raise error(403, "error.forbidden")
        before = {k: req["details"].get(k) for k in body.details}
        details = {**req["details"], **body.details}
        conn.execute("UPDATE request SET details=%s, updated_at=now() WHERE request_id=%s", (Jsonb(details), request_id))
        workflow.write_log(conn, account, "UPDATE_REQUEST", "request", request_id, before=before, after=body.details)
    return {"ok": True}


class ActionBody(BaseModel):
    action: str
    reason: str | None = None


@router.post("/requests/{request_id}/actions")
def request_action(request_id: str, body: ActionBody, account: Account = Depends(platform_only)):
    """Completing a step checks the party's required fields first (returning or recalling does not)."""
    with db.connect() as conn:
        req = _get(conn, request_id)
        if body.action not in ("RETURN", "RECALL"):
            prev = _current_version(conn, req["asset_id"])
            missing = [f["code"] for f in _fields(req, prev, ext_fields(conn))
                       if f["filled_by"] == account.party and f["required"] and not f.get("fixed") and f["value"] in (None, "", [])]
            if req["request_type"] == "NEW_VERSION" and account.party == "VS" and not req["details"].get("revision_table"):
                missing.append("revision_table")
            if missing:
                raise error(422, "error.fields_missing", fields=missing)
        if body.action == "COMPLETE_INGESTION" and req["request_type"] in ("NEW_ASSET", "NEW_VERSION"):
            _stage_version(conn, req)
        row = workflow.apply_action(conn, account, request_id, body.action, body.reason)
        if req["request_type"] == "FIELD_CHANGE":
            _field_change_effect(conn, account, req, body.action)
        return row


def _stage_version(conn, req: dict) -> None:
    """Ingestion parses the uploaded file into a staged version with passages and vectors; nobody outside the second
    line sees it until the release is executed."""
    from . import ingest, models
    f = conn.execute("SELECT content FROM request_file WHERE request_id=%s ORDER BY file_id DESC LIMIT 1",
                     (req["request_id"],)).fetchone()
    has_prev = bool(req["asset_id"]) and _current_version(conn, req["asset_id"])
    if not f and not has_prev:
        raise error(422, "error.fields_missing", fields=["file"])
    try:
        version_id = ingest.ingest_request(conn, req, bytes(f["content"]) if f else None)
    except ValueError:
        raise error(409, "error.invalid_transition")
    conn.commit()
    models.index_chunks(conn)       # vectors for the new passages only, by the local model
    conn.execute("UPDATE asset_version SET index_status='STAGING' WHERE version_id=%s", (version_id,))


def _field_change_effect(conn, account: Account, req: dict, action: str) -> None:
    """Implementation registers the field (requested); enablement makes it active in the metadata standard."""
    d = req["details"]
    if action == "COMPLETE_IMPLEMENTATION":
        conn.execute(
            "INSERT INTO field_registry (entity, field_code, scope, data_type, filled_by, required, filterable, status,"
            " standard_version, label_en, label_zh, request_id) VALUES ('asset_version',%s,'EXTENSION',%s,%s,%s,%s,'REQUESTED',"
            " (SELECT standard_version FROM metadata_standard_version ORDER BY standard_version DESC LIMIT 1),%s,%s,%s)"
            " ON CONFLICT (entity, field_code) DO UPDATE SET status='REQUESTED'",
            (d["fc_code"], d["fc_type"].lower(), d["fc_filled_by"], d.get("fc_required") == "YES", d.get("fc_filterable") == "YES",
             d["fc_label_en"], d.get("fc_label_zh") or None, req["request_id"]))
        workflow.write_log(conn, account, "REGISTER_FIELD", "field_registry", d["fc_code"], after={"status": "REQUESTED"})
    elif action == "ENABLE":
        conn.execute("UPDATE field_registry SET status='ACTIVE' WHERE entity='asset_version' AND field_code=%s", (d["fc_code"],))
        workflow.write_log(conn, account, "REGISTER_FIELD", "field_registry", d["fc_code"], after={"status": "ACTIVE"})


@router.post("/requests/{request_id}/files", status_code=201)
async def upload_file(request_id: str, name: str, request: Request, account: Account = Depends(require_party("VS"))):
    """The file is sent as the raw request body; its name comes in the query string."""
    data = await request.body()
    name = name.replace("/", "_").replace("\\", "_")[:200]
    if len(data) > 20 * 1024 * 1024:
        raise error(413, "error.file_too_large")
    with db.connect() as conn:
        req = _get(conn, request_id)
        if req["owner_dept"] != account.department or req["workflow_stage"] != "SUBMISSION":
            raise error(409, "error.invalid_transition")
        conn.execute("DELETE FROM request_file WHERE request_id=%s", (request_id,))     # one file per request: replace
        row = conn.execute("INSERT INTO request_file (request_id, file_name, size_bytes, content) VALUES (%s,%s,%s,%s)"
                           " RETURNING file_id", (request_id, name, len(data), data)).fetchone()
        workflow.write_log(conn, account, "UPLOAD_FILE", "request", request_id, after={"file_name": name})
    return row


@router.delete("/requests/{request_id}/files/{file_id}")
def delete_file(request_id: str, file_id: int, account: Account = Depends(require_party("VS"))):
    with db.connect() as conn:
        req = _get(conn, request_id)
        if req["owner_dept"] != account.department or req["workflow_stage"] != "SUBMISSION":
            raise error(409, "error.invalid_transition")
        conn.execute("DELETE FROM request_file WHERE request_id=%s AND file_id=%s", (request_id, file_id))
    return {"ok": True}


@router.get("/requests/{request_id}/files/{file_id}")
def get_file(request_id: str, file_id: int, account: Account = Depends(platform_only)):
    with db.connect() as conn:
        row = conn.execute("SELECT file_name, content FROM request_file WHERE request_id=%s AND file_id=%s",
                           (request_id, file_id)).fetchone()
    if not row:
        raise error(404, "error.not_found")
    return Response(bytes(row["content"]), media_type="application/pdf" if row["file_name"].lower().endswith(".pdf")
                    else "application/octet-stream")


# Discussion: messages about one request, kept as audit evidence ------------------------------------------------
class Message(BaseModel):
    text: str


@router.get("/requests/{request_id}/messages")
def messages(request_id: str, account: Account = Depends(platform_only)):
    with db.connect() as conn:
        _get(conn, request_id)
        return conn.execute("SELECT message_id, account_id, text, text_en, kind, created_at FROM discussion_message"
                            " WHERE request_id=%s ORDER BY message_id", (request_id,)).fetchall()


@router.post("/requests/{request_id}/messages", status_code=201)
def post_message(request_id: str, body: Message, account: Account = Depends(platform_only)):
    text = body.text.strip()
    if not text or len(text) > 2000:
        raise error(422, "error.invalid_question")
    with db.connect() as conn:
        _get(conn, request_id)
        row = conn.execute("INSERT INTO discussion_message (request_id, account_id, text) VALUES (%s,%s,%s)"
                           " RETURNING message_id, account_id, text, text_en, kind, created_at", (request_id, account.account_id, text)).fetchone()
        workflow.write_log(conn, account, "POST_MESSAGE", "request", request_id, after={"message_id": row["message_id"]})
    return row


# Lifecycle calendar: effective (green), expiry (grey), withdrawal (red), review (yellow) -------------------------
@router.get("/calendar")
def calendar(account: Account = Depends(platform_only)):
    today = timeline.demo_date()
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT v.version_id, v.asset_id, v.title_en, v.title_zh, v.version_number, v.lifecycle_status,"
            " v.effective_date, v.expiry_date, v.withdrawal_date, v.next_review_date, a.owner_dept"
            " FROM asset_version v JOIN asset a USING (asset_id) WHERE v.classification = ANY(%s)"
            " AND v.asset_id LIKE 'INT-%%'", (account.visible_classifications,)).fetchall()
    events = []
    for r in rows:
        live = r["lifecycle_status"] in ("EFFECTIVE", "PENDING_EFFECTIVE")
        for kind, col in (("EFFECTIVE", "effective_date"), ("EXPIRY", "expiry_date"), ("WITHDRAWAL", "withdrawal_date"),
                          ("REVIEW", "next_review_date")):
            if r[col]:
                d = r[col]
                events.append({"kind": kind, "date": d.isoformat(), "version_id": r["version_id"], "asset_id": r["asset_id"],
                               "title_en": r["title_en"], "title_zh": r["title_zh"], "version_number": r["version_number"],
                               "owner_dept": r["owner_dept"], "mine": r["owner_dept"] == account.department,
                               # indicators count versions in force only, as on the home page
                               "soon": live and 0 <= (d - today).days <= 30, "overdue": live and kind == "REVIEW" and d < today})
    return {"today": today.isoformat(), "events": sorted(events, key=lambda e: e["date"])}


# Catalogue, glossary, metadata standard ---------------------------------------------------------------------------
@router.get("/assets")
def assets(account: Account = Depends(platform_only)):
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT v.version_id, v.asset_id, v.title_en, v.title_zh, v.version_number, v.classification, v.lifecycle_status,"
            " v.region, v.effective_date, v.next_review_date, v.last_review_date, v.expiry_date, v.withdrawal_date, v.supersedes,"
            " v.superseded_by, v.change_type, v.review_cycle, v.licence_type, v.ai_use_permitted, v.normative_status,"
            " v.source_type, v.issuing_body, a.asset_type, a.owner_dept, a.steward_dept,"
            " o.request_id AS open_request, o.request_type AS open_request_type, o.workflow_stage AS open_request_stage"
            " FROM asset_version v JOIN asset a USING (asset_id)"
            " LEFT JOIN LATERAL (SELECT r.request_id, r.request_type, r.workflow_stage FROM request r WHERE r.asset_id = v.asset_id"
            "   AND r.workflow_stage NOT IN ('COMPLETED','RECALLED') ORDER BY r.updated_at DESC LIMIT 1) o ON true"
            " WHERE v.classification = ANY(%s)"
            " ORDER BY v.asset_id, v.version_number", (account.visible_classifications,)).fetchall()
        hidden = conn.execute("SELECT count(*) AS n FROM asset_version WHERE NOT (classification = ANY(%s))",
                              (account.visible_classifications,)).fetchone()["n"]
    return {"items": rows, "outside_access_count": hidden}


@router.get("/glossary")
def glossary(account: Account = Depends(platform_only)):
    with db.connect() as conn:
        return conn.execute("SELECT term_id, name_en, name_zh, definition_en, definition_zh, synonyms, region, source_clause,"
                            " standard_term, status, glossary_version, last_reviewed FROM term ORDER BY term_id").fetchall()


@router.get("/glossary/meta")
def glossary_meta(account: Account = Depends(platform_only)):
    """Governance of the glossary as a whole: version, status, effective date, owner, steward and review cycle."""
    import yaml
    from .config import ASSETS_DIR
    g = yaml.safe_load((ASSETS_DIR / "glossary.yaml").read_text(encoding="utf-8"))
    return {k: g.get(k) for k in ("glossary_version", "status", "effective_date", "owner_dept", "steward_dept", "review_cycle")}


KNOWLEDGE_LAYER = {"Asset", "Version", "Clause", "ExternalSource", "Term", "Department", "Region", "IssuingBody"}


@router.get("/graph/summary")
def graph_summary(account: Account = Depends(platform_only)):
    """Ontology classes and relationship types with the number of entities and relationships of each in the graph."""
    from collections import Counter

    from . import graph
    onto = graph.ontology()
    with db.connect() as conn:
        nodes, edges = graph.collect(conn)
        built = conn.execute("SELECT max(occurred_at) AS t FROM audit_log WHERE action='BUILD_INDEX'").fetchone()["t"]
        reviewed = conn.execute("SELECT max(last_reviewed) AS d FROM term").fetchone()["d"]
    per_class = Counter(n["type"] for n in nodes) + Counter(n["domain_class"] for n in nodes if n.get("domain_class"))
    per_rel = Counter(e["rel"] for e in edges)
    curated = {e["rel"] for e in edges if e["props"].get("basis")}
    classes = [{"code": k, "zh": v["zh"], "desc": v["desc"], "desc_zh": v.get("desc_zh"), "fibo": v.get("fibo"),
                "layer": "KNOWLEDGE" if k in KNOWLEDGE_LAYER else "DOMAIN", "n": per_class.get(k, 0)} for k, v in onto["classes"].items()]
    rels = [{"code": k, "zh": v["zh"], "from": v["from"], "to": v["to"], "origin": "CURATED" if k in curated else "DERIVED",
             "n": per_rel.get(k, 0)} for k, v in onto["relationships"].items()]
    return {"ontology_version": onto["ontology_version"], "classes": classes, "relationships": rels,
            "entities": len(nodes), "relations": len(edges), "curated": sum(per_rel[k] for k in curated),
            "built_at": built.isoformat() if built else None, "reviewed": reviewed.isoformat() if reviewed else None}


@router.get("/metadata-standard")
def metadata_standard(account: Account = Depends(platform_only)):
    std = knowledge.metadata_standard()
    entities = {e: [{"code": c, **f} for c, f in fs.items()] for e, fs in std["entities"].items()}
    with db.connect() as conn:      # fields added through field changes follow the standard fields
        entities["asset_version"] += [{**f, "extension": True, "filterable": False} for f in ext_fields(conn)]
    return {"standard_version": std["standard_version"], "status": std["status"], "entities": entities}


# Policy queries handled by my department ---------------------------------------------------------------------------
@router.get("/consultations")
def consultations(account: Account = Depends(platform_only)):
    with db.connect() as conn:
        return conn.execute("SELECT * FROM consultation WHERE handler_dept=%s AND status <> 'DRAFT'"
                            " ORDER BY (status='SUBMITTED') DESC, updated_at DESC", (account.department,)).fetchall()


class Reply(BaseModel):
    reply: str


@router.post("/consultations/{qid}/reply")
def reply(qid: str, body: Reply, account: Account = Depends(platform_only)):
    text = body.reply.strip()
    if not text:
        raise error(422, "error.reason_required")
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM consultation WHERE consultation_id=%s", (qid,)).fetchone()
        if not row or row["handler_dept"] != account.department:
            raise error(404, "error.not_found")
        if row["status"] != "SUBMITTED":
            raise error(409, "error.invalid_transition")
        conn.execute("UPDATE consultation SET status='ANSWERED', reply=%s, updated_at=now() WHERE consultation_id=%s",
                     (text, qid))
        workflow.write_log(conn, account, "REPLY_CONSULTATION", "consultation", qid, before={"status": "SUBMITTED"},
                           after={"status": "ANSWERED"})
    return {"ok": True}


def _msg_system(conn, request_id: str, account: Account, text: str) -> None:
    conn.execute("INSERT INTO discussion_message (request_id, account_id, kind, text) VALUES (%s,%s,'SYSTEM',%s)",
                 (request_id, account.account_id, text))


# Home indicators: four per party, each linked to the page where the work is done -------------------------------------
@router.get("/home-stats")
def home_stats(account: Account = Depends(platform_only)):
    from datetime import timedelta
    from . import ops_api, tech_api
    today = timeline.demo_date()
    with db.connect() as conn:
        def n(sql: str, *args) -> int:
            return conn.execute(sql, args).fetchone()["n"]
        todo = n("SELECT count(*) AS n FROM request WHERE current_handler_dept=%s AND workflow_stage = ANY(%s)",
                 account.department, PARTY_STAGES[account.party])
        mine = "TRUE" if account.party != "VS" else "a.owner_dept = %(dept)s"
        cur = (f"FROM asset_version v JOIN asset a USING (asset_id) WHERE {mine}"
               " AND v.lifecycle_status IN ('EFFECTIVE','PENDING_EFFECTIVE')")
        p = {"dept": account.department, "d": today, "d30": today + timedelta(days=30)}
        soon = conn.execute(f"SELECT count(*) AS n {cur} AND v.effective_date > %(d)s AND v.effective_date <= %(d30)s", p).fetchone()["n"]
        overdue = conn.execute(f"SELECT count(*) AS n {cur} AND v.next_review_date < %(d)s", p).fetchone()["n"]
        if account.party == "VS":
            returned = n("SELECT count(*) AS n FROM request WHERE current_handler_dept=%s AND workflow_stage='SUBMISSION'"
                         " AND return_count > 0", account.department)
            return [{"key": "todo", "value": todo, "to": "to_submit"},
                    {"key": "returned", "value": returned, "to": "to_submit", "tone": "bad"},
                    {"key": "effective_30", "value": soon, "to": "lifecycle_management?tab=calendar&f=soon"},
                    {"key": "review_overdue", "value": overdue, "to": "lifecycle_management?tab=calendar&f=overdue", "tone": "bad"}]
        if account.party == "KM":
            not_ready = sum(1 for r in ops_api.readiness(account)["items"] if r["conclusion"] == "NOT_READY")
            gaps = len(ops_api.gaps(account)["open"])
            tickets = sum(1 for r in ops_api.tickets(account) if r["status"] != "DONE")
            return [{"key": "todo", "value": todo, "to": "to_catalogue"},
                    {"key": "not_ready", "value": not_ready, "to": "readiness_assessment", "tone": "bad"},
                    {"key": "open_gaps", "value": gaps, "to": "knowledge_gaps", "tone": "bad"},
                    {"key": "open_tickets", "value": tickets, "to": "feedback_tickets", "tone": "bad"}]
        pending = n("SELECT count(*) AS n FROM release WHERE status='PENDING'")
        to_check = sum(1 for r in tech_api.versions(account) if r.get("issues"))
        down = sum(1 for s in tech_api.system_status(account).values() if isinstance(s, dict) and s.get("ok") is False)
        return [{"key": "todo", "value": todo, "to": "to_ingest"},
                {"key": "pending_releases", "value": pending, "to": "release_records"},
                {"key": "parsing_to_check", "value": to_check, "to": "parsing_check", "tone": "bad"},
                {"key": "services_down", "value": down, "to": "system_status", "tone": "bad"}]
