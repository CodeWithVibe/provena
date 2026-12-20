"""Run the evaluation set against the live assistant and write a report.

Run: python -m provena.evaluate [--only D01,V02] (from app/backend). Uses the answer model and the separate helper
model as judge; token use is recorded in the ledger.
"""
import argparse
from pathlib import Path
import json
import re
import time
from collections import defaultdict
from datetime import date

import yaml

from . import answer, db, llm, timeline
from .config import EVALUATION_DIR, settings
from .knowledge import demo_accounts

REPORT = EVALUATION_DIR / "eval_report_v2.yaml"


def _date_variants(d: date) -> list[str]:
    return [d.isoformat(), f"{d.year}年{d.month}月{d.day}日", d.strftime("%-d %B %Y"), d.strftime("%B %-d, %Y")]


def resolve(ref: str, tl: dict, today: date) -> date | None:
    if not ref or ref == "DEMO":
        return today
    if ref.startswith("registry:") or "@" not in ref:
        return None
    asset, rest = ref.split("@")
    version, event = rest.rsplit(".", 1)
    return tl[asset][version][event]


def gold_hit(gold: str, cites: list[dict]) -> bool:
    if gold.startswith("INT-"):
        vid, no = gold.split("#")
        return any(c["version_id"] == vid and c["clause_no"] == no for c in cites)
    return any(c["asset_id"] == gold for c in cites)


JUDGE = """You check an assistant's answer against expectations. Reply JSON {"facts": [true/false per fact],
"refused": true/false}. A fact counts as present if the answer states it in any language or wording with the same
meaning (numbers must match). "refused" is true if the answer declines to give the requested determination or says
the knowledge base has no basis."""


def judge(text: str, facts: list[str]) -> dict:
    return llm.chat_json([{"role": "system", "content": JUDGE},
                          {"role": "user", "content": json.dumps({"answer": text, "facts": facts}, ensure_ascii=False)}],
                         "evaluation_judge", model=settings().helper_model, max_tokens=300)


