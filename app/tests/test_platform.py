"""Platform rules: field ownership, review steps are read-only, required fields, discussion on return."""
import pytest
from fastapi.testclient import TestClient

from provena import db
from provena.auth import get_account, issue_token
from provena.main import app

C = TestClient(app)


@pytest.fixture(scope="module", autouse=True)
def data():
    from provena import demo, ingest, timeline
    with db.connect() as c:
        ingest.ingest_all(c, timeline.demo_date(), external=False)
        demo.seed_requests(c)


def h(a):
    return {"Authorization": f"Bearer {issue_token(get_account(a))}"}


def _cleanup(rid):
    with db.connect() as c:
        c.execute("DELETE FROM audit_log WHERE object_id=%s", (rid,))
        c.execute("DELETE FROM request WHERE request_id=%s", (rid,))


def test_full_rules_on_a_new_version():
    rid = C.post("/api/platform/requests", headers=h("fcc-vs-demo"), json={"request_type": "NEW_VERSION", "asset_id": "INT-FAQ"}).json()["request_id"]
    try:
        # the value stream cannot fill a knowledge management field
        assert C.patch(f"/api/platform/requests/{rid}", headers=h("fcc-vs-demo"), json={"details": {"classification": "PUBLIC"}}).status_code == 403
        # a new version needs its revision table before submission
        r = C.post(f"/api/platform/requests/{rid}/actions", headers=h("fcc-vs-demo"), json={"action": "SUBMIT"})
        assert r.status_code == 422 and "revision_table" in r.json()["detail"]["fields"]
        rev = [{"clause": "2.1", "change": "MODIFIED", "summary": "x"}]
        assert C.patch(f"/api/platform/requests/{rid}", headers=h("fcc-vs-demo"), json={"details": {"revision_table": rev}}).status_code == 200
        assert C.post(f"/api/platform/requests/{rid}/actions", headers=h("fcc-vs-demo"), json={"action": "SUBMIT"}).status_code == 200
        # the tech team cannot act at cataloguing; knowledge management can
        assert C.post(f"/api/platform/requests/{rid}/actions", headers=h("kde-tt-demo"), json={"action": "COMPLETE_CATALOGUING"}).status_code in (409, 422)
    finally:
        _cleanup(rid)


def test_return_needs_reason_and_lands_in_discussion():
    rid = C.post("/api/platform/requests", headers=h("fcc-vs-demo"), json={"request_type": "EXTENSION", "asset_id": "INT-FAQ"}).json()["request_id"]
    try:
        assert C.post(f"/api/platform/requests/{rid}/actions", headers=h("fcc-vs-demo"), json={"action": "SUBMIT"}).status_code == 200
        # the value stream cannot edit once it has moved to cataloguing
        assert C.patch(f"/api/platform/requests/{rid}", headers=h("fcc-vs-demo"), json={"details": {"region": ["ALL"]}}).status_code == 409
        km = h("rc-km-demo")
        assert C.post(f"/api/platform/requests/{rid}/actions", headers=km, json={"action": "RETURN"}).status_code == 422
        assert C.post(f"/api/platform/requests/{rid}/actions", headers=km, json={"action": "RETURN", "reason": "add review"}).status_code == 200
        msgs = C.get(f"/api/platform/requests/{rid}/messages", headers=km).json()
        assert msgs[-1]["kind"] == "SYSTEM" and msgs[-1]["text"].endswith("add review")
        d = C.get(f"/api/platform/requests/{rid}", headers=h("fcc-vs-demo")).json()
        assert d["steps"][0]["returned"] and d["steps"][0]["attempt"] == 2 and d["editable"]
    finally:
        _cleanup(rid)


def test_approval_is_review_only():
    d = C.get("/api/platform/requests/REQ-2026-0002", headers=h("fcc-vs-demo")).json()
    assert d["workflow_stage"] == "APPROVAL" and not d["editable"] and "APPROVE" in d["allowed_actions"]
    assert C.patch("/api/platform/requests/REQ-2026-0002", headers=h("fcc-vs-demo"), json={"details": {"title_zh": "x"}}).status_code == 409


def test_business_units_cannot_use_the_platform():
    assert C.get("/api/platform/requests", headers=h("cb-rm-demo")).status_code == 403


