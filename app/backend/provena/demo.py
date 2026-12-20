"""Demo requests for the platform (personal project simulation). Dates are relative to the demo date.

Seeded after ingestion so every story holds on any day: one released version waiting to take effect, one request
awaiting the value stream's approval, one returned to the value stream, one with the tech team, one draft.
Seed texts carry an English version so the platform runs fully in English.
"""
from datetime import date, datetime, time, timedelta, timezone

from psycopg.types.json import Jsonb

from . import timeline

VS, KM, TT = "fcc-vs-demo", "rc-km-demo", "kde-tt-demo"
HANDLER = {"SUBMISSION": "RC_FCC", "CATALOGUING": "RC_KM", "APPROVAL": "RC_FCC", "INGESTION": "KDE", "ACCEPTANCE": "RC_KM",
           "RELEASE": "RC_KM", "COMPLETED": None}


def _at(d: date, hour: int = 10) -> datetime:
    return datetime.combine(d, time(hour, 0), tzinfo=timezone.utc)


def _workday(d: date) -> date:
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d


def _version(conn, version_id: str) -> dict:
    return conn.execute("SELECT * FROM asset_version WHERE version_id=%s", (version_id,)).fetchone()


def _details(v: dict, **over) -> dict:
    keep = ("title_en", "title_zh", "region", "version_number", "change_type", "revision_table", "effective_date")
    out = {k: (v[k].isoformat() if isinstance(v[k], date) else v[k]) for k in keep if v.get(k) is not None}
    return {**out, **over}


