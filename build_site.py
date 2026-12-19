"""Rebuild the static site from ArkRec. Use --offline to reuse the last snapshot."""
import argparse
import hashlib
import json
import re
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

from arkrec.crawl import CATEGORY, CN, SNAPSHOT, refresh
from arkrec.videos import load_links, sync_videos, valid_link

SITE = Path(__file__).resolve().parent
LOCAL_AVATARS = SITE / "avatars"
TYPES = ["主线", "SS", "故事集", "其他"]
MODES = {"normal": "普通", "challenge": "突袭", "sandbox": "沙盘"}
EARLY_MINI = {"战地秘闻", "洪炉示岁", "午间逸话", "乌萨斯的孩子们", "踏寻往昔之风", "此地之外"}
OTHER = {"荷谟伊智境", "纷争演绎", "逐影集趣"}
EXCLUDED = "悖论模拟"


def media(filename):
    filename = filename.replace("（", "(").replace("）", ")")
    if filename.startswith("头像_") and LOCAL_AVATARS and (LOCAL_AVATARS / filename).is_file():
        return "avatars/" + quote(filename)
    h = hashlib.md5(filename.encode()).hexdigest()
    return f"https://media.prts.wiki/{h[0]}/{h[:2]}/" + quote(filename)


def avatar(name):
    return media(f"头像_{name}.png")


def stage_key(r):
    return r["story"], r["episode"], r["operation"], r["cn_name"]


def operator(o):
    name = o["name"]
    skill = o.get("skillStr") or ""
    entry = dict(name=name, skill=skill, text=name + str(skill), known=True, avatar=avatar(name))
    if o.get("skillName"):
        entry["skillIcon"] = media(f"技能_{o['skillName']}.png")
    return entry


def record(r, old, video):
    url = r.get("url") or video.get("url")
    team = r.get("saved_ops")
    if team is None:
        team = [operator(o) for o in r["team"] if o["name"] != "无需干员"]
    stamp = r.get("date_published") or video.get("published")
    published = None
    if stamp:
        dt = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        if dt.tzinfo is not None:
            published = dt.astimezone(CN).strftime("%Y-%m-%d %H:%M:%S")
    mode = r["operationType"]
    result = dict(id=r["_id"], old=old, mode=MODES.get(mode, mode), ops=team, ppl=len(team),
                  author=r["raider"], published=published, source=url if valid_link(url) else None)
    if video.get("sandbox") or r.get("sixStarRune"):
        result["sandbox"] = True
    if video.get("server"):
        result["server"] = video["server"]
    return result


def chapter(i):
    digits = "零一二三四五六七八九"
    if i == 0:
        return "序章"
    return "第" + ("十" if i >= 10 else "") + (digits[i % 10] if i % 10 else "") + "章"


def classify(story, ep):
    name = ep["episode"]
    if story == "主线关卡":
        return "主线", chapter(ep["index"]), None
    if story != "活动关卡":
        return "其他", name, story
    if name in OTHER:
        return "其他", name, None
    mini = name in EARLY_MINI or ep.get("id", "").endswith("mini")
    return "故事集" if mini else "SS", name, None