def test_operations_only_knowledge_management_disposes():
    turn = C.get("/api/platform/ops/tickets", headers=h("rc-km-demo")).json()[0]["turn_id"]
    assert C.post(f"/api/platform/ops/quality/review/{turn}", headers=h("fcc-vs-demo"), json={"verdict": "CORRECT"}).status_code == 403
    assert C.post(f"/api/platform/ops/quality/review/{turn}", headers=h("rc-km-demo"), json={"verdict": "WRONG"}).status_code == 200
    assert C.post(f"/api/platform/ops/ticket/{turn}", headers=h("rc-km-demo"), json={"action": "TO_FAQ", "note": "x"}).status_code == 200
    assert all(t["status"] == "DONE" for t in C.get("/api/platform/ops/tickets", headers=h("rc-km-demo")).json() if t["turn_id"] == turn)
    a = C.get("/api/platform/ops/adoption", headers=h("rc-km-demo")).json()
    assert len(a["trend"]) == 6 and a["funnel"][0]["key"] == "asked" and 0 <= a["kpis"]["first_contact_resolution"] <= 100


def test_tech_release_rollback_and_permissions():
    rel = C.get("/api/platform/tech/releases", headers=h("kde-tt-demo")).json()
    pending = [r for r in rel if r["status"] == "RELEASED" and r["lifecycle_status"] == "PENDING_EFFECTIVE"]
    if not pending:
        return
    rid = pending[0]["release_id"]
    assert C.post(f"/api/platform/tech/releases/{rid}/rollback", headers=h("rc-km-demo"), json={"reason": "x"}).status_code == 403
    assert C.post(f"/api/platform/tech/releases/{rid}/rollback", headers=h("kde-tt-demo"), json={}).status_code == 422
    assert C.post(f"/api/platform/tech/releases/{rid}/rollback", headers=h("kde-tt-demo"), json={"reason": "parse error"}).json()["status"] == "ROLLED_BACK"
    assert C.post(f"/api/platform/tech/releases/{rid}/rerelease", headers=h("kde-tt-demo"), json={}).json()["status"] == "RELEASED"
    v = C.get("/api/platform/tech/versions", headers=h("kde-tt-demo")).json()
    assert v and all("issues" in x for x in v)
    assert C.get("/api/platform/tech/versions", headers=h("cb-rm-demo")).status_code == 403


def test_correction_routes_to_field_owner():
    vs, km = h("fcc-vs-demo"), h("rc-km-demo")
    rid = "REQ-2026-0006"                                       # at cataloguing (Knowledge Management)
    # Knowledge Management questions a value-stream field: it goes to the value stream, the request stays put
    cid = C.post(f"/api/platform/requests/{rid}/corrections", headers=km, json={"field_code": "effective_date", "reason": "wrong quarter"}).json()["correction_id"]
    assert C.post(f"/api/platform/requests/{rid}/corrections", headers=km, json={"field_code": "classification", "reason": "x"}).status_code == 422
    assert C.post(f"/api/platform/corrections/{cid}/fix", headers=km, json={"value": "2027-04-01"}).status_code == 409
    assert C.get(f"/api/platform/requests/{rid}", headers=km).json()["open_corrections"] == 1
    assert any(t["workflow_stage"] == "CORRECTION" for t in C.get("/api/notifications", headers=vs).json()["todo"])
    assert C.post(f"/api/platform/corrections/{cid}/fix", headers=vs, json={"value": "2027-04-01"}).status_code == 200
    d = C.get(f"/api/platform/requests/{rid}", headers=km).json()
    assert d["workflow_stage"] == "CATALOGUING" and d["details"]["effective_date"] == "2027-04-01" and d["open_corrections"] == 0