def seed_requests(conn, today: date | None = None, lang: str = "zh") -> int:
    d = today or timeline.demo_date()
    year = d.year
    cdd = _version(conn, "INT-CDD-PRO@3.2")
    bo = _version(conn, "INT-BO-MAN@2.0")
    edd = _version(conn, "INT-EDD-STD@2.1")
    scr = _version(conn, "INT-HK-SCR@1.1")
    faq = _version(conn, "INT-FAQ@1.0")
    csn = _version(conn, "INT-CSN@1.0")
    q_next = timeline.add_months(date(d.year, (d.month - 1) // 3 * 3 + 1, 1), 6)   # first day of the quarter after next
    stories = [
        # id, type, asset, title, details, created, [(from, action, to, actor, day, reason_zh, reason_en)]
        ("0001", "NEW_VERSION", "INT-CDD-PRO", cdd["title_en"], _details(cdd), cdd["submission_date"] if cdd.get("submission_date") else None, []),
        ("0002", "NEW_VERSION", "INT-BO-MAN", bo["title_en"],
         _details(bo, version_number="2.1", change_type="MINOR", effective_date=q_next.isoformat(),
                  revision_table=[{"clause": "3.2", "change": "MODIFIED",
                                   "summary": "Worked example added for indirect ownership through two layers."},
                                  {"clause": "7.1", "change": "MODIFIED",
                                   "summary": "Bearer-share structures added to the escalation triggers."}]), None, []),
        ("0003", "EXTENSION", "INT-EDD-STD", edd["title_en"],
         _details(edd, effective_date=None), None, []),
        ("0004", "NEW_ASSET", None, "Correspondent Banking Due Diligence Standard",
         {"asset_id": f"INT-NEW-0004", "title_en": "Correspondent Banking Due Diligence Standard",
          "title_zh": "代理行尽职调查标准", "region": ["ALL"], "version_number": "1.0", "asset_type": "STANDARD",
          "effective_date": timeline.add_months(q_next, 3).isoformat(), "normative_status": "MANDATORY",
          "business_domain": ["CDD", "EDD"], "subject_tags": ["correspondent banking", "respondent institution"],
          "review_cycle": 12, "retention_period": 7, "source_type": "INTERNAL", "licence_type": "INTERNAL_USE",
          "ai_use_permitted": "YES", "redistribution_permitted": "NO", "licence_review_status": "APPROVED",
          "classification": "GENERAL", "contains_personal_data": "NO"}, None, []),
        ("0005", "NEW_VERSION", "INT-HK-SCR", scr["title_en"],
         _details(scr, version_number="1.2", change_type="MINOR", revision_table=None, effective_date=None), None, []),
        ("0006", "NEW_VERSION", "INT-FAQ", faq["title_en"],
         _details(faq, version_number="1.1", change_type="MINOR", effective_date=timeline.add_months(q_next, -1).isoformat(),
                  revision_table=[{"clause": "Q7", "change": "NEW", "summary": "New question on trust beneficial owners."},
                                  {"clause": "Q3", "change": "MODIFIED", "summary": "Threshold answer points to the pending EDD change."}]),
         None, []),
        ("0007", "NEW_VERSION", "INT-CSN", csn["title_en"],
         _details(csn, version_number="1.1", change_type="MINOR", effective_date=q_next.isoformat(),
                  revision_table=[{"clause": "4", "change": "MODIFIED", "summary": "Layered nominee arrangements added."}]),
         None, []),
    ]
    tl = timeline.load(d).get("INT-CDD-PRO", {}).get("3.2", {})
    sub = tl.get("submitted") or d - timedelta(days=60)
    appr = tl.get("approved") or d - timedelta(days=25)
    flows = {
        "0001": [("SUBMISSION", "SUBMIT", "CATALOGUING", VS, sub),
                 ("CATALOGUING", "COMPLETE_CATALOGUING", "APPROVAL", KM, _workday(sub + timedelta(days=8))),
                 ("APPROVAL", "APPROVE", "INGESTION", VS, appr),
                 ("INGESTION", "COMPLETE_INGESTION", "ACCEPTANCE", TT, _workday(appr + timedelta(days=6))),
                 ("ACCEPTANCE", "ACCEPT", "RELEASE", KM, _workday(appr + timedelta(days=9))),
                 ("RELEASE", "RELEASE", "COMPLETED", KM, _workday(appr + timedelta(days=11)))],
        "0002": [("SUBMISSION", "SUBMIT", "CATALOGUING", VS, _workday(d - timedelta(days=12))),
                 ("CATALOGUING", "COMPLETE_CATALOGUING", "APPROVAL", KM, _workday(d - timedelta(days=3)))],
        "0003": [("SUBMISSION", "SUBMIT", "CATALOGUING", VS, _workday(d - timedelta(days=9))),
                 ("CATALOGUING", "RETURN", "SUBMISSION", KM, _workday(d - timedelta(days=6)),
                  "请补充复审结论：说明第 3 节强化措施是否仍符合现行监管要求，再申请延期。",
                  "Please add the review conclusion: confirm that the section 3 enhanced measures still meet current "
                  "regulatory requirements, then request the extension again.")],
        "0004": [("SUBMISSION", "SUBMIT", "CATALOGUING", VS, _workday(d - timedelta(days=24))),
                 ("CATALOGUING", "COMPLETE_CATALOGUING", "APPROVAL", KM, _workday(d - timedelta(days=17))),
                 ("APPROVAL", "APPROVE", "INGESTION", VS, _workday(d - timedelta(days=10)))],
        "0005": [],
        "0006": [("SUBMISSION", "SUBMIT", "CATALOGUING", VS, _workday(d - timedelta(days=2)))],
        "0007": [("SUBMISSION", "SUBMIT", "CATALOGUING", VS, _workday(d - timedelta(days=30))),
                 ("CATALOGUING", "COMPLETE_CATALOGUING", "APPROVAL", KM, _workday(d - timedelta(days=24))),
                 ("APPROVAL", "APPROVE", "INGESTION", VS, _workday(d - timedelta(days=20))),
                 ("INGESTION", "COMPLETE_INGESTION", "ACCEPTANCE", TT, _workday(d - timedelta(days=4)))],
    }
    messages = {
        "0003": [(KM, _workday(d - timedelta(days=6)), "SYSTEM", None, None),
                 (VS, _workday(d - timedelta(days=5)), "USER", "收到。复审结论正在整理，预计本周内补齐后重新提交。",
                  "Noted. The review conclusion is being prepared; we expect to resubmit this week."),
                 (KM, _workday(d - timedelta(days=5)), "USER", "好的。补齐后延期申请会直接进入编目，不需要重新接入。",
                  "Thanks. Once complete, the extension goes straight to cataloguing; no new ingestion is needed.")],
        "0002": [(KM, _workday(d - timedelta(days=3)), "USER",
                  "编目已完成：密级沿用“受限”，业务领域补充了“受益所有人”。请在右侧《对照》中审阅全部字段后批准。",
                  "Cataloguing is complete: classification stays Restricted and the beneficial ownership domain was "
                  "added. Please review all fields in the side panel and approve.")],
    }
    n = 0
    logs: list[tuple] = []      # audit rows, written in time order at the end so log numbers follow time
    for rid, rtype, asset, title, details, _, _ in stories:
        request_id = f"REQ-{year}-{rid}"
        flow = flows[rid]
        created = flow[0][4] - timedelta(days=2) if flow else d - timedelta(days=1)
        stage = flow[-1][2] if flow else "SUBMISSION"
        conn.execute(
            "INSERT INTO request (request_id, request_type, workflow_stage, owner_dept, current_handler_dept, return_count,"
            " asset_id, version_id, title, details, created_by, created_at, updated_at)"
            " VALUES (%s,%s,%s,'RC_FCC',%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (request_id, rtype, stage, HANDLER[stage], sum(1 for f in flow if f[1] == "RETURN"), asset,
             "INT-CDD-PRO@3.2" if rid == "0001" else None, title, Jsonb(details), VS, _at(created, 9),
             _at(flow[-1][4] if flow else created, 11)))
        logs.append((_at(created, 9), VS, "CREATE_REQUEST", "request", request_id, None,
                     Jsonb({"request_type": rtype, "workflow_stage": "SUBMISSION"}), None))
        for f in flow:
            frm, action, to, actor, day = f[:5]
            reason, reason_en = (f[5], f[6]) if len(f) > 5 else (None, None)
            logs.append((_at(day, 15), actor, "WORKFLOW_ACTION", "request", request_id, Jsonb({"workflow_stage": frm}),
                         Jsonb({"workflow_stage": to, "action": action, **({"reason_en": reason_en} if reason_en else {})}), reason))
        if rid == "0007":     # already ingested: the submitted v1.1 file is parsed into a staged version awaiting acceptance
            from . import ingest
            pdf = sample_pdf(title, _csn_v11())
            conn.execute("INSERT INTO request_file (request_id, file_name, size_bytes, content, uploaded_at) VALUES (%s,%s,%s,%s,%s)",
                         (request_id, "complex-ownership-advisory-note-v1.1.pdf", len(pdf), pdf, _at(created, 10)))
            req = conn.execute("SELECT * FROM request WHERE request_id=%s", (request_id,)).fetchone()
            vid = ingest.ingest_request(conn, req, pdf)
            conn.execute("UPDATE request SET version_id=%s WHERE request_id=%s", (vid, request_id))
        if rid == "0004":     # the submitted file, so the tech team can ingest it
            pdf = sample_pdf(title, CORRESPONDENT)
            conn.execute("INSERT INTO request_file (request_id, file_name, size_bytes, content, uploaded_at) VALUES (%s,%s,%s,%s,%s)",
                         (request_id, "correspondent-banking-dd-standard-v1.0.pdf", len(pdf), pdf, _at(created, 10)))
        for actor, day, kind, text, text_en in messages.get(rid, []):
            if kind == "SYSTEM":
                ret = next(f for f in flow if f[1] == "RETURN")
                text, text_en = f"RETURN|{ret[0]}|{ret[5]}", f"RETURN|{ret[0]}|{ret[6]}"
            conn.execute("INSERT INTO discussion_message (request_id, account_id, kind, text, text_en, created_at)"
                         " VALUES (%s,%s,%s,%s,%s,%s)", (request_id, actor, kind, text, text_en, _at(day, 16)))
        n += 1
    for r in conn.execute("SELECT request_id, updated_at FROM request WHERE workflow_stage='COMPLETED' AND request_id LIKE %s",
                          (f"REQ-{year}-%",)).fetchall():
        rel = r["request_id"].replace("REQ-", "REL-")
        conn.execute("INSERT INTO release (release_id, request_id, status, created_at) VALUES (%s,%s,'RELEASED',%s)"
                     " ON CONFLICT DO NOTHING", (rel, r["request_id"], r["updated_at"]))
        logs.append((r["updated_at"] + timedelta(hours=6), TT, "EXECUTE_RELEASE", "release", rel, None,
                     Jsonb({"status": "RELEASED"}), None))     # the tech team executes the release decided by knowledge management
    for row in sorted(logs, key=lambda x: x[0]):
        conn.execute("INSERT INTO audit_log (occurred_at, actor_kind, actor_account, action, object_type, object_id,"
                     " before_value, after_value, reason) VALUES (%s,'ACCOUNT',%s,%s,%s,%s,%s,%s,%s)", row)
    conn.execute("SELECT setval('request_seq', 100)")
    seed_usage(conn, d, lang)
    seed_history(conn, d, lang)
    return n


USAGE = [  # (account, days ago, question, intent, refused, reason, feedback, note, points)
    ("ops-cdd-demo", 26, "海外慈善机构客户需要做哪些额外审查？", "POLICY_QUESTION", True, "no_evidence", None, None, []),
    ("cb-rm-demo", 19, "慈善机构客户开户要谁审批？", "POLICY_QUESTION", True, "no_evidence", None, None, []),
    ("ops-cdd-demo", 9, "海外慈善机构的理事会成员都要核实身份吗？", "POLICY_QUESTION", True, "no_evidence", None, None, []),
    ("cb-rm-demo", 15, "代理行关系需要做哪些尽调？", "POLICY_QUESTION", True, "no_evidence", None, None, []),
    ("ops-cdd-demo", 12, "高风险客户多久复审一次？", "POLICY_QUESTION", False, None, "WRONG",
     "回答写的是两年一次，但我记得高风险是每年。",
     ["高风险客户每 24 个月复审一次 [1]。", "触发事件发生时须立即复审 [1]。"]),
    ("cb-rm-demo", 7, "受益所有人信息要保存几年？", "POLICY_QUESTION", False, None, "WRONG", "没有区分地区，香港要求不同。",
     ["客户记录在关系结束后保存 5 年 [1]。"]),
    ("ops-cdd-demo", 5, "法人客户的受益所有人门槛是多少？", "POLICY_QUESTION", False, None, "USEFUL", None,
     ["法人客户中直接或间接持有 25% 或以上股份、表决权或权益的自然人为受益所有人 [1]。",
      "注意：自 2027-02-01 起，高风险客户门槛调整为 10%（待生效）[S1]。"]),
    ("cb-rm-demo", 4, "远程开户还能用视频方式吗？", "POLICY_QUESTION", False, None, "USEFUL", None,
     ["《远程开户临时措施》已于到期日失效，不能再据此办理 [1]。", "客户未亲临时，须至少采取一项额外措施 [2]。"]),
    ("ops-cdd-demo", 3, "信托的受益所有人包括哪些人？", "POLICY_QUESTION", False, None, None, None,
     ["信托的受益所有人包括委托人、受托人、保护人、受益人或受益人类别，以及最终控制信托的其他自然人 [1]。"]),
    ("cb-rm-demo", 2, "开户需要客户提供哪些资料？", "DOCUMENT_PREP", False, None, None, None,
     ["法人客户须提供名称、注册号、注册地址及主要营业地址 [1]。", "须识别受益所有人并合理核实其身份 [2]。"]),
]

USAGE_EN = [  # (question, note, points) in the same order, used when the demo is reset from the English interface
    ("What extra checks apply to overseas charity customers?", None, []),
    ("Who approves account opening for a charity customer?", None, []),
    ("Do all board members of an overseas charity need identity verification?", None, []),
    ("What due diligence does a correspondent banking relationship need?", None, []),
    ("How often are high-risk customers reviewed?", "The answer says every two years, but high risk should be yearly.",
     ["High-risk customers are reviewed every 24 months [1].", "A trigger event requires an immediate review [1]."]),
    ("How long must beneficial ownership information be kept?", "No regional distinction; Hong Kong has a different requirement.",
     ["Customer records are kept for 5 years after the relationship ends [1]."]),
    ("What is the beneficial ownership threshold for a legal entity customer?", None,
     ["A natural person who directly or indirectly holds 25% or more of the shares, voting rights or ownership interest "
      "is a beneficial owner [1].",
      "Note: from 2027-02-01 the threshold for high-risk customers changes to 10% (pending effective) [S1]."]),
    ("Can remote onboarding still be done by video?", None,
     ["The Temporary Remote Onboarding Measures expired on their expiry date and can no longer be applied [1].",
      "Where the customer is not physically present, at least one additional measure is required [2]."]),
    ("Who are the beneficial owners of a trust?", None,
     ["The beneficial owners of a trust include the settlor, trustees, protector, beneficiaries or class of "
      "beneficiaries, and any other natural person exercising ultimate control over the trust [1]."]),
    ("What documents must a customer provide to open an account?", None,
     ["A legal entity customer must provide its name, registration number, registered address and principal place "
      "of business [1].", "Beneficial owners must be identified and reasonable measures taken to verify their identity [2]."]),
]


def seed_usage(conn, today: date | None = None, lang: str = "zh") -> int:
    """Simulated earlier usage (hidden from the users' history lists; counted in operations reports)."""
    d = today or timeline.demo_date()
    for i, (acct, ago, q, intent, refused, reason, fb, note, points) in enumerate(USAGE, 1):
        if lang == "en":
            q, note_en, points = USAGE_EN[i - 1]
            note = note_en if note else None
        cid = f"C-demo{i:04d}"
        at = _at(_workday(d - timedelta(days=ago)), 9 + i % 7)
        conn.execute("INSERT INTO conversation (conversation_id, account_id, title, created_at, updated_at, hidden_at)"
                     " VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING", (cid, acct, q[:80], at, at, at))
        answer = {"intent": intent, "points": points, "refused": refused, "reason": reason, "summary": "", "evidence": [],
                  "notices": [], "terms": [], "cited": [], "followups": [],
                  "retrieved": 0 if refused else 4 + i % 3, "outside_access": 0}   # source versions retrieved for the answer
        conn.execute("INSERT INTO qa_turn (conversation_id, question, as_of, regions, version_mode, answer, refused, intent,"
                     " feedback, feedback_note, created_at) VALUES (%s,%s,%s,'{}','CURRENT',%s,%s,%s,%s,%s,%s)",
                     (cid, q, at.date(), Jsonb(answer), refused, intent, fb, note, at))
    return len(USAGE)


# Visible history for the business demo accounts, taken from the stored answers to common questions
HISTORY = {"cb-rm-demo": ["R01", "V03"], "ops-cdd-demo": ["D01", "M01"]}


def seed_history(conn, today: date | None = None, lang: str = "zh") -> int:
    """Give each business demo account a few earlier conversations, so the history is never empty."""
    import yaml
    from . import answer
    from .config import EVALUATION_DIR
    stored = answer.demo_answers().get(lang, {})
    qs = {q["eval_id"]: q[lang] for q in
          yaml.safe_load((EVALUATION_DIR / "common_questions.yaml").read_text(encoding="utf-8"))["questions"]}
    d, n = today or timeline.demo_date(), 0
    for acct, ids in HISTORY.items():
        for k, eid in enumerate(ids):
            q = qs.get(eid)
            if not q or q not in stored:
                continue
            out = stored[q]
            at = _at(_workday(d - timedelta(days=2 + 3 * k)), 10 + k)
            cid = f"C-hist-{acct[:3]}{k}"
            conn.execute("INSERT INTO conversation (conversation_id, account_id, title, created_at, updated_at)"
                         " VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING", (cid, acct, q[:80], at, at))
            conn.execute("INSERT INTO qa_turn (conversation_id, question, as_of, regions, version_mode, answer, refused,"
                         " intent, created_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                         (cid, q, at.date(), out.get("regions") or [], out.get("mode") or "CURRENT", Jsonb(out),
                          out["refused"], out["intent"], at))
            n += 1
    return n


