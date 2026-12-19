"""Collect public ArkRec '跳转原址' links. Match publication times and URLs to record IDs."""
import json
from datetime import datetime, timedelta, timezone
import re
from pathlib import Path
from urllib.parse import quote, urlsplit

CACHE = Path(__file__).with_name("videos.json")
ALLOWED = {"bilibili.com", "b23.tv", "youtube.com", "youtu.be", "skland.com"}
SERVERS = {"CN", "EN", "JP", "TW", "KR"}


def player_fields(space, face, server):
    """Only keep public Bilibili profile IDs and face CDN URLs shown by ArkRec."""
    result = {}
    uid = re.fullmatch(r"https?://space\.bilibili\.com/([1-9]\d*)/?(?:[?#].*)?", space or "")
    if uid:
        result["uid"] = uid[1]
    if re.fullmatch(r"https?://i\d+\.hdslb\.com/bfs/(?:face/(?:member/)?|baselabs/)[\w.@-]+", face or ""):
        result["face"] = face.replace("http://", "https://", 1)
    if server in SERVERS:
        result["server"] = server
    return result


def read_cards(articles):
    return articles.evaluate_all(r"""els => els.map(e => [
      e.querySelector("button").textContent, e.querySelector("p").textContent,
      Array.from(e.querySelectorAll("a")).find(a=>a.textContent.includes("跳转原址"))?.getAttribute("href"),
      e.querySelectorAll("p")[1]?.textContent || "",
      !!e.querySelector('img[alt="沙盘推演"]') || e.innerText.includes("沙盘推演"),
      e.querySelector('a[href*="space.bilibili.com/"]')?.href,
      e.querySelector('img[src*="hdslb.com/bfs/face/"],img[src*="hdslb.com/bfs/baselabs/"]')?.src,
      e.innerText.split(/\n/).map(s=>s.trim()).find(s=>/^(CN|EN|TW|JP|KR)$/.test(s))
    ])""")


def valid_link(url):
    if not url or not isinstance(url, str):
        return False
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        return (parsed.scheme in {"https", "http"} and not parsed.username
                and any(host == h or host.endswith("." + h) for h in ALLOWED))
    except ValueError:
        return False


def load_links():
    return json.loads(CACHE.read_text("utf8")) if CACHE.exists() else {}


def match_cards(rows, cards, links):
    """Only join an ordered slice after checking the author, stage and difficulty."""
    if len(rows) != len(cards):
        raise ValueError("ArkRec page length changed, refresh the snapshot")
    checked = {}
    for r, (title, author, url, stamp, sandbox, *profile) in zip(rows, cards):
        text = " ".join(title.split())
        name = " ".join((r["operation"] + " " + r["cn_name"]).split())
        suffix = text[len(name):].strip()
        if (not text.startswith(name) or author.strip() != r["raider"].strip()
                or (r["operationType"] == "normal" and suffix)
                or (r["operationType"] == "challenge" and suffix not in ("突袭", "磨难险地", "恢宏试炼"))):
            raise ValueError(f"Card mismatch at {r['_id']}: {title} / {author}")
        if valid_link(url):
            try:
                date = datetime.strptime(stamp.strip(), "%Y/%m/%d %H:%M:%S")
                published = date.replace(tzinfo=timezone(timedelta(hours=8))).isoformat()
            except ValueError:
                published = None
            checked[r["_id"]] = dict(url=url, sandbox=sandbox, published=published)
            if profile:
                checked[r["_id"]].update(player_fields(*profile))
    links.update(checked)


def save_links(links):
    tmp = CACHE.with_suffix(".tmp")
    tmp.write_text(json.dumps(links, ensure_ascii=False, indent=1), "utf8")
    tmp.replace(CACHE)


def sync_videos(snapshot, *, channel=None, refresh_first=False):
    """Read the same public cards as the visitor. Never use credentials or cookies from a user profile."""
    rows = sorted(snapshot["current"] + snapshot["old"], key=lambda r: r["_id"], reverse=True)
    links = load_links()
    def missing(r):
        if r["story"] == "悖论模拟":
            return False
        cached = links.get(r["_id"], {})
        return not valid_link(r.get("url") or cached.get("url")) or not (
            r.get("date_published") or cached.get("published"))

    if not refresh_first and not any(map(missing, rows)):
        return
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=False, channel=channel)
        try:
            page = browser.new_page(locale="zh-CN", timezone_id="Asia/Shanghai", viewport={"width": 1440, "height": 900})
            page.goto("https://wiki.arkrec.com/category/" + quote(snapshot["category"]),
                      wait_until="domcontentloaded")
            articles = page.get_by_role("article")
            def button(label):
                return page.get_by_role("button", name=label, exact=True)

            def collect(expected):
                offset = 0
                while True:
                    articles.first.wait_for(timeout=90000)
                    articles.first.get_by_role("link", name="跳转原址").wait_for(timeout=30000)
                    cards = read_cards(articles)
                    checked = {}
                    match_cards(expected[offset:offset + len(cards)], cards, checked)
                    if len(checked) != len(cards) or not all(v["published"] for v in checked.values()):
                        raise ValueError("ArkRec cards lack video URLs or publication times")
                    for rid, card in checked.items():
                        links[rid] = {**links.get(rid, {}), **card}
                    save_links(links)
                    offset += len(cards)
                    print("Verified cards:", len(checked), "cached:", len(links), flush=True)
                    if not any(map(missing, expected[offset:])) or not button("下一页").count() or not button("下一页").is_enabled():
                        return
                    page.wait_for_timeout(2300)
                    button("下一页").click()
                    page.wait_for_timeout(350)

            collect(rows)
            if refresh_first and any("server" not in links.get(r["_id"], {}) for r in rows
                                     if r["story"] != "悖论模拟"):
                from arkrec.players import backfill
                backfill(page, rows, snapshot["current"], links)
                save_links(links)
            # The category view stops at 2080. Use the site's stage filter for older entries.
            for code in dict.fromkeys(r["operation"] for r in rows if missing(r)):
                expected = [r for r in rows if any(code.casefold() in r[k].casefold()
                            for k in ("operation", "cn_name"))]
                page.get_by_role("combobox", name="关卡名称").fill(re.escape(code).replace(r"\-", "-"))
                button("提交搜索").click()
                page.wait_for_timeout(2300)
                collect(expected)
            if refresh_first:
                from arkrec.players import refresh_names
                refresh_names(page, rows, links)
                save_links(links)
        finally:
            browser.close()
