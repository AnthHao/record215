"""Public profiles for authors already present in the 215 feed."""
from collections import defaultdict
from html import unescape
import re
import time
from urllib.parse import parse_qs, urlsplit

import requests

from arkrec.videos import match_cards, player_fields, read_cards


def public_card(client, uid):
    try:
        res = client.get("https://api.bilibili.com/x/web-interface/card",
                         params={"mid": uid}, timeout=12,
                         headers={"User-Agent": "Mozilla/5.0", "Referer": "https://www.bilibili.com/"})
        res.raise_for_status()
        payload = res.json()
        if payload.get("code") == 0:
            card = payload["data"]["card"]
            if str(card["mid"]) == uid:
                return card
    except (requests.RequestException, ValueError, TypeError, KeyError):
        pass
    return {}


def space_name(page, uid):
    from playwright.sync_api import Error
    url = "https://space.bilibili.com/" + uid
    try:
        response = page.goto(url, wait_until="domcontentloaded", timeout=15000)
        name, sep, _ = page.title().partition("的个人空间-")
        if response and response.ok and page.url.split("?")[0].rstrip("/") == url and sep:
            return name.strip()
    except Error:
        pass
    return ""


def refresh_names(page, rows, links):
    """Keep credits intact and refresh the public nickname of multi-credit UIDs."""
    groups = defaultdict(list)
    for row in rows:
        info = links.get(row["_id"], {})
        if row["story"] != "悖论模拟" and re.fullmatch(r"[1-9]\d*", info.get("uid", "")):
            groups[info["uid"]].append((row["raider"], info))

    updated = 0
    use_space = True
    for uid, entries in groups.items():
        credits = {name for name, _ in entries}
        if len(credits) < 2:
            continue
        name = space_name(page, uid) if use_space else ""
        if not name:
            use_space = False
            name = public_card(requests, uid).get("name")
        if not name:
            break
        former = {a for _, info in entries for a in info.get("aliases", [])}
        former.update(info["display"] for _, info in entries if info.get("display"))
        aliases = sorted(former - credits - {name})
        for _, info in entries:
            info["display"] = name
            if aliases:
                info["aliases"] = aliases
            else:
                info.pop("aliases", None)
        updated += 1
        time.sleep(2)
    print("Updated Bilibili nicknames:", updated, "(other accounts keep their cached names)")


def youtube_id(url):
    parsed = urlsplit(url)
    host = parsed.hostname
    parts = parsed.path.strip("/").split("/")
    if host in {"youtube.com", "www.youtube.com", "m.youtube.com"}:
        if parts == ["watch"]:
            video = parse_qs(parsed.query).get("v", [""])[0]
        elif len(parts) == 2 and parts[0] in {"live", "shorts", "embed"}:
            video = parts[1]
        else:
            return None
    elif host == "youtu.be":
        video = parts[0]
    else:
        return None
    return video if re.fullmatch(r"[\w-]{11}", video, re.ASCII) else None


def fill_channels(data):
    """Only follow a credited video or an already verified channel, never a name search."""
    players = data["players"]
    videos = defaultdict(dict)
    for event in data["events"]:
        for stage in event["stages"]:
            for r in stage["records"]:
                player = players[r["author"]]
                if player_fields(None, player.get("face"), None).get("face"):
                    continue
                video = youtube_id(r["source"])
                if video:
                    videos[r["author"]][video] = r["published"]
    with requests.Session() as client:
        client.headers.update({"User-Agent": "Mozilla/5.0", "Accept-Language": "en-US"})
        for name, ids in videos.items():
            player = players[name]
            channel = player.get("channel", "")
            try:
                if not re.fullmatch(r"UC[\w-]{22}", channel, re.ASCII):
                    for video in sorted(ids, key=ids.get, reverse=True)[:3]:
                        watch = client.get("https://www.youtube.com/watch?v=" + video, timeout=15)
                        if watch.status_code in (403, 404):
                            continue
                        watch.raise_for_status()
                        match = re.search(r'"externalChannelId":"(UC[\w-]{22})"', watch.text, re.ASCII)
                        if match:
                            channel = match[1]
                            break
                    else:
                        continue
                res = client.get("https://www.youtube.com/channel/" + channel, timeout=15)
                res.raise_for_status()
                image = re.search(r'<meta property="og:image" content="([^"]+)"', res.text)
                face = unescape(image[1]) if image else ""
                if re.fullmatch(r"https://yt3\.(?:googleusercontent|ggpht)\.com/[\w./=-]+", face):
                    player.update(channel=channel, face=face)
            except requests.RequestException as error:
                print("YouTube profile unavailable, retaining cached metadata:", type(error).__name__)
                if error.response is not None and error.response.status_code == 429:
                    break


