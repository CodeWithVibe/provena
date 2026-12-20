"""Parse source PDFs into assets, versions, clauses and chunks (with page coordinates for highlighting).

Internal policies are split by numbered clause; external sources are split into paragraph-based chunks
within a page. Embeddings are added later by the indexing step.
"""
import hashlib
import json
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path

import pdfplumber

from . import render_pdf, sources, timeline

CLAUSE_START = re.compile(r"^(\d+\.\d+(?:\.\d+)?)\s")
HKMA_PARA = re.compile(r"^(?:s\.[\w()., &]+Sch\. ?2\s+)?(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)\s")
MLR_REG = re.compile(r"^(\d{1,3}[A-Z]?)\. ?—")
CHUNK_CHARS = 1100


@dataclass
class Line:
    page: int
    text: str
    x0: float
    top: float
    x1: float
    bottom: float
    size: float
    bold: bool
    italic: bool
    page_w: float
    page_h: float


@dataclass
class Piece:
    text: str
    page: int
    clause_no: str | None
    heading: str | None
    rects: list[dict] = field(default_factory=list)


def read_lines(path: Path) -> tuple[list[Line], int]:
    lines: list[Line] = []
    with pdfplumber.open(path) as pdf:
        for pno, page in enumerate(pdf.pages, start=1):
            words = page.extract_words(extra_attrs=["fontname", "size"], use_text_flow=True)
            rows: list[list[dict]] = []
            for w in words:
                if rows and abs(rows[-1][0]["top"] - w["top"]) < 2.5:
                    rows[-1].append(w)
                else:
                    rows.append([w])
            for r in rows:
                f = r[0]["fontname"]
                lines.append(Line(pno, " ".join(w["text"] for w in r), min(w["x0"] for w in r), min(w["top"] for w in r),
                                  max(w["x1"] for w in r), max(w["bottom"] for w in r), round(r[0]["size"], 1),
                                  "Bold" in f, "Oblique" in f or "Italic" in f, float(page.width), float(page.height)))
        return lines, len(pdf.pages)


def rect(lines: list[Line]) -> list[dict]:
    """One rectangle per page, in PDF points, with the page size for scaling."""
    out = []
    for p in sorted({ln.page for ln in lines}):
        ls = [ln for ln in lines if ln.page == p]
        out.append({"page": p, "x0": round(min(l.x0 for l in ls), 1), "top": round(min(l.top for l in ls), 1),
                    "x1": round(max(l.x1 for l in ls), 1), "bottom": round(max(l.bottom for l in ls), 1),
                    "page_w": ls[0].page_w, "page_h": ls[0].page_h})
    return out


def split_internal(lines: list[Line]) -> list[Piece]:
    """Clause = bold 'N.N' line at body size plus following body-size lines, until the next clause,
    heading, basis line or table."""
    pieces, current, heading = [], None, None

    def close():
        nonlocal current
        if current:
            no, ls = current
            pieces.append(Piece(" ".join(l.text for l in ls).split(" ", 1)[1], ls[0].page, no, heading, rect(ls)))
            current = None

    for ln in lines:
        if ln.size == 11.0 and ln.bold:          # section heading
            close()
            heading = ln.text
        elif ln.size == 9.5 and (m := CLAUSE_START.match(ln.text)) and ln.bold:
            close()
            current = (m.group(1), [ln])
        elif ln.size == 9.5 and not ln.bold and not ln.italic and current:
            current[1].append(ln)
        else:
            close()
    close()
    return pieces


