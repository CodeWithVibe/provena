"""The data dictionary is the single source of wording: everything else must agree with it."""
import re

from provena import db, knowledge
from provena.config import REPO_ROOT
from provena.menus import all_menu_keys

D = knowledge.dictionary()
STD = knowledge.metadata_standard()
FRONTEND_SRC = REPO_ROOT / "app" / "frontend" / "src"
CJK = re.compile(r"[㐀-鿿＀-￯　-〿]")


def _entries():
    for section in ("fields", "ui", "accounts"):
        for key, entry in D[section].items():
            yield f"{section}.{key}", entry
    for enum, values in D["enums"].items():
        for code, entry in values.items():
            yield f"enums.{enum}.{code}", entry


def test_every_entry_has_english_and_chinese():
    for key, entry in _entries():
        assert set(entry) == {"en", "zh"}, key
        assert str(entry["en"]).strip() and str(entry["zh"]).strip(), key


def test_english_labels_contain_no_chinese():
    """The whole application must be able to run in English only."""
    for key, entry in _entries():
        if key not in ("ui.lang.zh",):
            assert not CJK.search(str(entry["en"])), key


def test_enum_codes_are_upper_snake_case():
    for enum, values in D["enums"].items():
        for code in values:
            assert re.fullmatch(r"[A-Z][A-Z0-9_]*", code), f"{enum}.{code}"


def test_metadata_standard_fields_and_enums_are_in_dictionary():
    for entity, fields in STD["entities"].items():
        for code, f in fields.items():
            assert code in D["fields"], f"{entity}.{code} has no label"
            assert f["filled_by"] in D["enums"]["party"], f"{entity}.{code}"
            if f.get("enum"):
                assert f["enum"] in D["enums"], f"{entity}.{code} -> {f['enum']}"


def test_database_columns_match_metadata_standard():
    technical = {"embedding", "tsv"}
    with db.connect() as conn:
        for entity, fields in STD["entities"].items():
            cols = {r["column_name"] for r in conn.execute(
                "SELECT column_name FROM information_schema.columns WHERE table_name=%s", (entity,))}
            assert cols - technical == set(fields), entity


def test_database_check_constraints_match_dictionary():
    """Every enum field's CHECK constraint lists exactly the dictionary values."""
    with db.connect() as conn:
        for entity, fields in STD["entities"].items():
            for code, f in fields.items():
                if not f.get("enum") or f.get("fixed"):
                    continue
                defs = [r["d"] for r in conn.execute(
                    "SELECT pg_get_constraintdef(c.oid) AS d FROM pg_constraint c"
                    " JOIN pg_class t ON t.oid = c.conrelid WHERE t.relname=%s AND c.contype='c'", (entity,))]
                mine = [d for d in defs if re.search(rf"\b{code}\b", d)]
                assert len(mine) == 1, f"{entity}.{code}"
                values = set(re.findall(r"'([A-Z_]+)'", mine[0]))
                assert values == set(knowledge.enum_values(f["enum"])), f"{entity}.{code}"


def test_schema_has_no_hard_coded_enum_lists():
    sql = db.SCHEMA_FILE.read_text(encoding="utf-8")
    assert not re.search(r"IN \('", sql), "use enum placeholders, not literal lists"


def test_workflow_table_uses_dictionary_codes():
    wf = knowledge.workflow()
    stages, actions, parties = (set(knowledge.enum_values(e)) for e in ("workflow_stage", "workflow_action", "party"))
    assert set(wf["handler_party"]) <= stages
    for rt, frm, action, actor, to in knowledge.transition_rows():
        assert rt in knowledge.enum_values("request_type")
        assert {frm, to} <= stages and action in actions and actor in parties
        # Only the current handler acts, except the value stream's recall
        if action != "RECALL":
            assert wf["handler_party"][frm] == actor, (rt, frm, action)
        else:
            assert actor == "VS"


def test_every_request_type_reaches_completed():
    for rt in knowledge.enum_values("request_type"):
        rows = [r for r in knowledge.transition_rows() if r[0] == rt]
        stage, seen = "SUBMISSION", set()
        while stage != "COMPLETED":
            forward = [r for r in rows if r[1] == stage and r[2] not in ("RETURN", "RECALL")]
            assert len(forward) == 1, (rt, stage)
            assert stage not in seen
            seen.add(stage)
            stage = forward[0][4]


def test_demo_accounts_use_dictionary_codes():
    accts = knowledge.demo_accounts()["accounts"]
    assert len(accts) == 5
    for a in accts:
        assert a["account_id"] in D["accounts"]
        assert a["role"] in D["enums"]["role"]
        assert a["department"] in D["enums"]["department"]
        assert a["interface"] in D["enums"]["interface"]
        assert a["max_classification"] in D["enums"]["classification"]
        assert (a["interface"] == "PLATFORM") == bool(a.get("party"))


def test_menu_labels_are_in_dictionary():
    assert all_menu_keys() <= set(D["ui"])


def test_frontend_uses_only_dictionary_keys():
    files = list(FRONTEND_SRC.rglob("*.ts*"))
    assert files, "frontend source not found"
    used = set()
    for f in files:
        text = f.read_text(encoding="utf-8")
        assert not CJK.search(text), f"{f.name}: interface text must come from the data dictionary"
        used |= set(re.findall(r"""\bt\(\s*["'`]([\w.]+)["'`]""", text))
    missing = used - set(D["ui"])
    assert not missing, missing


def test_wording_red_lines():
    banned_zh = ["AI 审核", "AI审核", "负责人", "维护人", "知识治理平台", "·", "第三栏", "预留"]
    for key, entry in _entries():
        for word in banned_zh:
            assert word not in str(entry["zh"]), (key, word)
        assert "AI review" not in str(entry["en"]), key


def test_interface_descriptions_end_without_full_stop():
    """Hints and descriptions on screen end without a Chinese full stop; the assistant's own replies, help pages and
    legal notices are prose and keep theirs."""
    keep = ("persona.", "help.", "ask.refused", "ask.closing_policy", "login.intro", "app.simulation_notice", "app.licence_notice")
    bad = [k for k, v in knowledge.dictionary()["ui"].items() if not k.startswith(keep) and str(v["zh"]).endswith("。")]
    assert not bad, bad