# Tables written while using the demo; a reset empties them, then the sources and stories are loaded again
RUNTIME_TABLES = ["request", "request_file", "discussion_message", "correction", "release", "consultation", "qa_turn",
                  "conversation", "usage_event", "ops_item", "eval_set", "model_registry", "audit_log", "app_setting"]


def reset(conn, external: bool = True, lang: str = "zh") -> dict[str, int]:
    """Return the demo to its clean starting state. Vectors already computed for unchanged passages are kept.
    Simulated usage is seeded in the language of the interface that runs the reset."""
    from . import graph, ingest, lifecycle, models
    import hashlib
    key = lambda cid, text: (cid, hashlib.md5(text.encode()).hexdigest())   # noqa: E731
    kept = {key(r["chunk_id"], r["text"]): r["embedding"] for r in conn.execute(
        "SELECT chunk_id, text, embedding::text AS embedding FROM chunk WHERE embedding IS NOT NULL")}
    conn.execute(f"TRUNCATE {', '.join(RUNTIME_TABLES)} RESTART IDENTITY CASCADE")
    conn.execute("DELETE FROM field_registry WHERE request_id IS NOT NULL")
    for f in ingest.UPLOAD_DIR.glob("upload-*.pdf"):      # files parsed from requests since the last reset
        f.unlink()
    lifecycle.set_clock(conn, None)
    counts = ingest.ingest_all(conn, external=external)
    for r in conn.execute("SELECT chunk_id, text FROM chunk").fetchall():
        if (vec := kept.get(key(r["chunk_id"], r["text"]))):
            conn.execute("UPDATE chunk SET embedding=%s::vector WHERE chunk_id=%s", (vec, r["chunk_id"]))
    counts["demo_requests"] = seed_requests(conn, lang=lang)
    conn.commit()
    counts["embedded"] = models.index_chunks(conn)      # only passages that are new or changed
    counts |= graph.build(conn)
    conn.commit()
    return counts