def test_field_change_end_to_end():
    vs, km, tt = h("fcc-vs-demo"), h("rc-km-demo"), h("kde-tt-demo")
    rid = C.post("/api/platform/requests", headers=vs, json={"request_type": "FIELD_CHANGE", "title": "监管来源"}).json()["request_id"]
    act = lambda who, a: C.post(f"/api/platform/requests/{rid}/actions", headers=who, json={"action": a})
    assert act(vs, "SUBMIT").status_code == 422                    # English name and reason missing
    C.patch(f"/api/platform/requests/{rid}", headers=vs, json={"details": {"fc_label_en": "Regulatory source", "fc_reason": "audit"}})
    assert act(vs, "SUBMIT").status_code == 200
    C.patch(f"/api/platform/requests/{rid}", headers=km, json={"details": {"fc_code": "regulatory_source", "fc_type": "STRING", "fc_filled_by": "VS"}})
    assert act(km, "COMPLETE_ASSESSMENT").status_code == 200
    assert act(vs, "APPROVE").status_code == 200
    assert act(tt, "COMPLETE_IMPLEMENTATION").status_code == 200
    b = C.get(f"/api/platform/requests/{rid}/backfill", headers=vs).json()
    assert b["editable"] and b["rows"]
    vid = b["rows"][0]["version_id"]
    assert C.put(f"/api/platform/requests/{rid}/backfill", headers=vs, json={"values": {vid: "FATF"}}).status_code == 200
    assert act(vs, "COMPLETE_BACKFILL").status_code == 200
    assert act(km, "ENABLE").status_code == 200
    reg = C.get("/api/platform/tech/fields", headers=tt).json()["registry"]
    assert any(r["field_code"] == "regulatory_source" and r["status"] == "ACTIVE" for r in reg)


def test_demo_clock_switches_versions_and_back():
    tt = h("kde-tt-demo")
    v = {r["version_id"]: r["lifecycle_status"] for r in C.get("/api/platform/tech/versions", headers=tt).json()}
    assert v.get("INT-CDD-PRO@3.2") == "PENDING_EFFECTIVE"
    r = C.post("/api/platform/tech/clock", headers=tt, json={"day": "2027-02-02"}).json()
    assert any(c["version_id"] == "INT-CDD-PRO@3.2" and c["to"] == "EFFECTIVE" for c in r["changes"])
    v = {x["version_id"]: x["lifecycle_status"] for x in C.get("/api/platform/tech/versions", headers=tt).json()}
    assert v["INT-CDD-PRO@3.1"] == "SUPERSEDED"
    C.post("/api/platform/tech/clock", headers=tt, json={"day": None})
    v = {x["version_id"]: x["lifecycle_status"] for x in C.get("/api/platform/tech/versions", headers=tt).json()}
    assert v["INT-CDD-PRO@3.2"] == "PENDING_EFFECTIVE" and v["INT-CDD-PRO@3.1"] == "EFFECTIVE"
    assert C.post("/api/platform/tech/clock", headers=h("rc-km-demo"), json={"day": None}).status_code == 403


def test_eval_set_upload_is_checked_and_km_only():
    km = h("rc-km-demo")
    assert len(C.get("/api/platform/ops/eval-sets", headers=km).json()) >= 1
    good = "id,category,question,expect,gold,facts,account\nX01,DEFINITION,What is CDD?,ANSWER,,,cb-rm-demo\n"
    bad = "id,category,question,expect,gold,facts,account\nX01,DEFINITION,,MAYBE,INT-NOPE@1#9,,nobody\n"
    assert C.post("/api/platform/ops/eval-sets?version=t1", headers=h("kde-tt-demo"), content=good).status_code == 403
    r = C.post("/api/platform/ops/eval-sets?version=t2", headers=km, content=bad).json()
    assert not r["ok"] and len(r["problems"]) >= 3
    assert C.post("/api/platform/ops/eval-sets?version=t3", headers=km, content=good).json()["ok"]
    assert C.post("/api/platform/ops/eval-sets/t3/activate", headers=km).status_code == 200
    assert [s["eval_version"] for s in C.get("/api/platform/ops/eval-sets", headers=km).json() if s["status"] == "ACTIVE"] == ["t3"]


def test_reset_returns_the_demo_to_its_starting_state(monkeypatch):
    from provena import demo, graph, models, timeline
    monkeypatch.setattr(models, "embed", lambda texts, batch_size=16: [[0.0] * 1023 + [1.0] for _ in texts])
    monkeypatch.setattr(graph, "build", lambda conn: {})
    with db.connect() as c:
        c.execute("INSERT INTO app_setting (key, value) VALUES ('demo_clock','2030-01-01')"
                  " ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value")
        c.execute("INSERT INTO ops_item (kind, item_key, status) VALUES ('GAP','Gx','DONE') ON CONFLICT DO NOTHING")
        c.execute("UPDATE request SET workflow_stage='COMPLETED' WHERE request_id LIKE 'REQ-%%-0006'")
        c.commit()
        demo.reset(c, external=False)
    assert C.post("/api/platform/tech/reset-demo", headers=h("rc-km-demo")).status_code == 403
    with db.connect() as c:
        assert c.execute("SELECT count(*) AS n FROM request").fetchone()["n"] == 7
        assert c.execute("SELECT workflow_stage FROM request WHERE request_id LIKE 'REQ-%%-0006'").fetchone()["workflow_stage"] == "CATALOGUING"
        assert c.execute("SELECT count(*) AS n FROM ops_item").fetchone()["n"] == 0
        assert c.execute("SELECT count(*) AS n FROM chunk WHERE embedding IS NULL").fetchone()["n"] == 0
    assert timeline._override is None


