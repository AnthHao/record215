"""Rebuild the static site from ArkRec. Use --offline to reuse the last snapshot."""
import argparse
import hashlib
import json
import re
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

from arkrec.crawl import CATEGORY, CN, SNAPSHOT, refresh

SITE = Path(__file__).resolve().parent
TYPES = ["主线", "SS", "故事集", "其他"]
MODES = {"normal": "普通", "challenge": "突袭", "sandbox": "沙盘"}
EARLY_MINI = {"战地秘闻", "洪炉示岁", "午间逸话", "乌萨斯的孩子们", "踏寻往昔之风", "此地之外"}
OTHER = {"荷谟伊智境", "纷争演绎", "逐影集趣"}
EXCLUDED = "悖论模拟"


def media(filename):
    filename = filename.replace("（", "(").replace("）", ")")
    if filename.startswith("头像_") and (SITE / "avatars" / filename).is_file():
        return "avatars/" + quote(filename)
    h = hashlib.md5(filename.encode()).hexdigest()
    return f"https://media.prts.wiki/{h[0]}/{h[:2]}/" + quote(filename)


def avatar(name):
    return media(f"头像_{name}.png")


def stage_key(r):
    return r["story"], r["episode"], r["operation"], r["cn_name"]


def stage_url(r):
    return "https://wiki.arkrec.com/operation/" + quote(r["operation"] + "+" + r["cn_name"], safe="")


def operator(o):
    name = o["name"]
    skill = o.get("skillStr") or ""
    entry = dict(name=name, skill=skill, text=name + str(skill), known=True, avatar=avatar(name))
    if o.get("skillName"):
        entry["skillIcon"] = media(f"技能_{o['skillName']}.png")
    return entry


def record(r, old):
    team = [operator(o) for o in r["team"] if o["name"] != "无需干员"]
    # The public API omits publication dates. ObjectId embeds creation time in UTC.
    added = datetime.fromtimestamp(int(r["_id"][:8], 16), CN)
    mode = r["operationType"]
    return dict(id=r["_id"], old=old, mode=MODES.get(mode, mode), ops=team, ppl=len(team),
                author=r["raider"], date=added.strftime("%Y/%m/%d"), source=stage_url(r))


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


def build(snapshot):
    if snapshot["category"] != CATEGORY:
        raise ValueError("Wrong ArkRec category")
    groups = defaultdict(list)
    counts = Counter()
    normal_teams = defaultdict(set)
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
            obj = record(r, kind == "old")
            groups[stage_key(r)].append(obj)
            if not obj["old"]:
                names = {o["name"] for o in obj["ops"]}
                counts.update(names)
                if r["operationType"] == "normal":
                    normal_teams[stage_key(r)].update(names)

    events = {}
    def add(key, typ, name, parent=None, sub=None):
        story, episode, op, cn = key
        eid = f"{parent}·{name}" if parent else name
        event = events.setdefault(eid, dict(id=eid, type=typ, name=name, parent=parent,
                                             stages=[], count=0, prefix=op.split("-")[0]))
        rows = groups.pop(key, [])
        rows.sort(key=lambda r: (r["mode"] != "普通", r["mode"], r["old"], r["id"]))
        event["count"] += sum(not r["old"] for r in rows)
        event["stages"].append(dict(name=op, title=cn, sub=sub, records=rows))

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
    stats = [dict(name=n, count=c, avatar=avatar(n)) for n,c in sorted(counts.items(),key=lambda x:(-x[1],x[0]))]

    # A challenge clear can also qualify as normal. Only count both when
    # this operator has an independent current normal clear on that stage.
    exclusive = defaultdict(dict)
    for op in snapshot["exclusive"]:
        for st in op["stages"]:
            if st["story"] == EXCLUDED:
                continue
            st = canonical(st)
            for mode in st["modes"]:
                if (mode == "normal" and "challenge" in st["modes"]
                        and op["name"] not in normal_teams[stage_key(st)]):
                    continue
                key = (*stage_key(st), mode)
                exclusive[op["name"]][key] = dict(stage=st["operation"], title=st["cn_name"],
                    episode=st["episode"], mode=MODES.get(mode, mode), source=stage_url(st))
    roster = []
    for op in snapshot["operators"]:
        if op["star"] != 5:
            continue
        name = op["name1"]
        release = datetime.fromisoformat(op["implDate"].replace("Z", "+00:00")).astimezone(CN)
        hits = list(exclusive[name].values())
        roster.append(dict(name=name, avatar=avatar(name), released=release.date().isoformat(),
                           index=op["index"], count=len(hits), hits=hits))
    roster.sort(key=lambda o: (o["released"], o["index"], o["name"]))
    return dict(generatedAt=snapshot["updated"], category=CATEGORY, types=TYPES, events=ordered,
                operatorStats=stats, fiveStars=roster)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    raw = json.loads(SNAPSHOT.read_text(encoding="utf8")) if args.offline else refresh()
    result = build(raw)
    target = SITE / "data.js"
    tmp = target.with_suffix(".tmp")
    tmp.write_text("window.DATA = " + json.dumps(result, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf8")
    tmp.replace(target)
    print("current:", sum(e["count"] for e in result["events"]), "five stars:", len(result["fiveStars"]))
