"""Daily lifecycle job and demo clock.

The job derives each released version's status from its dates, so it can run any number of times and also after the
demo clock is moved back: the latest version in effect is EFFECTIVE, earlier ones SUPERSEDED, later ones
PENDING_EFFECTIVE; an effective version past its expiry date is EXPIRED. Chunk metadata follows the version, so
retrieval sees the change at once without new vectors. Changes are logged as "System (component)".
"""
from datetime import date

from . import db, timeline, workflow

RELEASED = ("PENDING_EFFECTIVE", "EFFECTIVE", "SUPERSEDED", "EXPIRED")


def run(conn, today: date | None = None, component: str = "scheduler") -> list[dict]:
    today = today or timeline.demo_date()
    rows = conn.execute(
        "SELECT version_id, asset_id, lifecycle_status, effective_date, expiry_date FROM asset_version"
        " WHERE lifecycle_status = ANY(%s) AND effective_date IS NOT NULL ORDER BY asset_id, effective_date",
        (list(RELEASED),)).fetchall()
    by_asset: dict[str, list[dict]] = {}
    for r in rows:
        by_asset.setdefault(r["asset_id"], []).append(r)
    changes = []
    for versions in by_asset.values():
        in_force = [v for v in versions if v["effective_date"] <= today]
        current = in_force[-1]["version_id"] if in_force else None
        for v in versions:
            if v["effective_date"] > today:
                new = "PENDING_EFFECTIVE"
            elif v["version_id"] != current:
                new = "SUPERSEDED"
            elif v["expiry_date"] and v["expiry_date"] <= today:
                new = "EXPIRED"
            else:
                new = "EFFECTIVE"
            if new != v["lifecycle_status"]:
                conn.execute("UPDATE asset_version SET lifecycle_status=%s WHERE version_id=%s", (new, v["version_id"]))
                conn.execute("UPDATE chunk SET lifecycle_status=%s WHERE version_id=%s", (new, v["version_id"]))
                workflow.write_log(conn, None, "LIFECYCLE_UPDATE", "asset_version", v["version_id"],
                                   before={"lifecycle_status": v["lifecycle_status"]}, after={"lifecycle_status": new},
                                   component=component)
                changes.append({"version_id": v["version_id"], "from": v["lifecycle_status"], "to": new})
    return changes


def load_clock() -> None:
    """Restore a demo clock set earlier (kept in app_setting) when the server starts."""
    try:
        with db.connect() as conn:
            row = conn.execute("SELECT value FROM app_setting WHERE key='demo_clock'").fetchone()
        timeline.set_override(date.fromisoformat(row["value"]) if row and row["value"] else None)
    except Exception:
        timeline.set_override(None)


def set_clock(conn, d: date | None) -> list[dict]:
    conn.execute("INSERT INTO app_setting (key, value) VALUES ('demo_clock', %s)"
                 " ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", (d.isoformat() if d else None,))
    timeline.set_override(d)
    return run(conn, timeline.demo_date(), component="demo_clock")


STAGED = ("DRAFT", "APPROVED")


def validity(conn, asset_id: str) -> None:
    """Passage validity windows follow the released versions: each applies until the next takes effect, it expires
    (the day after the expiry date) or it is withdrawn."""
    from datetime import timedelta
    vs = conn.execute("SELECT version_id, effective_date, expiry_date, withdrawal_date FROM asset_version"
                      " WHERE asset_id=%s AND lifecycle_status <> ALL(%s) AND effective_date IS NOT NULL"
                      " ORDER BY effective_date", (asset_id, list(STAGED))).fetchall()
    for i, v in enumerate(vs):
        ends = [vs[i + 1]["effective_date"] if i + 1 < len(vs) else None,
                v["expiry_date"] + timedelta(days=1) if v["expiry_date"] else None, v["withdrawal_date"]]
        conn.execute("UPDATE chunk SET effective_from=%s, effective_to=%s WHERE version_id=%s",
                     (v["effective_date"], min([e for e in ends if e], default=None), v["version_id"]))
        if i:
            conn.execute("UPDATE asset_version SET superseded_by=%s WHERE version_id=%s", (v["version_id"], vs[i - 1]["version_id"]))


META_FIXED = {"version_id", "asset_id", "version_number", "lifecycle_status", "supersedes", "superseded_by", "ext",
              "ingestion_status", "index_status", "embedding_model", "chunk_count", "file_format", "page_count",
              "checksum_sha256", "machine_readability", "extraction_quality", "revision_table", "change_type"}


def apply_release(conn, req: dict, version_id: str, today: date) -> None:
    """What executing a release does, by request type: show a staged version, change the metadata of the version in
    force, or withdraw it. Statuses then follow the dates."""
    from . import ingest
    d = req["details"]
    if req["request_type"] in ("NEW_ASSET", "NEW_VERSION"):
        conn.execute("UPDATE asset_version SET lifecycle_status='PENDING_EFFECTIVE', index_status='PRODUCTION'"
                     " WHERE version_id=%s", (version_id,))
        conn.execute("UPDATE chunk SET lifecycle_status='PENDING_EFFECTIVE' WHERE version_id=%s", (version_id,))
    elif req["request_type"] == "WITHDRAWAL":
        day = d.get("withdrawal_date") or d.get("effective_date") or today.isoformat()
        conn.execute("UPDATE asset_version SET withdrawal_date=%s, withdrawal_reason=COALESCE(%s, withdrawal_reason)"
                     " WHERE version_id=%s", (day, d.get("withdrawal_reason") or None, version_id))
        if date.fromisoformat(str(day)) <= today:
            conn.execute("UPDATE asset_version SET lifecycle_status='WITHDRAWN' WHERE version_id=%s", (version_id,))
            conn.execute("UPDATE chunk SET lifecycle_status='WITHDRAWN' WHERE version_id=%s", (version_id,))
    else:      # extension or change request: the version in force takes the new metadata
        cols = ingest.columns(conn) - META_FIXED
        sets = {k: v for k, v in d.items() if k in cols and v not in (None, "", [])}
        if sets:
            conn.execute(f"UPDATE asset_version SET {', '.join(f'{k}=%s' for k in sets)} WHERE version_id=%s",
                         (*sets.values(), version_id))
            conn.execute("UPDATE chunk c SET classification=v.classification, region=v.region FROM asset_version v"
                         " WHERE c.version_id=v.version_id AND v.version_id=%s", (version_id,))
    asset_id = version_id.split("@")[0]
    validity(conn, asset_id)
    run(conn, today, component="release")


def withdraw_release(conn, version_id: str, today: date) -> None:
    """Rolling back a release that has not taken effect: the version goes back to staging and leaves retrieval."""
    conn.execute("UPDATE asset_version SET lifecycle_status='APPROVED', index_status='REMOVED', superseded_by=NULL"
                 " WHERE version_id=%s", (version_id,))
    conn.execute("UPDATE chunk SET lifecycle_status='APPROVED' WHERE version_id=%s", (version_id,))
    conn.execute("UPDATE asset_version SET superseded_by=NULL WHERE superseded_by=%s", (version_id,))
    validity(conn, version_id.split("@")[0])
    run(conn, today, component="release")