def split_external(lines: list[Line], kind: str) -> list[Piece]:
    pages = {l.page for l in lines}
    repeated = {t for t, n in Counter(l.text for l in lines).items() if n > max(3, len(pages) * 0.3)}
    body = [l for l in lines if l.text not in repeated and not re.fullmatch(r"\d{1,3}", l.text.strip())]
    pieces: list[Piece] = []
    clause, buf = None, []

    def flush():
        nonlocal buf
        if buf:
            text = " ".join(l.text for l in buf).replace("￾", "")
            if len(text) > 40:
                pieces.append(Piece(text, buf[0].page, clause, None, rect(buf)))
            buf = []

    for ln in body:
        new_para = False
        if kind == "HKMA" and (m := HKMA_PARA.match(ln.text)):
            new_para, number = True, f"para. {m.group(1)}"
        elif kind == "MLR" and (m := MLR_REG.match(ln.text)):
            new_para, number = True, f"reg. {m.group(1)}"
        size = sum(len(l.text) for l in buf)
        # sources without paragraph numbers: split at blank-line paragraph gaps so highlights stay paragraph-sized
        para_gap = kind == "OTHER" and buf and ln.top - buf[-1].bottom > max(6.0, 0.7 * ln.size) and size > 200
        if buf and (ln.page != buf[-1].page or new_para or para_gap or
                    (ln.top - buf[-1].bottom > 9 and size > CHUNK_CHARS * 0.6) or
                    size > (700 if kind == "OTHER" else CHUNK_CHARS)):
            flush()
        if new_para:
            clause = number
        buf.append(ln)
    flush()
    return pieces


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _insert_version(conn, row: dict) -> None:
    cols = list(row)
    conn.execute(f"INSERT INTO asset_version ({','.join(cols)}) VALUES ({','.join(['%s'] * len(cols))})",
                 [json.dumps(v) if isinstance(v, (dict, list)) and k in ("revision_table", "ext") else v
                  for k, v in row.items()])


def _insert_pieces(conn, version_id: str, asset_id: str, pieces: list[Piece], v: dict, internal: bool) -> int:
    with conn.cursor() as cur:
        if internal:
            cur.executemany(
                "INSERT INTO clause (version_id, clause_no, heading_path, page, bbox, change_marker)"
                " VALUES (%s,%s,%s,%s,%s,%s)",
                [(version_id, p.clause_no, p.heading, p.page, json.dumps(p.rects), v["markers"].get(p.clause_no, "UNCHANGED"))
                 for p in pieces])
        cur.executemany(
            "INSERT INTO chunk (chunk_id, text, asset_id, version_id, clause_no, page, bbox, region, classification,"
            " lifecycle_status, effective_from, effective_to) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            [(f"{version_id}#{i:04d}", (f"{p.heading} | " if p.heading else "") + p.text, asset_id, version_id,
              p.clause_no, p.page, json.dumps(p.rects), v["region"], v["classification"], v["lifecycle_status"],
              v["effective_from"], v["effective_to"]) for i, p in enumerate(pieces, start=1)])
    return len(pieces)


