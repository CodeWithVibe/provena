"""Provena API. Run: uvicorn provena.main:app (from app/backend)."""
from fastapi import Depends, FastAPI
from pydantic import BaseModel

from . import db, knowledge, workflow
from .assistant_api import router as assistant_router
from .platform_api import router as platform_router
from .ops_api import router as ops_router
from .tech_api import router as tech_router
from .governance_api import router as governance_router
from .auth import (Account, all_accounts, current_account, error, get_account, issue_token,
                   require_interface, require_party)
from .menus import PARTY_STAGES, menu_for

app = FastAPI(title="Provena API", version="0.1.0")

platform_only = require_interface("PLATFORM")
app.include_router(assistant_router)
app.include_router(platform_router)
app.include_router(ops_router)
app.include_router(tech_router)
app.include_router(governance_router)


@app.on_event("startup")
def warm_models() -> None:
    """Load the local embedding and rerank models in the background so the first question is not slow."""
    import threading

    from . import models

    threading.Thread(target=lambda: (models.embedder(), models.reranker()), daemon=True).start()
    from . import lifecycle
    lifecycle.load_clock()
    try:                            # keep the transition table in step with workflow_transitions.yaml
        with db.connect() as conn, conn.cursor() as cur:
            cur.executemany("INSERT INTO workflow_transition VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                            knowledge.transition_rows())
        with db.connect() as conn:
            db.sync_checks(conn)
    except Exception:               # the database may not be up yet; the health check reports it
        pass


# Public -----------------------------------------------------------------------
@app.get("/api/health")
def health():
    try:
        with db.connect() as conn:
            conn.execute("SELECT 1")
        pg = True
    except Exception:
        pg = False
    return {"postgres": pg, "neo4j": db.graph_ok()}


@app.get("/api/dictionary")
def dictionary():
    return knowledge.dictionary()


@app.get("/api/accounts")
def accounts():
    return [a.__dict__ for a in all_accounts()]


class LoginBody(BaseModel):
    account_id: str


@app.post("/api/auth/login")
def login(body: LoginBody):
    account = get_account(body.account_id)
    if account is None:
        raise error(401, "error.unauthorised")
    with db.connect() as conn:
        workflow.write_log(conn, account, "LOGIN", "account", account.account_id)
    return {"token": issue_token(account), "account": account.__dict__}


# Any signed-in account ----------------------------------------------------------
@app.get("/api/me")
def me(account: Account = Depends(current_account)):
    return {
        "account": account.__dict__,
        "visible_classifications": account.visible_classifications,
        "menu": menu_for(account.role, account.interface),
    }


@app.get("/api/notifications")
def notifications(account: Account = Depends(current_account)):
    """Bell (to-dos, date reminders, progress updates) and the messages tray, from one event source.

    to-dos: requests at my step and corrections addressed to me; reminders: dates of versions in force;
    progress: actions by other accounts on requests that concern me; messages: business-unit consultations and feedback.
    """
    from datetime import timedelta
    from . import timeline
    from .platform_api import _brief
    today = timeline.demo_date()
    todo, reminders, activity, messages = [], [], [], []
    with db.connect() as conn:
        if account.party:
            for r in conn.execute("SELECT * FROM request WHERE current_handler_dept = %s AND workflow_stage = ANY(%s)"
                                  " ORDER BY updated_at DESC", (account.department, PARTY_STAGES[account.party])).fetchall():
                b = _brief(conn, r, account, today)
                todo.append({k: b[k] for k in ("request_id", "request_type", "workflow_stage", "title", "title_zh", "status")}
                            | {"kind": "REQUEST"})
            for r in conn.execute("SELECT c.request_id, r.request_type, r.title, r.details->>'title_zh' AS title_zh, c.field_code"
                                  " FROM correction c JOIN request r USING (request_id) WHERE c.status='OPEN' AND c.to_dept=%s"
                                  " ORDER BY c.raised_at DESC", (account.department,)).fetchall():
                todo.append({**r, "workflow_stage": "CORRECTION", "status": "CORRECTION", "kind": "CORRECTION"})
            scope = "a.owner_dept = %(dept)s" if account.party == "VS" else "TRUE"
        else:
            scope = "v.classification = ANY(%(cls)s) AND v.asset_id LIKE 'INT-%%'"
        rows = conn.execute(
            "SELECT v.asset_id, v.version_number, v.title_en, v.title_zh, v.effective_date, v.expiry_date, v.next_review_date,"
            f" v.lifecycle_status FROM asset_version v JOIN asset a USING (asset_id) WHERE {scope}"
            " AND v.lifecycle_status IN ('EFFECTIVE','PENDING_EFFECTIVE')",
            {"dept": account.department, "cls": account.visible_classifications}).fetchall()
        for r in rows:
            for kind, d in (("EFFECTIVE_SOON", r["effective_date"]), ("EXPIRY_SOON", r["expiry_date"]),
                            ("REVIEW_DUE", r["next_review_date"])):
                if not d or (not account.party and kind != "EFFECTIVE_SOON"):
                    continue
                days = (d - today).days
                if kind == "REVIEW_DUE" and days < 0:
                    kind = "REVIEW_OVERDUE"
                elif not 0 <= days <= 30:
                    continue
                reminders.append({"kind": kind, "date": d.isoformat(), "asset_id": r["asset_id"],
                                  "version_number": r["version_number"], "title": r["title_en"], "title_zh": r["title_zh"]})
        if account.party:
            mine = ("r.owner_dept = %(dept)s" if account.party == "VS" else
                    "EXISTS (SELECT 1 FROM audit_log m WHERE m.object_type='request' AND m.object_id=r.request_id"
                    " AND m.actor_account=%(me)s)")
            for x in conn.execute(
                    "SELECT l.object_id AS request_id, l.occurred_at, l.actor_account, l.before_value->>'workflow_stage' AS stage,"
                    " l.after_value->>'action' AS action, r.title, r.details->>'title_zh' AS title_zh FROM audit_log l"
                    f" JOIN request r ON r.request_id = l.object_id WHERE l.object_type='request' AND l.action='WORKFLOW_ACTION'"
                    f" AND l.actor_account IS DISTINCT FROM %(me)s AND {mine} ORDER BY l.log_id DESC LIMIT 12",
                    {"dept": account.department, "me": account.account_id}).fetchall():
                activity.append({**x, "date": x["occurred_at"].date().isoformat()})
            for c in conn.execute("SELECT consultation_id, type, question, created_at FROM consultation"
                                  " WHERE handler_dept=%s AND status='SUBMITTED' ORDER BY created_at DESC",
                                  (account.department,)).fetchall():
                # policy queries go to the value stream; term and graph feedback to Knowledge Management
                messages.append({"kind": c["type"], "id": c["consultation_id"], "text": c["question"],
                                 "date": c["created_at"].date().isoformat(),
                                 "to": "policy_queries" if c["type"] == "POLICY_QUERY" else "term_graph_feedback"})
            if account.party in ("KM", "TT"):
                from . import ops_api
                for t in ops_api.tickets(account):
                    if account.party == "KM" and t["status"] != "DONE":
                        messages.append({"kind": "TICKET", "id": str(t["turn_id"]), "text": t["question"],
                                         "date": t["created_at"].date().isoformat(), "to": "feedback_tickets"})
                    if account.party == "TT" and t["action"] == "FIX_INDEX":
                        messages.append({"kind": "FIX_INDEX", "id": str(t["turn_id"]), "text": t["question"],
                                         "date": t["done_at"].date().isoformat(), "to": "retrieval_quality"})
                if account.party == "KM":
                    for g in ops_api.gaps(account)["open"]:
                        messages.append({"kind": "GAP", "id": g["key"], "text": g["question"],
                                         "date": g["last"].date().isoformat(), "to": "knowledge_gaps"})
        else:
            for c in conn.execute("SELECT consultation_id, type, question, updated_at FROM consultation WHERE created_by=%s"
                                  " AND status='ANSWERED' ORDER BY updated_at DESC LIMIT 10", (account.account_id,)).fetchall():
                messages.append({"kind": "ANSWERED", "id": c["consultation_id"], "text": c["question"],
                                 "date": c["updated_at"].date().isoformat(), "to": "my_consultations"})
    messages.sort(key=lambda m: m["date"], reverse=True)
    return {"todo": todo, "reminders": sorted(reminders, key=lambda x: x["date"]), "activity": activity,
            "messages": messages}


@app.get("/api/assets")
def assets(account: Account = Depends(current_account)):
    """Asset versions the account may see. The classification filter is applied in the query."""
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT v.version_id, v.asset_id, v.title_en, v.title_zh, v.version_number, v.classification,"
            " v.lifecycle_status, v.region, a.owner_dept FROM asset_version v JOIN asset a USING (asset_id)"
            " WHERE v.classification = ANY(%s) ORDER BY v.asset_id, v.version_number",
            (account.visible_classifications,),
        ).fetchall()
        hidden = conn.execute(
            "SELECT count(*) AS n FROM asset_version WHERE NOT (classification = ANY(%s))",
            (account.visible_classifications,),
        ).fetchone()["n"]
    return {"items": rows, "outside_access_count": hidden}


# Platform only ------------------------------------------------------------------
@app.get("/api/requests")
def list_requests(account: Account = Depends(platform_only)):
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM request ORDER BY updated_at DESC").fetchall()
        for r in rows:
            r["allowed_actions"] = workflow.allowed_actions(conn, account, r)
    return rows


class NewRequest(BaseModel):
    request_type: str
    title: str


@app.post("/api/requests", status_code=201)
def create_request(body: NewRequest, account: Account = Depends(require_party("VS"))):
    with db.connect() as conn:
        return workflow.create_request(conn, account, body.request_type, body.title)


class ActionBody(BaseModel):
    action: str
    reason: str | None = None


@app.post("/api/requests/{request_id}/actions")
def request_action(request_id: str, body: ActionBody, account: Account = Depends(platform_only)):
    with db.connect() as conn:
        return workflow.apply_action(conn, account, request_id, body.action, body.reason)


@app.get("/api/audit-log")
def audit_log(lang: str = "en", account: Account = Depends(platform_only)):
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM audit_log ORDER BY log_id DESC LIMIT 200").fetchall()
    for r in rows:
        r["actor_display"] = knowledge.actor_display(r["actor_account"], lang, r["actor_component"])
    return rows