def test_audit_log_and_answer_trace_are_for_governance_roles_only():
    for a in ("rc-km-demo", "kde-tt-demo"):
        r = C.get("/api/platform/audit?action=CREATE_REQUEST", headers=h(a))
        assert r.status_code == 200 and all(i["action"] == "CREATE_REQUEST" for i in r.json()["items"])
        assert C.get("/api/platform/audit/answers", headers=h(a)).status_code == 200
    for a in ("fcc-vs-demo", "cb-rm-demo"):
        assert C.get("/api/platform/audit", headers=h(a)).status_code == 403
        assert C.get("/api/platform/audit/answers", headers=h(a)).status_code == 403
    r = C.get("/api/platform/audit?account_id=SYSTEM", headers=h("rc-km-demo")).json()
    assert all(i["actor_kind"] == "SYSTEM" for i in r["items"])


def test_gap_handed_to_the_value_stream_becomes_a_linked_draft():
    r = C.post("/api/platform/ops/gap/G-test", headers=h("rc-km-demo"),
               json={"action": "ASK_VALUE_STREAM", "question": "PEP approval?", "asset_id": "INT-EDD-STD", "note": "n"})
    rid = r.json()["request_id"]
    try:
        d = C.get(f"/api/platform/requests/{rid}", headers=h("fcc-vs-demo")).json()
        assert d["request_type"] == "NEW_VERSION" and d["workflow_stage"] == "SUBMISSION" and d["asset_id"] == "INT-EDD-STD"
        msgs = C.get(f"/api/platform/requests/{rid}/messages", headers=h("fcc-vs-demo")).json()
        assert any(m["text"].startswith("FROM_GAP|G-test|") for m in msgs)
        new = C.post("/api/platform/ops/ticket/999999", headers=h("rc-km-demo"),
                     json={"action": "ASK_VALUE_STREAM", "question": "PEP approval?"}).json()["request_id"]
        assert C.get(f"/api/platform/requests/{new}", headers=h("fcc-vs-demo")).json()["request_type"] == "NEW_ASSET"
        _cleanup(new)
    finally:
        _cleanup(rid)
        with db.connect() as c:
            c.execute("DELETE FROM ops_item WHERE item_key IN ('G-test','999999')")


def test_enabled_extension_field_reaches_the_standard_page_and_source_cards():
    from provena import answer
    with db.connect() as c:
        c.execute("INSERT INTO field_registry (entity, field_code, scope, data_type, filled_by, status, standard_version,"
                  " label_en, label_zh, request_id) SELECT 'asset_version','x_test','EXTENSION','string','VS','ACTIVE',"
                  " standard_version,'Test field','测试字段','REQ-x' FROM metadata_standard_version LIMIT 1")
        c.commit()
        try:
            std = C.get("/api/platform/metadata-standard", headers=h("rc-km-demo")).json()
            assert any(f["code"] == "x_test" and f["extension"] for f in std["entities"]["asset_version"])
            assert answer.extras(c, {"x_test": "abc"}) == [{"label_en": "Test field", "label_zh": "测试字段", "value": "abc"}]
            assert answer.extras(c, {"x_test": ""}) == []
        finally:
            c.execute("DELETE FROM field_registry WHERE field_code='x_test'")
            c.commit()


def _fill(rid, account):
    """Give every required field of the account's party a valid value."""
    d = C.get(f"/api/platform/requests/{rid}", headers=h(account)).json()
    from provena import knowledge
    vals = {}
    for f in d["fields"]:
        if f["filled_by"] == get_account(account).party and f["required"] and f["value"] in (None, "", []):
            opts = knowledge.enum_values(f["enum"]) if f.get("enum") else None
            vals[f["code"]] = ([opts[0]] if f["type"] == "enum_multi" else opts[0]) if opts else (
                "2026-01-01" if f["type"] == "date" else 1 if f["type"] == "integer" else "x")
    if vals:
        assert C.patch(f"/api/platform/requests/{rid}", headers=h(account), json={"details": vals}).status_code == 200