# A submitted file for the new-knowledge story (personal project simulation) --------------------------------------
CORRESPONDENT = [
    ("1 Purpose and scope", [
        ("1.1", "This standard sets the due diligence the Bank applies before it opens or maintains a correspondent "
                "relationship with a respondent institution, and while the relationship continues."),
        ("1.2", "It applies to every relationship in which the Bank provides accounts, clearing or payment services to "
                "another financial institution, in all regions.")]),
    ("2 Due diligence before onboarding", [
        ("2.1", "The relationship manager must collect the respondent's ownership and management structure, licence, "
                "regulatory status, business model and the customer base it serves."),
        ("2.2", "The respondent's anti-money laundering and sanctions controls must be assessed with a questionnaire "
                "and public information, including any regulatory action in the last five years."),
        ("2.3", "Relationships with shell banks are prohibited. The respondent must confirm it does not allow shell banks "
                "to use its accounts.")]),
    ("3 Approval and enhanced measures", [
        ("3.1", "A new correspondent relationship requires approval by senior management and by Financial Crime "
                "Compliance before any account is opened."),
        ("3.2", "Payable-through accounts are permitted only when the respondent performs due diligence on the customers "
                "with direct access and can provide that information on request."),
        ("3.3", "Respondents in higher-risk jurisdictions are subject to enhanced due diligence and an annual review.")]),
    ("4 Ongoing monitoring", [
        ("4.1", "Relationships are reviewed at least every two years, and at once when adverse information or unusual "
                "activity is identified."),
        ("4.2", "Where concerns cannot be resolved, the relationship is restricted or exited, with the decision "
                "recorded by Financial Crime Compliance.")]),
]


