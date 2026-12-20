"""The workflow transition table is enforced by the backend."""
from conftest import KM, TT, VS, login


def _new(client, request_type="NEW_ASSET"):
    r = client.post("/api/requests", headers=login(client, VS), json={"request_type": request_type, "title": "Test"})
    assert r.status_code == 201, r.text
    return r.json()["request_id"]


def _act(client, account, rid, action, reason=None):
    return client.post(f"/api/requests/{rid}/actions", headers=login(client, account),
                       json={"action": action, "reason": reason})


def test_full_lifecycle_by_the_right_roles(client):
    rid = _new(client)
    steps = [(VS, "SUBMIT", "CATALOGUING", "RC_KM"), (KM, "COMPLETE_CATALOGUING", "APPROVAL", "RC_FCC"),
             (VS, "APPROVE", "INGESTION", "KDE"), (TT, "COMPLETE_INGESTION", "ACCEPTANCE", "RC_KM"),
             (KM, "ACCEPT", "RELEASE", "RC_KM"), (KM, "RELEASE", "COMPLETED", None)]
    for account, action, stage, handler in steps:
        r = _act(client, account, rid, action)
        assert r.status_code == 200, (action, r.text)
        assert r.json()["workflow_stage"] == stage
        assert r.json()["current_handler_dept"] == handler


def test_wrong_role_or_wrong_stage_is_rejected(client):
    rid = _new(client)
    assert _act(client, KM, rid, "SUBMIT").status_code == 409          # not the submitter's party
    assert _act(client, VS, rid, "APPROVE").status_code == 409         # skipping a stage
    assert _act(client, VS, rid, "SUBMIT").status_code == 200
    assert _act(client, VS, rid, "SUBMIT").status_code == 409          # cannot repeat
    assert _act(client, TT, rid, "COMPLETE_INGESTION").status_code == 409
    assert _act(client, VS, rid, "NOT_AN_ACTION").status_code == 409


def test_return_needs_reason_and_goes_back_one_step(client):
    rid = _new(client)
    _act(client, VS, rid, "SUBMIT")
    assert _act(client, KM, rid, "RETURN").status_code == 422
    r = _act(client, KM, rid, "RETURN", "Owner field is missing")
    assert r.json()["workflow_stage"] == "SUBMISSION"
    assert r.json()["return_count"] == 1
    assert r.json()["current_handler_dept"] == "RC_FCC"


def test_recall_needs_reason_and_ends_the_request(client):
    rid = _new(client)
    _act(client, VS, rid, "SUBMIT")
    assert _act(client, VS, rid, "RECALL").status_code == 422
    assert _act(client, VS, rid, "RECALL", "Superseded by a newer draft").json()["workflow_stage"] == "RECALLED"
    assert _act(client, KM, rid, "COMPLETE_CATALOGUING").status_code == 409


def test_field_change_has_its_own_pathway(client):
    rid = _new(client, "FIELD_CHANGE")
    assert _act(client, VS, rid, "SUBMIT").json()["workflow_stage"] == "ASSESSMENT"
    assert _act(client, KM, rid, "COMPLETE_CATALOGUING").status_code == 409


def test_todo_list_follows_the_handler(client):
    rid = _new(client)
    _act(client, VS, rid, "SUBMIT")
    km_todo = client.get("/api/notifications", headers=login(client, KM)).json()["todo"]
    tt_todo = client.get("/api/notifications", headers=login(client, TT)).json()["todo"]
    assert rid in {t["request_id"] for t in km_todo}
    assert rid not in {t["request_id"] for t in tt_todo}


def test_operation_log_uses_role_account_display(client):
    rid = _new(client)
    _act(client, VS, rid, "SUBMIT")
    logs = client.get("/api/audit-log?lang=zh", headers=login(client, KM)).json()
    mine = [entry for entry in logs if entry["object_id"] == rid]
    assert mine[0]["actor_display"] == "价值流演示账号（风险与合规部 / 金融犯罪合规）"
    assert mine[0]["after_value"]["workflow_stage"] == "CATALOGUING"
    en = client.get("/api/audit-log?lang=en", headers=login(client, KM)).json()
    assert any(e["actor_display"] == "Value Stream Demo Account (Risk & Compliance / Financial Crime Compliance)"
               for e in en)
    assert all("AI" not in e["actor_display"] for e in logs)
