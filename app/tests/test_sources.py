"""Simulated policies must be consistent with the dictionary, the timeline and the real external text."""
from datetime import date, timedelta
from functools import lru_cache

import pypdfium2
import pytest

from provena import sources, timeline
from provena.knowledge import enum_values

POLICIES = sources.policies()
REGISTRY = sources.registry()
TIMELINE = timeline.load(date(2026, 12, 13))
ENUM_FIELDS = {"asset_type": "asset_type", "normative_status": "normative_status", "classification": "classification",
               "owner_dept": "department", "steward_dept": "department", "change_type": "change_type"}


@lru_cache
def external_text(file: str) -> str:
    pdf = pypdfium2.PdfDocument(str(sources.ORIGINALS_DIR / file))
    return sources.normalise(" ".join(page.get_textpage().get_text_range() for page in pdf))


def test_policies_exist():
    assert len(POLICIES) >= 12


@pytest.mark.parametrize("p", POLICIES, ids=lambda p: p.path.name)
def test_metadata_uses_dictionary_codes(p):
    for f, enum in ENUM_FIELDS.items():
        if f in p.meta:
            assert p.meta[f] in enum_values(enum), (f, p.meta[f])
    for f, enum in {"business_domain": "business_domain", "region": "region"}.items():
        assert set(p.meta[f]) <= set(enum_values(enum)), f
    assert p.meta["asset_id"] in TIMELINE and p.meta["version"] in TIMELINE[p.meta["asset_id"]]
    assert p.path.stem == f"{p.meta['asset_id']}_v{p.meta['version']}"


@pytest.mark.parametrize("p", POLICIES, ids=lambda p: p.path.name)
def test_every_basis_is_an_approved_source(p):
    for c in p.clauses:
        for b in c.basis:
            src = REGISTRY.get(b.source_id) or {}
            assert src.get("licence_review_status") == "APPROVED", (c.clause_no, b.source_id)


@pytest.mark.parametrize("p", POLICIES, ids=lambda p: p.path.name)
def test_every_quote_exists_in_the_external_original(p):
    """Anti-hallucination check: each cited quote must appear verbatim in the downloaded original."""
    for c in p.clauses:
        for b in c.basis:
            file = REGISTRY[b.source_id]["file"]
            if not (sources.ORIGINALS_DIR / file).exists():
                pytest.skip("external originals are local only")
            assert sources.normalise(b.quote) in external_text(file), (c.clause_no, b.source_id, b.quote)


@pytest.mark.parametrize("p", POLICIES, ids=lambda p: p.path.name)
def test_cross_references_and_dates_resolve(p):
    ids = {q.meta["asset_id"] for q in POLICIES}
    for ref in set(sources.re.findall(r"\bINT-[A-Z]+(?:-[A-Z]+)*\b", p.body)):
        assert ref in ids, ref
    sources.render_dates(p, date(2026, 12, 13))


def test_clause_numbers_are_unique_within_a_policy():
    for p in POLICIES:
        nos = [c.clause_no for c in p.clauses]
        assert len(nos) == len(set(nos)), p.path.name


def test_timeline_holds_on_any_demo_day():
    d = date(2026, 1, 1)
    while d < date(2028, 1, 1):
        tl = timeline.load(d)
        versions = [v for a in tl.values() for v in a.values()]
        effective = [v["effective"] for v in versions]
        assert len(set(effective)) == len(effective), d
        for v in versions:
            assert v["approved"] < v["effective"] and v["approved"] <= d and v["approved"].weekday() < 5, d
        statuses = [v["lifecycle_status"] for v in versions]
        assert statuses.count("PENDING_EFFECTIVE") == 1 and "EXPIRED" in statuses and "WITHDRAWN" in statuses, d
        d += timedelta(days=9)


def test_revision_tables_use_change_markers_and_real_clauses():
    for p in POLICIES:
        nos = {c.clause_no for c in p.clauses}
        for r in p.meta.get("revision_table", []):
            assert r["change"] in enum_values("change_marker") and r["clause"] in nos, (p.path.name, r)


def test_every_policy_renders_to_pdf():
    from provena import render_pdf
    for p in POLICIES:
        assert render_pdf.render(p, date(2026, 12, 13)).startswith(b"%PDF")


def test_glossary_terms_are_complete_and_grounded():
    from provena import ingest
    g = ingest.glossary()
    ids = [t["term_id"] for t in g["terms"]]
    assert len(ids) == len(set(ids)) and len(ids) >= 50
    names = [t["name_en"].lower() for t in g["terms"]]
    assert len(names) == len(set(names))
    by_policy = {f"{p.meta['asset_id']}@{p.meta['version']}": {c.clause_no for c in p.clauses} for p in POLICIES}
    for t in g["terms"]:
        assert t["name_zh"] and t["definition_en"] and t["definition_zh"], t["term_id"]
        assert set(t["region"]) <= set(enum_values("region")), t["term_id"]
        ref, _, loc = t["source_clause"].partition("#")
        if ref.startswith("INT-"):
            assert loc in by_policy[ref], t["term_id"]
        else:
            assert REGISTRY[ref]["licence_review_status"] == "APPROVED", t["term_id"]


def test_regional_variants_reflect_the_real_thresholds():
    from provena import ingest
    d = {t["term_id"]: t["definition_en"] for t in ingest.glossary()["terms"]}
    assert "25 percent or more" in d["BENEFICIAL_OWNER_US"]
    assert "more than 25%" in d["BENEFICIAL_OWNER_UK"] and "more than 25%" in d["BENEFICIAL_OWNER_HK"]
    assert "25% or more" in d["BENEFICIAL_OWNER"]