def build(snapshot, links=None):
    if snapshot["category"] != CATEGORY:
        raise ValueError("Wrong ArkRec category")
    groups = defaultdict(list)
    if links is None:
        links = load_links()
    appearances = defaultdict(list)
    # ArkRec sometimes moves an episode to another menu or corrects a title.
    # Only resolve an old label when the episode/code pair is unambiguous.
    by_code = defaultdict(list)
    for branch in snapshot["menu"]:
        for ep in branch["childNodes"]:
            for stage in ep["childNodes"]:
                by_code[ep["episode"], stage["operation"]].append((branch["story"], stage))
    def canonical(r):
        matches = by_code[r["episode"], r["operation"]]
        if len(matches) == 1:
            story, stage = matches[0]
            return dict(r, story=story, cn_name=stage["cn_name"])
        return r

    for kind in ("current", "old"):
        for r in snapshot[kind]:
            if r["story"] == EXCLUDED:
                continue
            r = canonical(r)
            video = links.get(r["_id"], {})
            obj = record(r, kind == "old", video)
            groups[stage_key(r)].append(obj)
            if not obj["old"]:
                mode = "sandbox" if video.get("sandbox") or r.get("sixStarRune") else r["operationType"]
                for name in {o["name"] for o in obj["ops"]}:
                    appearances[stage_key(r), name, mode].append(obj["id"])

    events = {}
    def add(key, typ, name, parent=None, sub=None):
        story, episode, op, cn = key
        eid = f"{parent}·{name}" if parent else name
        event = events.setdefault(eid, dict(id=eid, type=typ, name=name, parent=parent,
                                             stages=[], count=0, prefix=op.split("-")[0]))
        rows = groups.pop(key, [])
        rows.sort(key=lambda r: r["published"] or "", reverse=True)
        rows.sort(key=lambda r: (r["mode"] != "普通", r["mode"], r["old"]))
        event["count"] += sum(not r["old"] for r in rows)
        stage = dict(name=op, title=cn, sub=sub, records=rows)
        if rows:
            stage.update(story=story, episode=episode)
        event["stages"].append(stage)

    for branch in snapshot["menu"]:
        story = branch["story"]
        if story == EXCLUDED:
            continue
        for ep in reversed(branch["childNodes"]):
            typ, name, parent = classify(story, ep)
            for stage in ep["childNodes"]:
                key = story, ep["episode"], stage["operation"], stage["cn_name"]
                if typ == "主线" and re.match(r"H\d+-", key[2]):
                    add(key, typ, "绝境作战", sub=name)
                elif typ != "其他" or key in groups:
                    add(key, typ, name, parent)
    # Preserve entries for stages no longer present in the public navigation menu.
    for key in list(groups):
        add(key, "其他", key[1], key[0])
    ordered = sorted(events.values(), key=lambda e: (TYPES.index(e["type"]), e["id"] != "绝境作战"))

    # A challenge clear can also qualify as normal. Only count both when
    # this operator has an independent current normal clear on that stage.
    exclusive = defaultdict(dict)
    for op in snapshot["exclusive"]:
        for st in op["stages"]:
            if st["story"] == EXCLUDED:
                continue
            st = canonical(st)
            stage, name = stage_key(st), op["name"]
            for mode in st["modes"]:
                ids = appearances[stage, name, mode]
                if mode == "normal" and "challenge" in st["modes"] and not ids:
                    continue
                # A sandbox clear can also be the only challenge clear.
                if not ids and mode in ("challenge", "sandbox"):
                    alternate = "sandbox" if mode == "challenge" else "challenge"
                    ids = appearances[stage, name, alternate]
                exclusive[name][stage, mode] = dict(stage=st["operation"], title=st["cn_name"],
                    episode=st["episode"], mode=MODES.get(mode, mode), recordIds=ids)
    roster = []
    for op in snapshot["operators"]:
        if not 1 <= op["star"] <= 5:
            continue
        name = op["name1"]
        release = datetime.fromisoformat(op["implDate"].replace("Z", "+00:00")).astimezone(CN)
        hits = list(exclusive[name].values())
        roster.append(dict(name=name, star=op["star"], avatar=avatar(name), released=release.date().isoformat(),
                           index=op["index"], count=len(hits), hits=hits))
    roster.sort(key=lambda o: (o["released"], o["index"], o["name"]))
    players = {}
    for r in sorted(snapshot["current"] + snapshot["old"], key=lambda r: r["_id"], reverse=True):
        if r["story"] == EXCLUDED:
            continue
        video = links.get(r["_id"], {})
        player = players.setdefault(r["raider"], {})
        if video.get("uid") and "uid" not in player:
            player.clear()
            player["uid"] = video["uid"]
        if player.get("uid") == video.get("uid"):
            for key in ("display", "aliases", "face", "channel"):
                if video.get(key):
                    player.setdefault(key, video[key])
    return dict(generatedAt=snapshot["updated"], category=CATEGORY, types=TYPES, events=ordered,
                roster=roster, players=players)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--offline", action="store_true")
    source.add_argument("--videos", action="store_true", help="Update video links for the last snapshot")
    parser.add_argument("--pages", action="store_true", help="Export public JSON with remote PRTS images")
    args = parser.parse_args()
    if args.pages:
        LOCAL_AVATARS = None
    raw = json.loads(SNAPSHOT.read_text(encoding="utf8")) if args.offline or args.videos else refresh()
    if not args.offline:
        sync_videos(raw)
    result = build(raw)
    target = SNAPSHOT.with_name("site.json") if args.pages else SITE / "data.js"
    tmp = target.with_suffix(".tmp")
    payload = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    tmp.write_text(payload if args.pages else "window.DATA = " + payload + ";\n", encoding="utf8")
    tmp.replace(target)
    print("current:", sum(e["count"] for e in result["events"]), "operators:", len(result["roster"]))
