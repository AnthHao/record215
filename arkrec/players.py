"""Fill historical player fields from the public 215 cards on first migration."""
from collections import defaultdict
from urllib.parse import quote

from arkrec.crawl import CATEGORY
from arkrec.videos import match_cards, read_cards


def backfill(page, rows, current, links):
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
        articles.first.get_by_role("link", name="跳转原址").wait_for(timeout=35000)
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
        page.wait_for_timeout(1800)
        locator.click(timeout=12000)
        page.wait_for_timeout(800)

    page.goto("https://wiki.arkrec.com/category/" + quote(CATEGORY), wait_until="domcontentloaded")
    size = read()
    if not any("server" in v for v in links.values()):
        raise ValueError("No ArkRec server labels found")
    # ArkRec caps category results at 2080. The active list has a different tail.
    for i in range(1, (2080 + size - 1) // size):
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
        last = page.get_by_role("navigation", name="分页").get_by_role("button", name=str(total_pages), exact=True)
        if last.count():
            click(last)
            read()
            for _ in range(10):
                if not any(map(needed, active[-size*10:])) or not button("上一页").is_enabled():
                    break
                click(button("上一页"))
                read()
        click(page.get_by_role("switch", name="隐藏旧纪录"))
    # Stage search covers old clears beyond the pagination cap.
    remaining = [r for r in rows if needed(r)]
    print("Unmatched cards before stage search:", len(remaining), flush=True)
    codes = list(dict.fromkeys(r["operation"] for r in remaining))
    for code in codes[:30]:
        if not any(needed(r) and r["operation"] == code for r in remaining):
            continue
        page.get_by_role("combobox", name="关卡名称").fill(code, timeout=12000)
        click(button("提交搜索"))
        read()
    print("Verified Bilibili faces:", len({r["raider"] for r in rows if links.get(r["_id"], {}).get("face")}),
          "unmatched cards:", sum(map(needed, rows)), flush=True)