def _csn_v11() -> list:
    """Sections of the advisory note v1.1: the v1.0 text with layered nominee arrangements added to clause 4.3."""
    from . import sources
    p = sources.load_policy(sources.INTERNAL_DIR / "INT-CSN_v1.0.md")
    out: list = []
    for c in p.clauses:
        text = c.text
        if c.clause_no == "4.3":
            text += (" Where nominee arrangements are layered, with one nominee acting for another, trace each layer to "
                     "the ultimate nominator and treat that person as a potential beneficial owner.")
        if not out or out[-1][0] != c.heading:
            out.append((c.heading, []))
        out[-1][1].append((c.clause_no, text))
    return out


def sample_pdf(title: str, sections: list) -> bytes:
    """A short PDF in the house layout of the internal sources (bold clause numbers, body text at 9.5 pt)."""
    import io
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
    from xml.sax.saxutils import escape
    body = ParagraphStyle("b", fontName="Helvetica", fontSize=9.5, leading=13)
    head = ParagraphStyle("h", fontName="Helvetica-Bold", fontSize=11, leading=15, spaceBefore=8)
    note = ParagraphStyle("n", fontName="Helvetica-Oblique", fontSize=8, leading=11)
    story = [Paragraph(f"<b>{escape(title)}</b>", ParagraphStyle("t", fontName="Helvetica-Bold", fontSize=15, leading=20)),
             Paragraph("Personal project simulation. Not a real bank document.", note), Spacer(1, 6)]
    for heading, clauses in sections:
        story.append(Paragraph(escape(heading), head))
        for no, text in clauses:
            story.append(Paragraph(f"<b>{no}</b> {escape(text)}", body))
            story.append(Spacer(1, 3))
    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm).build(story)
    return buf.getvalue()
