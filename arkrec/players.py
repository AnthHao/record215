"""Fill historical player fields from the public 215 cards on first migration."""
from collections import defaultdict
import time
import requests

from arkrec.videos import match_cards, player_fields, read_cards


def fill_faces(players):
    """Resolve missing images only by a public Bilibili UID already supplied by ArkRec."""
    pending = [p for p in players.values() if p.get("uid") and not p.get("face")]
    with requests.Session() as client:
        client.headers.update({"User-Agent": "Mozilla/5.0", "Referer": "https://www.bilibili.com/"})
        for p in pending[:10]:
            time.sleep(1.5)
            try:
                res = client.get("https://api.bilibili.com/x/web-interface/card",
                                 params={"mid": p["uid"]}, timeout=12)
                res.raise_for_status()
                payload = res.json()
                if payload.get("code") != 0:
                    break
                card = payload["data"]["card"]
                if str(card["mid"]) == p["uid"]:
                    p.update(player_fields(None, card["face"], None))
            except (requests.RequestException, ValueError, TypeError, KeyError):
                print("Bilibili avatars unavailable. Keeping existing player profiles.")
                break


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
