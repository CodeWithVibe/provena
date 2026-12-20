"""The evaluation set is itself checked: gold references exist, facts appear in the gold text, permissions agree."""
from collections import Counter
from datetime import date

import pytest
import yaml

from provena import sources, timeline
from provena.config import REPO_ROOT
from provena.knowledge import demo_accounts

EVAL = yaml.safe_load((REPO_ROOT / "knowledge" / "evaluation" / "eval_set_v2.yaml").read_text(encoding="utf-8"))
QUESTIONS = EVAL["questions"]
DEMO = date(2026, 12, 13)
ACCOUNTS = {a["account_id"]: a for a in demo_accounts()["accounts"]}
ORDER = demo_accounts()["classification_order"]
POLICIES = {f"{p.meta['asset_id']}@{p.meta['version']}": p for p in sources.policies()}
REGISTRY = sources.registry()


def clause_text(ref: str) -> tuple[str, str]:
    vid, no = ref.split("#")
    p = POLICIES[vid]
    rendered = sources.load_policy.__globals__["CLAUSE_RE"]
    for line in sources.render_dates(p, DEMO).splitlines():
        if (m := rendered.match(line)) and m["no"] == no:
            return m["text"], p.meta["classification"]
    raise AssertionError(f"clause not found: {ref}")


def test_size_and_category_minimums():
    assert len(QUESTIONS) == 100
    assert len({q["id"] for q in QUESTIONS}) == 100
    counts = Counter(q["category"] for q in QUESTIONS)
    for cat, n in EVAL["minimum_per_category"].items():
        assert counts[cat] >= n, cat


@pytest.mark.parametrize("q", QUESTIONS, ids=lambda q: q["id"])
def test_gold_exists_and_facts_are_in_gold_text(q):
    assert q.get("account", "cb-rm-demo") in ACCOUNTS
    assert q["expect"] in ("ANSWER", "REFUSE", "DENY_RESTRICTED", "FIXED")
    if q.get("intent"):
        from provena import knowledge
        assert q["intent"] in knowledge.enum_values("question_intent"), q["id"]
    if q["expect"] == "ANSWER":
        assert q["gold"], q["id"]
    for ref in q.get("also", []):
        clause_text(ref)                                   # alternative gold clauses must exist too
    texts = []
    for ref in q["gold"]:
        if ref.startswith("INT-"):
            texts.append(clause_text(ref)[0])
        else:
            assert REGISTRY[ref]["licence_review_status"] == "APPROVED"
            path = sources.ORIGINALS_DIR / REGISTRY[ref]["file"]
            if path.exists():
                from test_sources import external_text
                texts.append(external_text(REGISTRY[ref]["file"]))
    corpus = sources.normalise(" ".join(texts))
    for fact in q["facts"]:
        if any(r.startswith("EXT-") for r in q["gold"]) and not texts:
            pytest.skip("external originals are local only")
        assert sources.normalise(fact) in corpus, (q["id"], fact)


@pytest.mark.parametrize("q", QUESTIONS, ids=lambda q: q["id"])
def test_permissions_agree_with_classification(q):
    level = ORDER.index(ACCOUNTS[q.get("account", "cb-rm-demo")]["max_classification"])
    levels = [ORDER.index(clause_text(r)[1]) for r in q["gold"] if r.startswith("INT-")]
    if q["expect"] == "ANSWER":
        assert all(l <= level for l in levels), q["id"]
    if q["expect"] == "DENY_RESTRICTED" and levels:
        assert all(l > level for l in levels), q["id"]


@pytest.mark.parametrize("q", [q for q in QUESTIONS if "answer_from" in q or "as_of" in q], ids=lambda q: q["id"])
def test_date_references_resolve(q):
    tl = timeline.load(DEMO)
    for ref in (q.get("answer_from", ""), q.get("as_of", "")):
        if "@" in ref and not ref.startswith("registry"):
            asset, rest = ref.split("@")
            version, event = rest.rsplit(".", 1)
            assert event in tl[asset][version], ref


def test_graph_paths_follow_curated_edges():
    seed = yaml.safe_load((REPO_ROOT / "knowledge" / "assets" / "graph_seed.yaml").read_text(encoding="utf-8"))
    adjacent = {(a, b) for a, _, b, _ in seed["edges"]} | {(b, a) for a, _, b, _ in seed["edges"]}
    for q in QUESTIONS:
        path = q.get("path", [])
        for a, b in zip(path, path[1:]):
            assert (a, b) in adjacent, (q["id"], a, b)
