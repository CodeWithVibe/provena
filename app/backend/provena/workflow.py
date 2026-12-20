"""Request workflow, enforced by the workflow_transition table in the database."""
from datetime import datetime, timezone

from psycopg.types.json import Jsonb

from . import knowledge
from .auth import Account, error

TERMINAL = {"COMPLETED", "RECALLED"}


def handler_dept(stage: str, owner_dept: str) -> str | None:
    if stage in TERMINAL:
        return None
    party = knowledge.workflow()["handler_party"][stage]
    if party == "VS":
        return owner_dept
    return knowledge.demo_accounts()["party_department"][party]


def write_log(conn, account: Account | None, action: str, object_type: str, object_id: str,
              before=None, after=None, reason: str | None = None, component: str | None = None) -> None:
    conn.execute(
        "INSERT INTO audit_log (actor_kind, actor_account, actor_component, action, object_type, object_id,"
        " before_value, after_value, reason) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
        ("ACCOUNT" if account else "SYSTEM", account.account_id if account else None, component, action,
         object_type, object_id, Jsonb(before) if before is not None else None,
         Jsonb(after) if after is not None else None, reason),
    )


def create_request(conn, account: Account, request_type: str, title: str, owner_dept: str | None = None) -> dict:
    if request_type not in knowledge.enum_values("request_type"):
        raise error(422, "error.invalid_transition")
    year = datetime.now(timezone.utc).year
    seq = conn.execute("SELECT nextval('request_seq') AS n").fetchone()["n"]
    request_id = f"REQ-{year}-{seq:04d}"
    row = conn.execute(
        "INSERT INTO request (request_id, request_type, workflow_stage, owner_dept, current_handler_dept,"
        " title, created_by) VALUES (%s,%s,'SUBMISSION',%s,%s,%s,%s) RETURNING *",
        (request_id, request_type, owner_dept or account.department, owner_dept or account.department, title,
         account.account_id),
    ).fetchone()
    write_log(conn, account, "CREATE_REQUEST", "request", request_id,
              after={"request_type": request_type, "workflow_stage": "SUBMISSION"})
    return row


def apply_action(conn, account: Account, request_id: str, action: str, reason: str | None) -> dict:
    req = conn.execute("SELECT * FROM request WHERE request_id = %s FOR UPDATE", (request_id,)).fetchone()
    if req is None:
        raise error(404, "error.not_found")
    # A value stream acts only on its own requests
    if account.party == "VS" and req["owner_dept"] != account.department:
        raise error(403, "error.forbidden")
    t = conn.execute(
        "SELECT to_stage FROM workflow_transition WHERE request_type=%s AND from_stage=%s AND action=%s"
        " AND actor_party=%s",
        (req["request_type"], req["workflow_stage"], action, account.party),
    ).fetchone()
    if t is None:
        raise error(409, "error.invalid_transition")
    if action in ("RETURN", "RECALL") and not (reason or "").strip():
        raise error(422, "error.reason_required")
    to_stage = t["to_stage"]
    row = conn.execute(
        "UPDATE request SET workflow_stage=%s, current_handler_dept=%s, return_count=return_count+%s,"
        " updated_at=now() WHERE request_id=%s RETURNING *",
        (to_stage, handler_dept(to_stage, req["owner_dept"]), 1 if action == "RETURN" else 0, request_id),
    ).fetchone()
    write_log(conn, account, "WORKFLOW_ACTION", "request", request_id,
              before={"workflow_stage": req["workflow_stage"]},
              after={"workflow_stage": to_stage, "action": action}, reason=reason)
    if action in ("RETURN", "RECALL"):
        conn.execute("INSERT INTO discussion_message (request_id, account_id, kind, text) VALUES (%s,%s,'SYSTEM',%s)",
                     (request_id, account.account_id, f"{action}|{req['workflow_stage']}|{reason.strip()}"))
    if action == "RELEASE":     # every release leaves a record the tech team can roll back before it takes effect
        rel = request_id.replace("REQ-", "REL-")
        # two-step release: Knowledge Management decides, the tech team executes it in Release records
        conn.execute("INSERT INTO release (release_id, request_id, status) VALUES (%s,%s,'PENDING')"
                     " ON CONFLICT (release_id) DO UPDATE SET status='PENDING'", (rel, request_id))
    return row


def allowed_actions(conn, account: Account, req: dict) -> list[str]:
    if account.party == "VS" and req["owner_dept"] != account.department:
        return []
    rows = conn.execute(
        "SELECT action FROM workflow_transition WHERE request_type=%s AND from_stage=%s AND actor_party=%s"
        " ORDER BY action",
        (req["request_type"], req["workflow_stage"], account.party),
    ).fetchall()
    return [r["action"] for r in rows]
