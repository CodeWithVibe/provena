"""Permissions are enforced by the backend, whatever the frontend shows."""
import pytest

from provena import db
from conftest import CDD, KM, RM, TT, VS, login


def test_protected_endpoints_need_sign_in(client):
    for path in ("/api/me", "/api/assets", "/api/requests", "/api/notifications", "/api/audit-log"):
        assert client.get(path).status_code == 401, path
    bad = {"Authorization": "Bearer not-a-token"}
    assert client.get("/api/me", headers=bad).status_code == 401


def test_unknown_account_cannot_sign_in(client):
    assert client.post("/api/auth/login", json={"account_id": "admin"}).status_code == 401


@pytest.mark.parametrize("account", [RM, CDD])
def test_business_accounts_cannot_use_platform(client, account):
    h = login(client, account)
    assert client.get("/api/requests", headers=h).status_code == 403
    assert client.post("/api/requests", headers=h, json={"request_type": "NEW_ASSET", "title": "x"}).status_code == 403
    assert client.post("/api/requests/REQ-2026-0001/actions", headers=h, json={"action": "SUBMIT"}).status_code == 403
    assert client.get("/api/audit-log", headers=h).status_code == 403


@pytest.mark.parametrize("account", [KM, TT])
def test_only_value_stream_creates_requests(client, account):
    h = login(client, account)
    r = client.post("/api/requests", headers=h, json={"request_type": "NEW_ASSET", "title": "x"})
    assert r.status_code == 403


def test_business_menu_has_no_internal_tools(client):
    for account in (RM, CDD):
        menu = client.get("/api/me", headers=login(client, account)).json()["menu"]
        items = {i for g in menu for i in g["items"]}
        assert items == {"new_question", "policy_updates", "my_consultations", "my_favourites"}


def test_each_platform_role_gets_its_own_menu(client):
    first = {}
    for account in (VS, KM, TT):
        menu = client.get("/api/me", headers=login(client, account)).json()["menu"]
        first[account] = menu[0]["items"][0]
    assert first == {VS: "to_submit", KM: "to_catalogue", TT: "to_ingest"}


@pytest.fixture()
def assets_of_each_classification():
    levels = ["PUBLIC", "GENERAL", "RESTRICTED", "CONFIDENTIAL"]
    with db.connect() as conn:
        for i, level in enumerate(levels):
            conn.execute("INSERT INTO asset VALUES (%s,'POLICY','RC_FCC','RC_KM',NULL)", (f"TEST-{i}",))
            conn.execute(
                "INSERT INTO asset_version (version_id, asset_id, title_en, normative_status, business_domain,"
                " region, language, version_number, lifecycle_status, source_type, licence_type,"
                " ai_use_permitted, redistribution_permitted, licence_review_status, classification)"
                " VALUES (%s,%s,'Test asset','MANDATORY','{CDD}','{ALL}','EN','1.0','EFFECTIVE','INTERNAL',"
                " 'INTERNAL_USE','YES','NO','APPROVED',%s)",
                (f"TEST-{i}-v1", f"TEST-{i}", level),
            )
    yield
    with db.connect() as conn:
        conn.execute("DELETE FROM asset_version WHERE asset_id LIKE 'TEST-%'")
        conn.execute("DELETE FROM asset WHERE asset_id LIKE 'TEST-%'")


@pytest.mark.parametrize("account,visible,hidden", [
    (RM, {"PUBLIC", "GENERAL"}, 2),
    (CDD, {"PUBLIC", "GENERAL", "RESTRICTED"}, 1),
    (VS, {"PUBLIC", "GENERAL", "RESTRICTED", "CONFIDENTIAL"}, 0),
    (KM, {"PUBLIC", "GENERAL", "RESTRICTED", "CONFIDENTIAL"}, 0),
    (TT, {"PUBLIC", "GENERAL", "RESTRICTED", "CONFIDENTIAL"}, 0),
])
def test_classification_filter_in_query(client, assets_of_each_classification, account, visible, hidden):
    body = client.get("/api/assets", headers=login(client, account)).json()
    assert {i["classification"] for i in body["items"]} == visible
    assert body["outside_access_count"] == hidden


def test_dictionary_and_accounts_are_public(client):
    assert client.get("/api/dictionary").status_code == 200
    assert len(client.get("/api/accounts").json()) == 5