def ingest_internal(conn, today: date) -> int:
    tl = timeline.load(today)
    total = 0
    by_asset: dict[str, list[sources.Policy]] = {}
    for p in sources.policies():
        by_asset.setdefault(p.meta["asset_id"], []).append(p)
    for asset_id, versions in by_asset.items():
        m0 = versions[0].meta
        conn.execute("INSERT INTO asset VALUES (%s,%s,%s,%s,NULL)",
                     (asset_id, m0["asset_type"], m0["owner_dept"], m0["steward_dept"]))
        versions.sort(key=lambda p: tl[asset_id][p.meta["version"]]["effective"])
        for i, p in enumerate(versions):
            m, ev = p.meta, tl[asset_id][p.meta["version"]]
            version_id = f"{asset_id}@{m['version']}"
            render_pdf.render(p, today)
            pdf = render_pdf.OUT_DIR / f"{p.path.stem}.pdf"
            lines, pages = read_lines(pdf)
            pieces = split_internal(lines)
            nxt = tl[asset_id][versions[i + 1].meta["version"]]["effective"] if i + 1 < len(versions) else None
            _insert_version(conn, {
                "version_id": version_id, "asset_id": asset_id, "title_en": p.title, "title_zh": m.get("title_zh"),
                "normative_status": m["normative_status"], "business_domain": m["business_domain"],
                "region": m["region"], "language": "EN", "subject_tags": m.get("subject_tags", []),
                "version_number": m["version"], "change_type": m.get("change_type"),
                "revision_table": m.get("revision_table"),
                "supersedes": f"{asset_id}@{versions[i - 1].meta['version']}" if i else None,
                "lifecycle_status": ev["lifecycle_status"], "effective_date": ev["effective"],
                "expiry_date": ev.get("expiry"), "withdrawal_date": ev.get("withdrawn"),
                "withdrawal_reason": ev.get("withdrawal_reason"), "review_cycle": ev.get("review_cycle"),
                "next_review_date": ev.get("next_review_date"), "last_review_date": ev.get("approved"),  # approval is the latest review
                "retention_period": 7,
                "source_type": m.get("source_type", "INTERNAL"), "issuing_body": None,
                "licence_type": "INTERNAL_USE", "ai_use_permitted": "YES", "redistribution_permitted": "NO",
                "licence_review_status": "APPROVED", "classification": m["classification"],
                "file_format": "PDF", "page_count": pages, "checksum_sha256": _sha(pdf),
                "machine_readability": "NATIVE_TEXT", "extraction_quality": "HIGH",
                "ingestion_status": "COMPLETED", "chunk_count": len(pieces), "ext": {"file": pdf.name}})
            if i:
                conn.execute("UPDATE asset_version SET superseded_by=%s WHERE version_id=%s",
                             (version_id, f"{asset_id}@{versions[i - 1].meta['version']}"))
            markers = {r["clause"]: r["change"] for r in m.get("revision_table", [])} if i else {}
            # effective_to is exclusive: the first day the version no longer applies
            end = (ev["expiry"] + timedelta(days=1)) if ev.get("expiry") else ev.get("withdrawn") or nxt
            total += _insert_pieces(conn, version_id, asset_id, pieces, {
                "markers": markers, "region": m["region"], "classification": m["classification"],
                "lifecycle_status": ev["lifecycle_status"], "effective_from": ev["effective"],
                "effective_to": end}, internal=True)
    return total


def resplit_external(conn, ids: list[str]) -> int:
    """Re-split already ingested external sources in place (chunks and clauses only; versions and links are kept)."""
    rows = conn.execute("SELECT version_id, asset_id, ext->>'file' AS file, region, classification, lifecycle_status,"
                        " effective_date, (SELECT min(effective_date) FROM asset_version n WHERE n.supersedes = v.version_id) AS nxt"
                        " FROM asset_version v WHERE asset_id = ANY(%s)", (ids,)).fetchall()
    total = 0
    for r in rows:
        kind = "HKMA" if "HKMA" in r["asset_id"] else "MLR" if "MLR" in r["asset_id"] else "OTHER"
        conn.execute("DELETE FROM chunk WHERE version_id=%s", (r["version_id"],))
        conn.execute("DELETE FROM clause WHERE version_id=%s", (r["version_id"],))
        pieces = split_external(read_lines(sources.ORIGINALS_DIR / r["file"])[0], kind)
        n = _insert_pieces(conn, r["version_id"], r["asset_id"], pieces, {
            "region": r["region"], "classification": r["classification"], "lifecycle_status": r["lifecycle_status"],
            "effective_from": r["effective_date"], "effective_to": r["nxt"]}, internal=False)
        conn.execute("UPDATE asset_version SET chunk_count=%s WHERE version_id=%s", (n, r["version_id"]))
        total += n
    return total


