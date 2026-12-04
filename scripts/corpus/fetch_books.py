#!/usr/bin/env python3
"""选书 + 下载 Gutenberg 正文（公有领域，用于例句挖掘）。

选书策略：英文 Text、书号较小（越早入库越多经典）、偏小说/短篇。
不用 Issued 日期当年份（那是 ebook 上架日期），出处里的年份留给 RDF 阶段按需补齐。
"""
import csv, json, os, re, sys, tempfile, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.environ.get("WA_CORPUS_DIR") or os.path.join(tempfile.gettempdir(), "wa-corpus")
BOOKS = os.path.join(ROOT, "books")
MIRROR = "https://gutenberg.pglaf.org/cache/epub/{id}/pg{id}.txt"
TARGET = int(sys.argv[1]) if len(sys.argv) > 1 else 2000

os.makedirs(BOOKS, exist_ok=True)

BAD_TITLE = re.compile(
    r"annual report|proceedings|bulletin|journal|catalog|dictionary|encyclop|"
    r"report of the|message from the president|congressional|treaty|"
    r"the holy bible|book of mormon|almanac|directory|yearbook|index to|"
    r"statutes|acts of|register|blue book|gazette|debates|speeches of",
    re.I,
)

rows = []
with open(os.path.join(ROOT, "pg_catalog.csv"), newline="", encoding="utf-8") as f:
    for r in csv.DictReader(f):
        if r["Type"] != "Text" or r["Language"] != "en":
            continue
        try:
            bid = int(r["Text#"])
        except ValueError:
            continue
        title = (r["Title"] or "").strip()
        if not title or BAD_TITLE.search(title):
            continue
        shelf = (r["Bookshelves"] or "") + " " + (r["Subjects"] or "")
        fiction = bool(re.search(r"fiction|novel|short stor|tales|romance|adventure|mystery|humor", shelf, re.I))
        rows.append({"id": bid, "title": title, "author": (r["Authors"] or "").strip(), "fiction": fiction})

rows.sort(key=lambda r: (r["id"] > TARGET * 6, not r["fiction"], r["id"]))
sel = rows[:TARGET]
json.dump(sel, open(os.path.join(ROOT, "selected.json"), "w"), ensure_ascii=False, indent=1)
print(f"候选 {len(rows)} 本，选 {len(sel)} 本（fiction {sum(r['fiction'] for r in sel)}，id 中位数 {sorted(r['id'] for r in sel)[len(sel)//2]}）", flush=True)

def body(text):
    start = text.rfind("*** START OF")
    end = text.rfind("*** END OF")
    if start > 0:
        nl = text.find("\n", start)
        text = text[nl + 1 : end if end > start else None]
    return text

def fetch(item):
    path = os.path.join(BOOKS, f"{item['id']}.txt")
    if os.path.exists(path) and os.path.getsize(path) > 2000:
        return "cached"
    url = MIRROR.format(id=item["id"])
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=90) as r:
                raw = r.read().decode("utf-8", "ignore")
            raw = body(raw)
            if len(raw) < 20000:
                return "short"
            open(path, "w", encoding="utf-8").write(raw)
            return "ok"
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return "404"
            time.sleep(1 + attempt * 2)
        except Exception:
            time.sleep(1 + attempt * 2)
    return "fail"

stats = {}
t0 = time.time()
with ThreadPoolExecutor(max_workers=16) as ex:
    for i, res in enumerate(ex.map(fetch, sel), 1):
        stats[res] = stats.get(res, 0) + 1
        if i % 200 == 0:
            print(f"{i}/{len(sel)}  {stats}  {time.time()-t0:.0f}s", flush=True)
print("完成", stats, f"{time.time()-t0:.0f}s")
files = [f for f in os.listdir(BOOKS) if f.endswith(".txt")]
print("文本数:", len(files), "总大小 %.1f MB" % (sum(os.path.getsize(os.path.join(BOOKS, f)) for f in files) / 1e6))