def test_ingested_file_stays_hidden_until_the_release_is_executed(monkeypatch):
    from datetime import date
    from provena import models, retrieval
    monkeypatch.setattr(models, "embed", lambda texts, batch_size=16: [[1.0] + [0.0] * 1023 for _ in texts])
    monkeypatch.setattr(models, "rerank", lambda q, texts: [1.0 for _ in texts])
    monkeypatch.setattr(retrieval, "graph_search", lambda *a, **k: [])

    with db.connect() as c:
        rid = c.execute("SELECT request_id FROM request WHERE request_id LIKE 'REQ-%%-0004'").fetchone()["request_id"]
    _fill(rid, "kde-tt-demo")
    assert C.post(f"/api/platform/requests/{rid}/actions", headers=h("kde-tt-demo"), json={"action": "COMPLETE_INGESTION"}).status_code == 200
    with db.connect() as c:
        v = c.execute("SELECT * FROM asset_version WHERE version_id='INT-NEW-0004@1.0'").fetchone()
        assert v["lifecycle_status"] == "APPROVED" and v["chunk_count"] >= 8 and v["index_status"] == "STAGING"
        later = v["effective_date"]
        q = "correspondent relationship shell banks respondent senior management approval"
        assert not any(x.asset_id == "INT-NEW-0004" for x in retrieval.search(c, q, ["PUBLIC", "GENERAL"], later).hits)
    for a in ("ACCEPT", "RELEASE"):
        assert C.post(f"/api/platform/requests/{rid}/actions", headers=h("rc-km-demo"), json={"action": a}).status_code == 200
    rel = rid.replace("REQ-", "REL-")
    assert C.post(f"/api/platform/tech/releases/{rel}/execute", headers=h("kde-tt-demo"), json={}).status_code == 200
    with db.connect() as c:
        assert c.execute("SELECT lifecycle_status FROM asset_version WHERE version_id='INT-NEW-0004@1.0'").fetchone()["lifecycle_status"] == "PENDING_EFFECTIVE"
        hits = retrieval.search(c, q, ["PUBLIC", "GENERAL"], later).hits
        assert any(x.asset_id == "INT-NEW-0004" and x.clause_no for x in hits)
        assert not any(x.asset_id == "INT-NEW-0004" for x in retrieval.search(c, q, ["PUBLIC", "GENERAL"], date(2026, 12, 1)).hits)
    # rollback before it takes effect hides it again
    assert C.post(f"/api/platform/tech/releases/{rel}/rollback", headers=h("kde-tt-demo"), json={"reason": "r"}).status_code == 200
    with db.connect() as c:
        assert not any(x.asset_id == "INT-NEW-0004" for x in retrieval.search(c, q, ["PUBLIC", "GENERAL"], later).hits)


def test_new_version_without_a_file_keeps_the_previous_text(monkeypatch):
    from provena import models
    monkeypatch.setattr(models, "embed", lambda texts, batch_size=16: [[1.0] + [0.0] * 1023 for _ in texts])
    with db.connect() as c:
        rid = c.execute("SELECT request_id FROM request WHERE request_id LIKE 'REQ-%%-0006'").fetchone()["request_id"]
        c.execute("UPDATE request SET workflow_stage='INGESTION', current_handler_dept='KDE' WHERE request_id=%s", (rid,))
        c.commit()
    _fill(rid, "kde-tt-demo")
    assert C.post(f"/api/platform/requests/{rid}/actions", headers=h("kde-tt-demo"), json={"action": "COMPLETE_INGESTION"}).status_code == 200
    with db.connect() as c:
        old = c.execute("SELECT count(*) AS n FROM chunk WHERE version_id='INT-FAQ@1.0'").fetchone()["n"]
        new = c.execute("SELECT count(*) AS n, bool_and(lifecycle_status='APPROVED') AS staged FROM chunk WHERE version_id='INT-FAQ@1.1'").fetchone()
        assert new["n"] == old and new["staged"]


