"""Simulated internal policies (sources/internal/*.md) and the external source registry.

A policy file is YAML front matter plus Markdown. Numbered clauses ("4.1 ...") may be followed by
basis lines that tie them to an external source with a verbatim quote:
    > Basis: EXT-UK-MLR-2017 | reg. 28(3A) | "take reasonable measures to understand ..."
Date placeholders: {{effective}}, {{approved}}, {{next_review_date}} for the document's own version,
and {{ASSET@VERSION.event}} for another document's timeline event.
"""
import re
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import yaml

from . import timeline
from .config import REPO_ROOT

INTERNAL_DIR = REPO_ROOT / "sources" / "internal"
EXTERNAL_DIR = REPO_ROOT / "sources" / "external"
ORIGINALS_DIR = EXTERNAL_DIR / "originals"

BASIS_RE = re.compile(r'^> Basis: (?P<source>[A-Z0-9-]+) \| (?P<locator>[^|]+?) \| "(?P<quote>[^"]+)"\s*$')
CLAUSE_RE = re.compile(r"^(?P<no>\d+\.\d+(?:\.\d+)?) (?P<text>.+)$")
PLACEHOLDER_RE = re.compile(r"\{\{([A-Za-z0-9_.@-]+)\}\}")


@dataclass
class Basis:
    source_id: str
    locator: str
    quote: str


@dataclass
class Clause:
    clause_no: str
    heading: str
    text: str
    basis: list[Basis] = field(default_factory=list)


@dataclass
class Policy:
    path: Path
    meta: dict
    title: str
    body: str
    clauses: list[Clause]


def load_policy(path: Path) -> Policy:
    raw = path.read_text(encoding="utf-8")
    _, front, body = raw.split("---\n", 2)
    meta = yaml.safe_load(front)
    title, heading, clauses = "", "", []
    for line in body.splitlines():
        if line.startswith("# "):
            title = line[2:].strip()
        elif line.startswith("## "):
            heading = line[3:].strip()
        elif m := BASIS_RE.match(line):
            clauses[-1].basis.append(Basis(m["source"], m["locator"].strip(), m["quote"]))
        elif m := CLAUSE_RE.match(line):
            clauses.append(Clause(m["no"], heading, m["text"].strip()))
    return Policy(path, meta, title, body, clauses)


def policies() -> list[Policy]:
    return [load_policy(p) for p in sorted(INTERNAL_DIR.glob("*.md")) if p.name != "README.md"]


def registry() -> dict[str, dict]:
    data = yaml.safe_load((EXTERNAL_DIR / "registry.yaml").read_text(encoding="utf-8"))
    return {s["source_id"]: s for s in data["sources"]}


def normalise(text: str) -> str:
    text = text.replace("￾", "").replace("­", "").replace("’", "'").replace("‘", "'")
    return re.sub(r"\s+", " ", text).strip().lower()


def render_dates(policy: Policy, today: date | None = None) -> str:
    """Policy body with every date placeholder replaced by an ISO date from the timeline."""
    tl = timeline.load(today)
    own = tl[policy.meta["asset_id"]][policy.meta["version"]]

    def sub(m: re.Match) -> str:
        key = m.group(1)
        if "@" in key:
            ref, event = key.split(".", 1) if key.count(".") == 1 else key.rsplit(".", 1)
            asset, version = ref.split("@")
            return tl[asset][version][event].isoformat()
        return own[key].isoformat()

    return PLACEHOLDER_RE.sub(sub, policy.body)