def fill_faces(players):
    """Resolve missing images only by a public Bilibili UID already supplied by ArkRec."""
    pending = [p for p in players.values() if p.get("uid")
               and not player_fields(None, p.get("face"), None).get("face")]
    with requests.Session() as client:
        for p in pending[:10]:
            time.sleep(1.5)
            card = public_card(client, p["uid"])
            if not card:
                print("Bilibili avatars unavailable. Keeping existing player profiles.")
                break
            p.update(player_fields(None, card.get("face"), None))


def backfill(page, rows, current, links):
    from playwright.sync_api import TimeoutError
    try:
        fill_missing(page, rows, current, links)
    except TimeoutError:
        print("::warning::Incomplete ArkRec player metadata. Keep matched profiles and resume later.")
    print("Verified Bilibili faces:", len({r["raider"] for r in rows if links.get(r["_id"], {}).get("face")}),
          "unmatched cards:", sum(r["story"] != "悖论模拟" and not links.get(r["_id"], {}).get("server")
                                  for r in rows), flush=True)


def fill_missing(page, rows, current, links):
    # Group by original video (including part) and author. Check stage and mode
    # as well: one video may contain several clears.
    lookup = defaultdict(list)
    for r in rows:
        item = links.get(r["_id"], {})
        if r["story"] != "悖论模拟" and item.get("url"):
            lookup[r["raider"].strip(), item["url"]].append(r)

    def needed(r):
        return r["story"] != "悖论模拟" and "server" not in links.get(r["_id"], {})

    articles = page.get_by_role("article")
    def button(label):
        return page.get_by_role("button", name=label, exact=True)

    def read():
        articles.first.get_by_role("link", name="跳转原址").wait_for(timeout=18000)
        cards = read_cards(articles)
        for card in cards:
            for r in lookup[card[1].strip(), card[2]]:
                checked = {}
                try:
                    match_cards([r], [card], checked)
                except ValueError:
                    continue
                item = checked.get(r["_id"], {})
                if item.get("server"):
                    links[r["_id"]].update({k: item[k] for k in ("uid", "face", "server") if k in item})
        return len(cards)

    def click(locator):
        page.wait_for_timeout(1900)
        locator.click(timeout=12000)
        page.wait_for_timeout(800)

    nav = page.get_by_role("navigation", name="分页")
    def number(i):
        return nav.get_by_role("button", name=str(i), exact=True)

    if number(1).count() and number(1).is_enabled():
        click(number(1))
    size = read()
    if not any("server" in v for v in links.values()):
        print("::warning::No ArkRec server labels found")
        return
    # Use stage searches directly for small gaps instead of revisiting the whole directory.
    def search_missing():
        remaining = [r for r in rows if needed(r)]
        print("Unmatched cards before stage search:", len(remaining), flush=True)
        codes = list(dict.fromkeys(r["operation"] for r in remaining))
        for code in codes[:18]:
            if not any(needed(r) and r["operation"] == code for r in remaining):
                continue
            page.get_by_role("combobox", name="关卡名称").fill(code, timeout=12000)
            page.wait_for_timeout(2400)
            click(button("提交搜索"))
            read()
    if sum(map(needed, rows)) <= 35:
        search_missing()
        return
    # ArkRec caps category results at 2080. The active list has a different tail.
    pages = (min(2080, len(rows)) + size - 1) // size
    first_gap = next((i for i, r in enumerate(rows) if needed(r)), len(rows))
    if first_gap > size * (pages // 3) and first_gap < 2080:
        click(number(pages))
        read()
        for i in range(pages-1, first_gap // size, -1):
            if not any(map(needed, rows[:i*size])) or not button("上一页").is_enabled():
                break
            click(button("上一页"))
            read()
            if i % 10 == 0:
                print("Player metadata remaining:", sum(map(needed, rows)), flush=True)
    elif first_gap < 2080:
        for i in range(1, pages):
            if not any(map(needed, rows[i*size:2080])) or not button("下一页").is_enabled():
                break
            click(button("下一页"))
            read()
            if i % 10 == 0:
                print("Player metadata remaining:", sum(map(needed, rows)), flush=True)
    active = sorted(current, key=lambda r: r["_id"], reverse=True)
    if any(map(needed, active)):
        click(page.get_by_role("switch", name="隐藏旧纪录"))
        total_pages = (min(len(active), 2080) + size - 1) // size
        last = number(total_pages)
        if last.count():
            click(last)
            read()
            for _ in range(10):
                if not any(map(needed, active[-size*10:])) or not button("上一页").is_enabled():
                    break
                click(button("上一页"))
                read()
        click(page.get_by_role("switch", name="隐藏旧纪录"))
    search_missing()
