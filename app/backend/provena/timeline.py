"""Resolve the relative source timeline (knowledge/assets/source_timeline.yaml) against a demo date."""
import calendar
import os
from datetime import date, timedelta

import yaml

from .config import REPO_ROOT

TIMELINE_FILE = REPO_ROOT / "knowledge" / "assets" / "source_timeline.yaml"
SHIFT_BACK = {"approved", "submitted"}
SHIFT_FORWARD = {"withdrawn"}


_override: date | None = None     # demo clock (test / public demo only), set through the tech team's test environment


def set_override(d: date | None) -> None:
    global _override
    _override = d


def demo_date() -> date:
    """The demo 'today': the demo clock if set, else PROVENA_DEMO_DATE (ISO date), else the real date."""
    if _override:
        return _override
    value = os.environ.get("PROVENA_DEMO_DATE")
    return date.fromisoformat(value) if value else date.today()


def _add_months(year: int, month: int, n: int) -> tuple[int, int]:
    total = year * 12 + (month - 1) + n
    return total // 12, total % 12 + 1


def resolve(spec: dict, today: date, kind: str = "", effective: date | None = None) -> date:
    if "before" in spec:
        result = effective - timedelta(days=spec["before"])
        if kind in SHIFT_BACK and result.weekday() >= 5:
            result -= timedelta(days=result.weekday() - 4)
        return result
    if "q" in spec:
        first_month = (today.month - 1) // 3 * 3 + 1
        y, m = _add_months(today.year, first_month, 3 * spec["q"])
        return date(y, m, 1)
    y, m = _add_months(today.year, today.month, spec["m"])
    day = calendar.monthrange(y, m)[1] if spec["d"] == "last" else spec["d"]
    result = date(y, m, day)
    if kind in SHIFT_FORWARD and result.weekday() >= 5:
        result += timedelta(days=7 - result.weekday())
    elif kind in SHIFT_BACK and result.weekday() >= 5:
        result -= timedelta(days=result.weekday() - 4)
    return result


def add_months(d: date, n: int) -> date:
    y, m = _add_months(d.year, d.month, n)
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def load(today: date | None = None) -> dict[str, dict[str, dict]]:
    """{asset_id: {version: {event: date | value}}} with next_review_date and lifecycle_status derived."""
    today = today or demo_date()
    raw = yaml.safe_load(TIMELINE_FILE.read_text(encoding="utf-8"))["assets"]
    out: dict[str, dict[str, dict]] = {}
    for asset_id, a in raw.items():
        versions = {}
        for ver, events in a["versions"].items():
            eff = resolve(events["effective"], today)
            v = {k: resolve(s, today, k, eff) if isinstance(s, dict) else s for k, s in events.items()}
            if "review_cycle" in v:
                v["next_review_date"] = add_months(v["effective"], v["review_cycle"])
            versions[ver] = v
        ordered = sorted(versions.items(), key=lambda kv: kv[1]["effective"])
        for i, (ver, v) in enumerate(ordered):
            later = [w for _, w in ordered[i + 1:] if w["effective"] <= today]
            if "withdrawn" in v and v["withdrawn"] <= today:
                v["lifecycle_status"] = "WITHDRAWN"
            elif "expiry" in v and v["expiry"] < today:
                v["lifecycle_status"] = "EXPIRED"
            elif v["effective"] > today:
                v["lifecycle_status"] = "PENDING_EFFECTIVE"
            elif later:
                v["lifecycle_status"] = "SUPERSEDED"
            else:
                v["lifecycle_status"] = "EFFECTIVE"
        out[asset_id] = versions
    return out