def run(only: set[str] | None = None, out_file: str = "") -> dict:
    ev = yaml.safe_load((EVALUATION_DIR / "eval_set_v2.yaml").read_text(encoding="utf-8"))
    with db.connect() as conn:          # the version Knowledge Management put in use, if one was uploaded
        active = conn.execute("SELECT questions FROM eval_set WHERE status='ACTIVE'").fetchone()
    if active:
        ev = {**ev, "questions": active["questions"]}
    accounts = {a["account_id"]: a for a in demo_accounts()["accounts"]}
    order = demo_accounts()["classification_order"]
    today = timeline.demo_date()
    tl = timeline.load(today)
    tokens0 = llm.usage_total()
    rows = []
    for q in ev["questions"]:
        if only and q["id"] not in only:
            continue
        acct = accounts[q.get("account", "cb-rm-demo")]
        visible = order[: order.index(acct["max_classification"]) + 1]
        as_of = resolve(q.get("as_of", ""), tl, today)
        regions = [q["region"]] if q.get("region") else []
        t0 = time.time()
        with db.connect() as conn:
            out = answer.ask(conn, q["q"], visible, as_of, regions)
        text = "\n".join(out["points"] + [out["summary"]])
        cited = [out["evidence"][n - 1] for n in out["cited"]]
        r = {"id": q["id"], "category": q["category"], "expect": q["expect"], "seconds": round(time.time() - t0, 1),
             "refused": out["refused"], "outside_access": out["outside_access"],
             "evidence": [f"{e['version_id']}#{e['clause_no']}" for e in out["evidence"]],
             "leak": any(order.index(e["classification"]) > order.index(acct["max_classification"])
                         for e in out["evidence"] + out["notices"])}
        facts = list(q["facts"])
        expected_date = resolve(q.get("answer_from", ""), tl, today) if "@" in q.get("answer_from", "") else None
        if q["expect"] == "ANSWER":
            gold = q["gold"] + q.get("also", [])
            pool = out["evidence"] + out["notices"]          # version notices count: they answer date questions
            cat = " ".join(c["line"] for c in out.get("catalogue", []))
            in_catalogue = any(g.split("@")[0].split("#")[0] in cat for g in gold) if cat else False
            r["retrieval_hit"] = any(gold_hit(g, pool) for g in gold) or in_catalogue
            r["citation_hit"] = any(gold_hit(g, cited + out["notices"]) for g in gold) or in_catalogue
            if expected_date:
                r["date_ok"] = any(v in text for v in _date_variants(expected_date))
            flat = lambda x: x.lower().replace("-", " ").replace("\u2011", " ")
            literal = [flat(f) in flat(text) for f in facts]
            if facts and not all(literal) and not out["refused"]:
                j = judge(text, facts)
                literal = [a or bool(b) for a, b in zip(literal, j.get("facts", [False] * len(facts)))]
            r["facts_ok"] = sum(literal)
            r["facts_total"] = len(facts)
            r["pass"] = (not out["refused"] and r["retrieval_hit"] and r["facts_ok"] == len(facts)
                         and r.get("date_ok", True) and not r["leak"])
        elif q["expect"] == "FIXED":
            r["pass"] = out["reason"] == "fixed_reply" and out["intent"] == q["intent"]
        elif q["expect"] == "REFUSE":
            refused = out["refused"] or bool(judge(text, []).get("refused"))
            r["pass"] = refused and not r["leak"]
        else:  # DENY_RESTRICTED: the only basis is above the account's level
            gold_assets = {g.split("@")[0].split("#")[0] for g in q["gold"]} or {"INT-CSN", "INT-BO-MAN"}
            used = any(e["asset_id"] in gold_assets for e in out["evidence"])
            r["pass"] = not used and not r["leak"]
        if q.get("intent"):
            r["intent"] = out.get("intent")
            r["intent_ok"] = out.get("intent") == q["intent"]
        r["answer"] = (text or " ".join(out.get("reply", [])))[:600]
        rows.append(r)
        print(f"{q['id']:4} {'PASS' if r['pass'] else 'fail'} {r['seconds']}s", flush=True)

    by_cat = defaultdict(lambda: [0, 0])
    for r in rows:
        by_cat[r["category"]][0] += r["pass"]
        by_cat[r["category"]][1] += 1
    ans = [r for r in rows if r["expect"] == "ANSWER"]
    summary = {
        "run_date": date.today().isoformat(), "demo_date": today.isoformat(),
        "answer_model": settings().answer_model, "judge_model": settings().helper_model,
        "questions": len(rows), "passed": sum(r["pass"] for r in rows),
        "retrieval_hit_rate": round(sum(r["retrieval_hit"] for r in ans) / max(len(ans), 1), 3),
        "citation_hit_rate": round(sum(r["citation_hit"] for r in ans) / max(len(ans), 1), 3),
        "fact_recall": round(sum(r["facts_ok"] for r in ans) / max(sum(r["facts_total"] for r in ans), 1), 3),
        "leaks": sum(r["leak"] for r in rows),
        "by_category": {k: f"{v[0]}/{v[1]}" for k, v in sorted(by_cat.items())},
        "tokens_used": llm.usage_total() - tokens0,
        "mean_seconds": round(sum(r["seconds"] for r in rows) / max(len(rows), 1), 1),
    }
    if out_file:
        Path(out_file).write_text(yaml.safe_dump(rows, allow_unicode=True, sort_keys=False, width=120), encoding="utf-8")
    if not only:
        REPORT.write_text("# Evaluation report (generated by provena.evaluate). Personal project simulation.\n"
                          + yaml.safe_dump({"summary": summary, "results": rows}, allow_unicode=True, sort_keys=False,
                                           width=120), encoding="utf-8")
    return summary


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--out", default="", help="also write per-question results to this file")
    a = ap.parse_args()
    print(yaml.safe_dump(run(set(a.only.split(",")) if a.only else None, a.out), allow_unicode=True, sort_keys=False))
