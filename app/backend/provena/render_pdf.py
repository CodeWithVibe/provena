"""Render the simulated internal policies to PDF with dates resolved for the demo date.

The PDFs are generated (sources/internal/pdf/, not committed) because their dates move with the demo date.
"""
import re
from datetime import date
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from . import sources, timeline
from .knowledge import label

OUT_DIR = sources.INTERNAL_DIR / "pdf"
INK = colors.HexColor("#1B3A5C")
GREY = colors.HexColor("#6B6B6B")
RULE = colors.HexColor("#D9D9D9")
CLASS_COLOUR = {"PUBLIC": GREY, "GENERAL": GREY, "RESTRICTED": colors.HexColor("#B4690E"),
                "CONFIDENTIAL": colors.HexColor("#A32D2D")}
NOTICE = "Personal project simulation. Fictitious bank document; not for real use."
BANNER = ("This document is fictitious and was written for a personal project. It does not describe "
          "any real bank, organisation or person, and must not be used for real compliance decisions. "
          "Public regulatory texts are cited only as the basis of the simulation.")

base = dict(fontName="Helvetica", fontSize=9.5, leading=13.5, alignment=TA_LEFT)
S = {
    "title": ParagraphStyle("title", **{**base, "fontName": "Helvetica-Bold", "fontSize": 17, "leading": 21,
                                        "textColor": INK, "spaceAfter": 4}),
    "h2": ParagraphStyle("h2", **{**base, "fontName": "Helvetica-Bold", "fontSize": 11, "leading": 14,
                                  "textColor": INK, "spaceBefore": 10, "spaceAfter": 4}),
    "clause": ParagraphStyle("clause", **{**base, "leftIndent": 26, "firstLineIndent": -26, "spaceAfter": 4}),
    "basis": ParagraphStyle("basis", **{**base, "fontName": "Helvetica-Oblique", "fontSize": 7.8, "leading": 10,
                                        "textColor": GREY, "leftIndent": 26, "spaceAfter": 5}),
    "cell": ParagraphStyle("cell", **{**base, "fontSize": 8.5, "leading": 11}),
    "banner": ParagraphStyle("banner", **{**base, "fontSize": 11.5, "leading": 16, "textColor": INK}),
    "small": ParagraphStyle("small", **{**base, "fontSize": 8, "leading": 10, "textColor": GREY}),
}


def _table(rows, widths, header=False):
    t = Table([[Paragraph(escape(str(c)), S["cell"]) for c in r] for r in rows], colWidths=widths)
    style = [("GRID", (0, 0), (-1, -1), 0.4, RULE), ("VALIGN", (0, 0), (-1, -1), "TOP"),
             ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]
    if header:
        style.append(("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F1F4F8")))
    t.setStyle(TableStyle(style))
    return t


def _control_rows(p: sources.Policy, v: dict) -> list[list[str]]:
    m = p.meta
    dept = lambda code: label("enums", code, enum="department")
    rows = [["Document ID", m["asset_id"], "Version", m["version"]],
            ["Document type", label("enums", m["asset_type"], enum="asset_type"),
             "Classification", label("enums", m["classification"], enum="classification")],
            ["Region", ", ".join(label("enums", r, enum="region") for r in m["region"]),
             "Normative status", label("enums", m["normative_status"], enum="normative_status")],
            ["Owner", dept(m["owner_dept"]), "Steward", dept(m["steward_dept"])],
            ["Approved", v["approved"].isoformat(), "Effective", v["effective"].isoformat()]]
    if "expiry" in v:
        rows.append(["Expiry", v["expiry"].isoformat(), "", ""])
    elif "next_review_date" in v:
        rows.append(["Next review", v["next_review_date"].isoformat(), "Review cycle", f"{v['review_cycle']} months"])
    return rows


def render(p: sources.Policy, today: date | None = None) -> bytes:
    today = today or timeline.demo_date()
    v = timeline.load(today)[p.meta["asset_id"]][p.meta["version"]]
    names = {k: s["short_name"] for k, s in sources.registry().items()}
    body = sources.render_dates(p, today)
    out = OUT_DIR / f"{p.path.stem}.pdf"
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    classification = label("enums", p.meta["classification"], enum="classification")
    colour = CLASS_COLOUR[p.meta["classification"]]

    def page(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica-Bold", 9.5)
        canvas.setFillColor(INK)
        canvas.drawString(18 * mm, A4[1] - 11 * mm, NOTICE)
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(GREY)
        canvas.drawRightString(A4[0] - 18 * mm, A4[1] - 11 * mm, f"{p.meta['asset_id']} v{p.meta['version']}")
        canvas.drawString(18 * mm, 10 * mm, p.title)
        canvas.drawRightString(A4[0] - 18 * mm, 10 * mm, f"Page {doc.page}")
        canvas.setFillColor(colour)
        canvas.setFont("Helvetica-Bold", 7.5)
        canvas.drawCentredString(A4[0] / 2, 10 * mm, classification.upper())
        canvas.restoreState()

    banner = Table([[Paragraph(f"<b>PERSONAL PROJECT SIMULATION</b><br/>{escape(BANNER)}", S["banner"])]],
                   colWidths=[174 * mm])
    banner.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.8, INK),
                                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#EEF3F8")),
                                ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                                ("LEFTPADDING", (0, 0), (-1, -1), 9)]))
    flow = [banner, Spacer(1, 10), Paragraph(escape(p.title), S["title"]), Spacer(1, 4),
            _table(_control_rows(p, v), [30 * mm, 57 * mm, 30 * mm, 57 * mm]), Spacer(1, 6)]
    if p.meta.get("revision_table"):
        flow += [Paragraph("Revision table", S["h2"]),
                 _table([["Clause", "Change", "Summary"]] +
                        [[r["clause"], label("enums", r["change"], enum="change_marker"), r["summary"]] for r in p.meta["revision_table"]],
                        [18 * mm, 22 * mm, 134 * mm], header=True)]
    table_rows: list[list[str]] = []
    for line in body.splitlines() + [""]:
        if line.startswith("|"):
            cells = [c.strip() for c in line.strip("|").split("|")]
            if not set("".join(cells)) <= set("-: "):
                table_rows.append(cells)
            continue
        if table_rows:
            n = len(table_rows[0])
            flow += [_table(table_rows, [174 * mm / n] * n, header=True), Spacer(1, 5)]
            table_rows = []
        if line.startswith("# ") or not line.strip():
            continue
        if line.startswith("## "):
            flow.append(Paragraph(escape(line[3:]), S["h2"]))
        elif m := sources.BASIS_RE.match(line):
            flow.append(Paragraph(escape(f"Regulatory basis: {names[m['source']]}, {m['locator']}"), S["basis"]))
        elif m := sources.CLAUSE_RE.match(line):
            flow.append(Paragraph(f"<b>{m['no']}</b>&nbsp;&nbsp;{escape(m['text'])}", S["clause"]))
        else:
            flow.append(Paragraph(escape(line), S["clause"]))
    doc = SimpleDocTemplate(str(out), pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm,
                            topMargin=18 * mm, bottomMargin=18 * mm, title=p.title,
                            author="Provena personal project simulation", subject=NOTICE)
    doc.build(flow, onFirstPage=page, onLaterPages=page)
    return out.read_bytes()


def render_all(today: date | None = None) -> list[str]:
    done = []
    for p in sources.policies():
        render(p, today)
        done.append(p.path.stem)
    return done


if __name__ == "__main__":
    print("\n".join(render_all()))
