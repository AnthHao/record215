"""Refresh the public Pages export on a disposable GitHub-hosted runner."""
import json
import os
import time
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

import requests

import build_site
from arkrec.crawl import CATEGORY, CN, fetch, records
from arkrec.players import fill_channels, fill_faces
from arkrec.videos import load_links, save_links, sync_videos

EXPORT = Path("arkrec/site.json")


def restore(previous, menu):
    """Reuse only the public rows and video metadata from the previous site."""
    if previous["category"] != CATEGORY:
        raise ValueError("Wrong export category")
    # Exports before the first cloud sync lacked stage keys and sandbox flags.
    stages = defaultdict(list)
    for branch in menu:
        for episode in branch["childNodes"]:
            for st in episode["childNodes"]:
                stages[st["operation"], st["cn_name"]].append((branch["story"], episode["episode"]))
    sandbox = {rid for op in previous["roster"] for hit in op["hits"]
               if hit["mode"] == "沙盘" for rid in hit["recordIds"]}
    modes = {label: mode for mode, label in build_site.MODES.items()}
    rows, links = {}, {}
    for event in previous["events"]:
        for st in event["stages"]:
            if not st["records"]:
                continue
            if "episode" in st:
                story, episode = st["story"], st["episode"]
            else:
                (story, episode), = stages[st["name"], st["title"]]
            for r in st["records"]:
                rid = r["id"]
                rows[rid] = dict(_id=rid, story=story, episode=episode, operation=st["name"],
                                 cn_name=st["title"], operationType=modes[r["mode"]],
                                 raider=r["author"], saved_ops=r["ops"])
                stamp = datetime.fromisoformat(r["published"]).replace(tzinfo=CN)
                links[rid] = dict(url=r["source"], published=stamp.isoformat(),
                                  sandbox=r.get("sandbox", rid in sandbox if "episode" not in st else False))
                if r.get("server"):
                    links[rid]["server"] = r["server"]
                links[rid].update(previous.get("players", {}).get(r["author"], {}))
    return rows, links


def reconcile(session, cached):
    def query(filters, skip=0):
        return fetch(session, "record/query-records",
                     {"query": {"category": CATEGORY, **filters}, "skip": skip})

    latest = query({})
    old = records(session, True)
    old_ids = {r["_id"] for r in old}
    if len(old_ids) != len(old) or len(old) + latest["countValid"] != latest["count"]:
        raise ValueError("Old records changed while reading ArkRec")
    # Keep excluded records in card order until the site builder removes them.
    excluded = query({"story": build_site.EXCLUDED})
    if len(excluded["records"]) != excluded["count"]:
        raise ValueError("Incomplete excluded group")
    rows = cached.copy()
    for batch in (excluded["records"], old, latest["records"]):
        rows.update({r["_id"]: r for r in batch})

    def current_rows():
        return sorted((r for k, r in rows.items() if k not in old_ids), key=lambda r: r["_id"], reverse=True)

    count = latest["countValid"]
    # Recheck recent entries and a rotating slice of older corrections each day.
    pages = [0]
    last = min((count - 1) // 80, 25)
    if last > 0:
        pages.append(80 * (1 + datetime.now(CN).toordinal() % last))
    for offset in pages:
        time.sleep(8)
        page = query({"group": {"$ne": "旧纪录"}}, offset)
        if page["count"] != count or not page["records"]:
            raise ValueError("ArkRec current count changed")
        rows.update({r["_id"]: r for r in page["records"]})
        ids = [r["_id"] for r in current_rows()]
        if ids[offset:offset + len(page["records"])] != [r["_id"] for r in page["records"]]:
            break
    else:
        if len(rows) == latest["count"]:
            return current_rows(), old, latest
    # Backfills, deletions or category changes can invalidate the incremental merge.
    print("History changed, reconciling all current IDs")
    return records(session, False), old, latest


def refresh(previous):
    with requests.Session() as session:
        menu = fetch(session, "api/menu")["childNodes"]
        cached, links = restore(previous, menu)
        current, old, latest = reconcile(session, cached)
        rows = sorted(current + old, key=lambda r: r["_id"], reverse=True)
        if (len(current) != latest["countValid"] or len(rows) != latest["count"]
                or len({r["_id"] for r in rows}) != len(rows)
                or [r["_id"] for r in rows[:len(latest["records"])]] != [r["_id"] for r in latest["records"]]):
            raise ValueError("Inconsistent ArkRec IDs or totals")
        exclusive = fetch(session, "api/exclusive-operators/" + quote(CATEGORY))
        operators = fetch(session, "api/bundle")["operators"]
        if exclusive["category"] != CATEGORY or not exclusive["operators"] or not operators or not menu:
            raise ValueError("Incomplete ArkRec metadata")
    snapshot = dict(category=CATEGORY, updated=datetime.now(CN).isoformat(timespec="seconds"),
                    current=current, old=old, exclusive=exclusive["operators"], operators=operators, menu=menu)
    print("ArkRec current:", len(current), "old:", len(old))
    save_links(links)
    sync_videos(snapshot, channel="chrome", refresh_first=True)
    build_site.LOCAL_AVATARS = None
    data = build_site.build(snapshot, links=load_links())
    fill_faces(data["players"])
    fill_channels(data)
    expected = {r["_id"] for r in rows if r["story"] != build_site.EXCLUDED}
    actual = {r["id"] for e in data["events"] for st in e["stages"] for r in st["records"]}
    if actual != expected:
        raise ValueError("Missing records after filtering")
    return data


if __name__ == "__main__":
    previous = json.loads(EXPORT.read_text("utf8"))
    result = refresh(previous)
    changed = dict(result, generatedAt=None) != dict(previous, generatedAt=None)
    if changed:
        EXPORT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    print("Content changed:", changed)
    if "GITHUB_OUTPUT" in os.environ:
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf8") as out:
            print("changed=" + str(changed).lower(), file=out)