def ingest_external(conn, only: set[str] | None = None) -> int:
    total = 0
    for sid, s in sources.registry().items():
        if only is not None and sid not in only:
            continue
        if s["licence_review_status"] != "APPROVED":
            continue                                   # the licence gate: rejected sources are never ingested
        conn.execute("INSERT INTO asset VALUES (%s,%s,'RC_FCC','RC_KM',NULL)", (sid, s["asset_type"]))
        kind = "HKMA" if "HKMA" in sid else "MLR" if "MLR" in sid else "OTHER"
        files = []
        if prev := s.get("previous_version"):
            files.append((prev["file"], str(prev["version_number"]), prev["effective_date"], "SUPERSEDED"))
        files.append((s["file"], str(s["version_number"]), s["effective_date"], "EFFECTIVE"))
        for i, (file, ver, eff, status) in enumerate(files):
            path = sources.ORIGINALS_DIR / file
            version_id = f"{sid}@{ver}"
            lines, pages = read_lines(path)
            pieces = split_external(lines, kind)
            _insert_version(conn, {
                "version_id": version_id, "asset_id": sid, "title_en": s["title_en"],
                "normative_status": s["normative_status"], "business_domain": s["business_domain"],
                "region": s["region"], "language": "EN", "version_number": ver,
                "supersedes": f"{sid}@{files[0][1]}" if i else None,
                "lifecycle_status": status, "effective_date": eff, "source_type": s["source_type"],
                "issuing_body": s["issuing_body"], "source_reference": s.get("version_label"),
                "retrieval_date": s["retrieval_date"], "licence_type": s["licence_type"],
                "ai_use_permitted": s["ai_use_permitted"], "redistribution_permitted": s["redistribution_permitted"],
                "licence_review_status": s["licence_review_status"], "classification": "PUBLIC",
                "file_format": "PDF", "page_count": pages, "checksum_sha256": _sha(path),
                "machine_readability": "NATIVE_TEXT", "extraction_quality": "HIGH" if kind != "OTHER" else "MEDIUM",
                "ingestion_status": "COMPLETED", "chunk_count": len(pieces), "ext": {"file": file}})
            if i:
                conn.execute("UPDATE asset_version SET superseded_by=%s WHERE version_id=%s",
                             (version_id, f"{sid}@{files[0][1]}"))
            nxt = files[i + 1][2] if i + 1 < len(files) else None
            total += _insert_pieces(conn, version_id, sid, pieces, {
                "region": s["region"], "classification": "PUBLIC", "lifecycle_status": status,
                "effective_from": eff, "effective_to": nxt}, internal=False)
    return total


GLOSSARY_FILE = sources.REPO_ROOT / "knowledge" / "assets" / "glossary.yaml"


def glossary() -> dict:
    import yaml
    return yaml.safe_load(GLOSSARY_FILE.read_text(encoding="utf-8"))


def term_pattern(t: dict) -> re.Pattern:
    names = [re.sub(r"\s*\(.*\)$", "", t["name_en"])] + t.get("synonyms", [])
    return re.compile(r"\b(" + "|".join(re.escape(n) for n in names if len(n) > 2) + r")s?\b", re.IGNORECASE)


def load_glossary(conn, today: date) -> int:
    g = glossary()
    terms = g["terms"]
    with conn.cursor() as cur:
        cur.executemany(
            "INSERT INTO term (term_id, name_en, name_zh, definition_en, definition_zh, synonyms, standard_term, region,"
            " source_clause, status, glossary_version, last_reviewed) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,'EFFECTIVE',%s,%s)",
            [(t["term_id"], t["name_en"], t["name_zh"], t["definition_en"], t["definition_zh"], t.get("synonyms", []),
              t.get("standard_term"),
              t["region"], t["source_clause"], g["glossary_version"], today) for t in terms])
    # Suggested term links on clauses (Knowledge Management confirms them in the platform)
    patterns = [(t["term_id"], term_pattern(t)) for t in terms if not t["term_id"].endswith(("_US", "_UK", "_HK"))]
    rows = conn.execute("SELECT c.version_id, c.clause_no, k.text FROM clause c JOIN chunk k"
                        " ON k.version_id = c.version_id AND k.clause_no = c.clause_no").fetchall()
    with conn.cursor() as cur:
        cur.executemany("UPDATE clause SET linked_terms=%s WHERE version_id=%s AND clause_no=%s",
                        [([tid for tid, pat in patterns if pat.search(r["text"])], r["version_id"], r["clause_no"])
                         for r in rows])
    return len(terms)


