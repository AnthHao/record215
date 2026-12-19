"""Check that a fresh browser can read ArkRec's public metadata before deploying."""
from urllib.parse import quote

import requests
from playwright.sync_api import sync_playwright

from arkrec.crawl import CATEGORY, fetch
from arkrec.videos import match_cards


with requests.Session() as session:
    latest = fetch(session, "record/query-records", {"query": {"category": CATEGORY}, "skip": 0})
    print("Current:", latest["countValid"], "total:", latest["count"])
    print("Public API links:", sum(bool(r.get("url")) for r in latest["records"]))

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=False)
    page = browser.new_page(locale="zh-CN", timezone_id="Asia/Shanghai")
    page.goto("https://wiki.arkrec.com/category/" + quote(CATEGORY), wait_until="domcontentloaded")
    articles = page.get_by_role("article")
    articles.first.wait_for(timeout=60000)
    try:
        articles.first.get_by_role("link", name="跳转原址").wait_for(timeout=30000)
    finally:
        cards = articles.evaluate_all("""els => els.map(e=>[
          e.querySelector("button").textContent, e.querySelector("p").textContent,
          Array.from(e.querySelectorAll("a")).find(a=>a.textContent.includes("跳转原址"))?.getAttribute("href"),
          e.querySelectorAll("p")[1]?.textContent || "", !!e.querySelector('img[alt="沙盘推演"]')
        ])""")
        links = {}
        match_cards(latest["records"][:len(cards)], cards, links)
        print("Cards:", len(cards), "verified links:", len(links), "with times:",
              sum(bool(v["published"]) for v in links.values()))
        browser.close()
    if not links or not all(v["published"] for v in links.values()) or len(links) != len(cards):
        raise RuntimeError("ArkRec did not return complete publication data")