def test_home_indicators_are_per_party_and_link_to_their_pages():
    for a, keys in (("fcc-vs-demo", ["todo", "returned", "effective_30", "review_overdue"]),
                    ("rc-km-demo", ["todo", "not_ready", "open_gaps", "open_tickets"]),
                    ("kde-tt-demo", ["todo", "pending_releases", "parsing_to_check", "services_down"])):
        r = C.get("/api/platform/home-stats", headers=h(a)).json()
        assert [x["key"] for x in r] == keys and all(x["to"] and isinstance(x["value"], int) for x in r)
    assert C.get("/api/platform/home-stats", headers=h("cb-rm-demo")).status_code == 403


def test_a_draft_can_be_withdrawn_with_a_reason_and_stays_traceable():
    rid = C.post("/api/platform/requests", headers=h("fcc-vs-demo"), json={"request_type": "EXTENSION", "asset_id": "INT-FAQ"}).json()["request_id"]
    try:
        todo = C.get("/api/platform/requests?box=todo", headers=h("fcc-vs-demo")).json()
        assert next(r for r in todo if r["request_id"] == rid)["status"] == "DRAFT"
        assert "RECALL" in C.get(f"/api/platform/requests/{rid}", headers=h("fcc-vs-demo")).json()["allowed_actions"]
        act = lambda a, reason=None: C.post(f"/api/platform/requests/{rid}/actions", headers=h(a), json={"action": "RECALL", "reason": reason})
        assert act("fcc-vs-demo").status_code == 422          # a reason is required
        assert act("rc-km-demo", "x").status_code == 409       # only the value stream withdraws
        assert act("fcc-vs-demo", "Duplicate draft").status_code == 200
        life = C.get("/api/platform/requests?box=lifecycle", headers=h("fcc-vs-demo")).json()
        row = next(r for r in life if r["request_id"] == rid)
        assert row["status"] == "RECALLED" and row["group"] == "RECALLED"
        assert rid not in [r["request_id"] for r in C.get("/api/platform/requests?box=todo", headers=h("fcc-vs-demo")).json()]
    finally:
        with db.connect() as c:
            c.execute("DELETE FROM discussion_message WHERE request_id=%s", (rid,))
        _cleanup(rid)


def test_lifecycle_groups_keep_released_versions_out_of_in_progress():
    for a in ("fcc-vs-demo", "rc-km-demo", "kde-tt-demo"):
        rows = C.get("/api/platform/requests?box=lifecycle", headers=h(a)).json()
        assert rows and all(r["group"] in ("IN_PROGRESS", "PENDING_EFFECTIVE", "EFFECTIVE", "RECALLED", "TO_SUBMIT") for r in rows)
        assert not any(r["workflow_stage"] == "COMPLETED" and r["group"] == "IN_PROGRESS" for r in rows)
        assert not any(r["workflow_stage"] == "SUBMISSION" and r["return_count"] == 0 for r in rows)


def test_bell_and_messages_tray_are_separate_channels():
    for a in ("fcc-vs-demo", "rc-km-demo", "kde-tt-demo", "cb-rm-demo"):
        n = C.get("/api/notifications", headers=h(a)).json()
        assert set(n) == {"todo", "reminders", "activity", "messages"}
        assert all(t["status"] and t["kind"] in ("REQUEST", "CORRECTION") for t in n["todo"])
        assert all(r["kind"] in ("EFFECTIVE_SOON", "EXPIRY_SOON", "REVIEW_DUE", "REVIEW_OVERDUE") for r in n["reminders"])
        assert all(m["kind"] in ("POLICY_QUERY", "TICKET", "GAP", "FIX_INDEX", "ANSWERED") and m["to"] for m in n["messages"])
        if a == "cb-rm-demo":      # business units have no workflow to-dos or progress updates
            assert n["todo"] == [] and n["activity"] == []
        assert all(r["actor_account"] != a for r in n["activity"])


def test_english_demo_usage_has_no_chinese():
    """Resetting from the English interface seeds simulated usage without Chinese text."""
    import re
    from provena import demo
    assert len(demo.USAGE_EN) == len(demo.USAGE)
    for (q, note, points), zh in zip(demo.USAGE_EN, demo.USAGE):
        assert not re.search(r"[\u4e00-\u9fff]", " ".join([q, note or "", *points]))
        assert bool(note) == bool(zh[7]) and len(points) == len(zh[8])
