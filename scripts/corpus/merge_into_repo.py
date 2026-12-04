#!/usr/bin/env python3
"""把 generated-examples.json 并进仓库的 data/extra-examples.json（保留手工策展的条目）。"""
import json, os, sys, tempfile
from pathlib import Path

REPO = str(Path(__file__).resolve().parents[2])
EXTRA = os.path.join(REPO, "data/extra-examples.json")
ROOT = os.environ.get("WA_CORPUS_DIR") or os.path.join(tempfile.gettempdir(), "wa-corpus")
GEN = os.path.join(ROOT, "out/generated-examples.json")

cur = json.load(open(EXTRA, encoding="utf-8"))
gen = json.load(open(GEN, encoding="utf-8"))
words = dict(cur.get("words", {}))

curated = set(words)
skipped = 0
added = 0
for wid, patch in gen["words"].items():
    if wid in curated:
        skipped += 1  # 手工策展的词条不覆盖
        continue
    words[wid] = patch
    added += 1

cur["words"] = words
cur["sources"] = [
    {
        "name": "The Great Gatsby",
        "author": "F. Scott Fitzgerald",
        "year": 1925,
        "license": "Public domain (Project Gutenberg #64317)",
        "note": "词条例句中以《了不起的盖茨比》为出处的引文",
    },
    {
        "name": "Project Gutenberg",
        "license": "Public domain",
        "note": "带 src=《书名》作者 的例句：从公有领域书籍原文中挑句、去重、与词条配对",
    },
    {
        "name": "Tatoeba",
        "license": "CC BY 2.0 FR",
        "url": "https://tatoeba.org",
        "note": "带 src=Tatoeba 语料 的例句：英文原句 + 对照中文译文（简繁已统一为简体）",
    },
]
json.dump(cur, open(EXTRA, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"写入 {EXTRA}：共 {len(words)} 个词条（新增 {added}，保留手工 {skipped}）")
print("大小 %.1f MB" % (os.path.getsize(EXTRA) / 1e6))