def ingest_all(conn, today: date | None = None, external: bool = True) -> dict[str, int]:
    today = today or timeline.demo_date()
    conn.execute("TRUNCATE term, chunk, clause, asset_version, asset CASCADE")
    result = {"internal_chunks": ingest_internal(conn, today)}
    if external and sources.ORIGINALS_DIR.exists():
        result["external_chunks"] = ingest_external(conn)
    result["terms"] = load_glossary(conn, today)
    return result


# Sources uploaded through a request --------------------------------------------------------------------------------
NUMBERED = re.compile(r"^(\d+(?:\.\d+)+)\s+\S")
UPLOAD_DIR = sources.INTERNAL_DIR / "pdf"        # local only, like the rendered internal sources
FIXED = {"version_id", "asset_id", "lifecycle_status", "supersedes", "superseded_by", "ext", "ingestion_status",
         "index_status", "embedding_model", "chunk_count", "file_format", "page_count", "checksum_sha256",
         "machine_readability", "extraction_quality", "withdrawal_date", "withdrawal_reason", "archive_date"}
DEFAULTS = {"normative_status": "ADVISORY", "business_domain": ["CDD"], "region": ["ALL"], "language": "EN",
            "source_type": "INTERNAL", "licence_type": "INTERNAL_USE", "ai_use_permitted": "YES",
            "redistribution_permitted": "NO", "licence_review_status": "PENDING", "classification": "GENERAL"}


def split_uploaded(lines: list[Line]) -> tuple[list[Piece], str]:
    """Clauses in the house layout; otherwise numbered lines ("3.2 ..."); otherwise paragraphs without clause numbers."""
    pieces = split_internal(lines)
    if len(pieces) >= 2:
        return pieces, "HIGH"
    out, cur = [], None
    for ln in lines:
        if m := NUMBERED.match(ln.text):
            if cur:
                out.append(cur)
            cur = (m.group(1), [ln])
        elif cur and sum(len(l.text) for l in cur[1]) < 2500:
            cur[1].append(ln)
    if cur:
        out.append(cur)
    if len(out) >= 2:
        return [Piece(" ".join(l.text for l in ls).split(" ", 1)[1], ls[0].page, no, None, rect(ls)) for no, ls in out], "MEDIUM"
    return split_external(lines, "OTHER"), "LOW"


