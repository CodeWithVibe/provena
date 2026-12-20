"""Loads the governed knowledge files: data dictionary, metadata standard, workflow table, demo accounts."""
from functools import lru_cache

import yaml

from .config import STANDARDS_DIR

METADATA_STANDARD_FILE = "metadata_standard_v1.3.yaml"


def _load(name: str) -> dict:
    with open(STANDARDS_DIR / name, encoding="utf-8") as f:
        return yaml.safe_load(f)


@lru_cache
def dictionary() -> dict:
    return _load("data_dictionary.yaml")


@lru_cache
def metadata_standard() -> dict:
    return _load(METADATA_STANDARD_FILE)


@lru_cache
def workflow() -> dict:
    return _load("workflow_transitions.yaml")


@lru_cache
def demo_accounts() -> dict:
    return _load("demo_accounts.yaml")


def enum_values(enum: str) -> list[str]:
    return list(dictionary()["enums"][enum].keys())


def label(section: str, key: str, lang: str = "en", enum: str | None = None) -> str:
    d = dictionary()[section]
    entry = d[enum][key] if enum else d[key]
    return entry[lang]


def actor_display(account_id: str | None, lang: str = "en", component: str | None = None) -> str:
    """Operation-log display: 'Display name (Department)', or 'System' / 'System (component)'."""
    if account_id is None:
        sys = label("ui", "system.actor", lang)
        return f"{sys}（{component}）" if component and lang == "zh" else (
            f"{sys} ({component})" if component else sys)
    acct = next(a for a in demo_accounts()["accounts"] if a["account_id"] == account_id)
    name = label("accounts", account_id, lang)
    dept = label("enums", acct["department"], lang, enum="department")
    return f"{name}（{dept}）" if lang == "zh" else f"{name} ({dept})"


def transition_rows() -> list[tuple[str, str, str, str, str]]:
    rows = []
    for pathway in workflow()["pathways"]:
        for rt in pathway["request_types"]:
            for t in pathway["transitions"]:
                rows.append((rt, t["from"], t["action"], t["actor"], t["to"]))
    return rows
