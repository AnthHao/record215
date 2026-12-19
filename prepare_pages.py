"""Validate the public export and stage only the files served by Pages."""
import json
from datetime import datetime
from pathlib import Path
from shutil import copyfile

from arkrec.videos import valid_link


def prepare():
    data = json.loads(Path("arkrec/site.json").read_text(encoding="utf8"))
    roster = data["roster"]
    records = [r for e in data["events"] for s in e["stages"] for r in s["records"]]
    current = {r["id"] for r in records if not r["old"]}
    if not roster or not current or not any(o["count"] for o in roster):
        raise ValueError("Empty roster or current records")
    if len({r["id"] for r in records}) != len(records) or sum(e["count"] for e in data["events"]) != len(current):
        raise ValueError("Duplicate records or inconsistent counts")
    for op in roster:
        if op["count"] != len(op["hits"]) or any(
            not hit["recordIds"] or not current.issuperset(hit["recordIds"]) for hit in op["hits"]
        ):
            raise ValueError(f"Invalid exclusive records for {op['name']}")
    for record in records:
        if not valid_link(record["source"]) or not record["published"]:
            raise ValueError(f"Missing video or publication time for {record['id']}")
        datetime.strptime(record["published"], "%Y-%m-%d %H:%M:%S")
    for op in roster + [op for r in records for op in r["ops"]]:
        if not op["avatar"].startswith("https://media.prts.wiki/"):
            raise ValueError(f"Expected a remote avatar for {op['name']}")
    site = Path("_site")
    site.mkdir(exist_ok=False)
    for filename in ("index.html", "styles.css", "app.js"):
        copyfile(filename, site / filename)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (site / "data.js").write_text("window.DATA = " + payload + ";\n", encoding="utf8")
    print(data["generatedAt"], len(records), "records,", len(roster), "operators")


if __name__ == "__main__":
    prepare()