def columns(conn) -> set[str]:
    return {r["column_name"] for r in conn.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_name='asset_version'")}


def ingest_request(conn, req: dict, pdf: bytes | None) -> str:
    """Stage the version a request describes: parse the uploaded file (or keep the previous text when none was
    uploaded), store clauses and passages, and keep it out of retrieval until the release is executed."""
    d, rid = req["details"], req["request_id"]
    asset_id = req["asset_id"] or d["asset_id"]
    prev = conn.execute("SELECT * FROM asset_version WHERE asset_id=%s AND lifecycle_status NOT IN ('DRAFT','APPROVED')"
                        " ORDER BY effective_date DESC NULLS LAST LIMIT 1", (asset_id,)).fetchone()
    if not prev:
        conn.execute("INSERT INTO asset VALUES (%s,%s,%s,'RC_KM',NULL) ON CONFLICT DO NOTHING",
                     (asset_id, d.get("asset_type") or "STANDARD", req["owner_dept"]))
    version_id = f"{asset_id}@{d.get('version_number') or '1.0'}"
    old = conn.execute("SELECT lifecycle_status FROM asset_version WHERE version_id=%s", (version_id,)).fetchone()
    if old and old["lifecycle_status"] not in ("DRAFT", "APPROVED"):
        raise ValueError("version already released")
    if old:      # ingested again after a return: replace the staged copy
        for t in ("chunk", "clause", "asset_version"):
            conn.execute(f"DELETE FROM {t} WHERE version_id=%s", (version_id,))
    cols = columns(conn)
    row = {k: v for k, v in (prev or {}).items() if k in cols and k not in FIXED | {"revision_table", "change_type"}}
    row |= {k: v for k, v in d.items() if k in cols and k not in FIXED and v not in (None, "", [])}
    row = {**DEFAULTS, **{k: v for k, v in row.items() if v is not None}}
    row.setdefault("title_en", req["title"])
    if pdf:
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        path = UPLOAD_DIR / f"upload-{rid}.pdf"
        path.write_bytes(pdf)
        lines, pages = read_lines(path)
        pieces, quality = split_uploaded(lines)
        file_info = {"file_format": "PDF", "page_count": pages, "checksum_sha256": _sha(path),
                     "machine_readability": "NATIVE_TEXT" if lines else "SCANNED", "extraction_quality": quality,
                     "ext": {"file": path.name, "request_id": rid}}
    else:        # no new file: the new version keeps the previous text (a metadata or dating change)
        pieces = []
        file_info = {k: prev[k] for k in ("file_format", "page_count", "checksum_sha256", "machine_readability",
                                          "extraction_quality")} | {"ext": {**prev["ext"], "request_id": rid}}
    row |= file_info | {"version_id": version_id, "asset_id": asset_id, "lifecycle_status": "APPROVED",
                        "supersedes": prev["version_id"] if prev else None, "ingestion_status": "COMPLETED",
                        "index_status": "STAGING", "version_number": d.get("version_number") or "1.0"}
    _insert_version(conn, row)
    eff = conn.execute("SELECT effective_date, expiry_date, region, classification FROM asset_version WHERE version_id=%s",
                       (version_id,)).fetchone()
    end = eff["expiry_date"] + timedelta(days=1) if eff["expiry_date"] else None
    if pdf:
        _insert_pieces(conn, version_id, asset_id, pieces, {"region": eff["region"], "classification": eff["classification"],
                       "lifecycle_status": "APPROVED", "effective_from": eff["effective_date"], "effective_to": end},
                       internal=False)
        markers = {r.get("clause"): r.get("change") for r in (d.get("revision_table") or [])}
        seen = set()
        for p in pieces:
            if p.clause_no and p.clause_no not in seen:
                seen.add(p.clause_no)
                conn.execute("INSERT INTO clause (version_id, clause_no, heading_path, page, bbox, change_marker)"
                             " VALUES (%s,%s,%s,%s,%s,%s)", (version_id, p.clause_no, p.heading, p.page, json.dumps(p.rects),
                                                            _marker(markers.get(p.clause_no)) if prev else "NEW"))
    else:
        conn.execute("INSERT INTO clause (version_id, clause_no, heading_path, page, bbox, change_marker)"
                     " SELECT %s, clause_no, heading_path, page, bbox, 'UNCHANGED' FROM clause WHERE version_id=%s",
                     (version_id, prev["version_id"]))
        conn.execute("INSERT INTO chunk (chunk_id, text, asset_id, version_id, clause_no, page, bbox, region, classification,"
                     " lifecycle_status, effective_from, effective_to, embedding)"
                     " SELECT %s || '#' || split_part(chunk_id, '#', 2), text, asset_id, %s, clause_no, page, bbox, %s, %s,"
                     " 'APPROVED', %s, %s, embedding FROM chunk WHERE version_id=%s",
                     (version_id, version_id, eff["region"], eff["classification"], eff["effective_date"], end,
                      prev["version_id"]))
    n = conn.execute("SELECT count(*) AS n FROM chunk WHERE version_id=%s", (version_id,)).fetchone()["n"]
    conn.execute("UPDATE asset_version SET chunk_count=%s WHERE version_id=%s", (n, version_id))
    conn.execute("UPDATE request SET version_id=%s WHERE request_id=%s", (version_id, rid))
    return version_id


def _marker(change: str | None) -> str:
    return change if change in ("NEW", "MODIFIED", "DELETED") else "UNCHANGED"
