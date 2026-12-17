"""Download a validated public ArkRec snapshot for 精二1级五星队."""
import json
import time
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import quote

import requests

ROOT = Path(__file__).resolve().parent
BASE = "https://wiki.arkrec.com/v1/"
CATEGORY = "精二1级五星队"
CN = timezone(timedelta(hours=8))
SNAPSHOT = ROOT / "snapshot.json"


def fetch(session, path, payload=None):
    for delay in (0, 10, 35):
        time.sleep(delay)
        try:
            res = session.request("POST" if payload else "GET", BASE + path,
                                  json=payload, timeout=45)
            if res.status_code == 429 or res.status_code >= 500:
                continue
            if not res.ok:
                print(res.status_code, res.text[:250], flush=True)
            res.raise_for_status()
            return res.json()
        except (requests.Timeout, requests.ConnectionError):
            if delay == 35:
                raise
    raise RuntimeError(f"ArkRec unavailable: {path}")


def records(session, old):
    # Same group predicate as ArkRec's record search. Query each part separately
    # because the public search caps skip at 2000 and omits group on result rows.
    query = {"category": CATEGORY, "group": "旧纪录" if old else {"$ne": "旧纪录"}}
    rows = []
    partial = ROOT / ("old.partial.json" if old else "current.partial.json")
    total = None
    while total is None or len(rows) < total:
        time.sleep(8)
        page = fetch(session, "record/query-records", {"query": query, "skip": len(rows)})
        if total is None:
            total = page["count"]
            if partial.exists() and time.time() - partial.stat().st_mtime < 3600:
                previous = json.loads(partial.read_text("utf8"))
                if previous["total"] == total and previous["rows"][:80] == page["records"]:
                    rows = previous["rows"]
                    continue
        if total != page["count"] or (total and not page["records"]):
            raise ValueError("Incomplete or changing ArkRec results")
        rows.extend(page["records"])
        tmp = partial.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(total=total, rows=rows), ensure_ascii=False), "utf8")
        tmp.replace(partial)
        print("old" if old else "current", len(rows), "/", total, flush=True)
    if len(rows) != total:
        raise ValueError("Unexpected page length")
    return rows


def refresh():
    with requests.Session() as session:
        session.headers.update({"User-Agent": "Mozilla/5.0 (compatible; record215/1.0)"})
        summary = fetch(session, "record/query-records", {"query": {"category": CATEGORY}, "skip": 0})
        old = records(session, True)
        current = records(session, False)
        rows = current + old
        if (not rows or len(current) != summary["countValid"] or
                len(rows) != summary["count"] or len({r["_id"] for r in rows}) != len(rows)
                or not all(CATEGORY in r["category"] for r in rows)):
            raise ValueError("ArkRec totals or IDs do not match")
        exclusive = fetch(session, "api/exclusive-operators/" + quote(CATEGORY))
        if exclusive["category"] != CATEGORY or not exclusive["operators"]:
            raise ValueError("Invalid exclusive response")
        bundle = fetch(session, "api/bundle")
        menu = fetch(session, "api/menu")
        snapshot = dict(category=CATEGORY, updated=datetime.now(CN).isoformat(timespec="seconds"),
                        current=current, old=old, exclusive=exclusive["operators"],
                        operators=bundle["operators"], menu=menu["childNodes"])
    tmp = SNAPSHOT.with_suffix(".tmp")
    tmp.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    tmp.replace(SNAPSHOT)
    for kind in ("old", "current"):
        (ROOT / f"{kind}.partial.json").unlink(missing_ok=True)
    return snapshot


if __name__ == "__main__":
    refresh()
