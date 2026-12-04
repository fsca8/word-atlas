#!/usr/bin/env python3
"""把候选整理成 extra-examples.json 的 words 段。

- 书籍候选：抓 RDF 的下载量当「知名度」加权，再格式化出处（书名 / 作者）
- Tatoeba 候选：直接用（自带中文译文，标 CC BY 2.0 FR 署名）
输出 <WA_CORPUS_DIR>/out/generated-examples.json
"""
import json, math, os, re, tempfile, urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.environ.get("WA_CORPUS_DIR") or os.path.join(tempfile.gettempdir(), "wa-corpus")
OUT = os.path.join(ROOT, "out")
RDF = "https://gutenberg.pglaf.org/cache/epub/{id}/pg{id}.rdf"

# 不适合出现在学习卡片里的句子（命中整句丢弃，不针对某个词）
UNSUITABLE = {
    "cock", "dick", "pussy", "bastard", "bitch", "whore", "slut", "rape", "raped",
    "fuck", "fucking", "shit", "porn", "penis", "vagina", "orgasm", "masturbat",
    "prostitute", "condom", "nude", "naked", "sex", "sexual",
}


def unsuitable(text):
    low = re.findall(r"[a-z']+", text.lower())
    return any(w in UNSUITABLE or any(w.startswith(b) for b in ("masturbat",)) for w in low)


def fetch_downloads(bid):
    try:
        with urllib.request.urlopen(RDF.format(id=bid), timeout=45) as r:
            txt = r.read().decode("utf-8", "ignore")
        m = re.search(r"<pgterms:downloads[^>]*>(\d+)<", txt)
        return bid, int(m.group(1)) if m else 0
    except Exception:
        return bid, 0


def clean_title(t):
    t = t.replace("\r", " ").replace("\n", " ")
    t = re.sub(r"\s+", " ", t).strip()
    for sep in (": ", " Or, ", " or, ", "; ", " — ", " - "):
        if sep in t and len(t.split(sep)[0]) >= 8:
            t = t.split(sep)[0]
    t = t.strip(" ,;:.")
    if len(t) > 60:
        t = t[:57].rstrip() + "…"
    return t


def clean_author(a):
    a = a.split(";")[0].strip()
    a = re.sub(r"\([^)]*\)", "", a)  # 去掉 (Herbert George) 这类全名
    a = re.sub(r"\[[^\]]*\]", "", a)  # 去掉 [Translator] 这类方括号标记
    a = re.sub(r"\s+", " ", a).strip()
    a = re.sub(r",\s*\d{1,4}\s*(BCE|BC|AD|CE)?\s*\??-\s*\d{0,4}\s*(BCE|BC|AD|CE)?\??", "", a)  # 去掉生卒年（含 BCE）
    parts = [p.strip() for p in a.split(",")]
    if len(parts) >= 2 and parts[0] and re.match(r"^[A-Z]", parts[0]):
        # "Fitzgerald, F. Scott" → "F. Scott Fitzgerald"
        return " ".join(parts[1:]) + " " + parts[0]
    return a


def main():
    books = json.load(open(os.path.join(OUT, "book-candidates.json"), encoding="utf-8"))
    tat = json.load(open(os.path.join(OUT, "tatoeba-candidates.json"), encoding="utf-8"))
    meta = {r["id"]: r for r in json.load(open(os.path.join(ROOT, "selected.json"), encoding="utf-8"))}

    bids = sorted({v["bid"] for v in books.values()})
    print(f"书籍候选涉及 {len(bids)} 本书，抓 RDF 下载量…", flush=True)
    pop = {}
    with ThreadPoolExecutor(max_workers=16) as ex:
        for bid, n in ex.map(fetch_downloads, bids):
            pop[bid] = n
    print("下载量中位数", sorted(pop.values())[len(pop) // 2] if pop else 0, flush=True)

    words = {}
    kept_book = 0
    for wid, c in books.items():
        bid = c["bid"]
        m = meta.get(bid) or {}
        if not m:
            continue
        downloads = pop.get(bid, 0)
        score = c["score"] + min(14.0, 3.5 * math.log10(downloads + 1))
        ancient = bool(re.search(r"\bBCE\b|\bBC\b", m.get("author", "")))
        if score < 55 or not m.get("title") or ancient or unsuitable(c["en"]):
            continue
        src = f"《{clean_title(m['title'])}》{clean_author(m.get('author', ''))}".strip()
        words.setdefault(wid, {})["book"] = {"en": c["en"], "src": src, "score": round(score, 2), "downloads": downloads}
        kept_book += 1

    kept_tat = 0
    for wid, c in tat.items():
        if unsuitable(c["en"]) or unsuitable(c["zh"]):
            continue
        words.setdefault(wid, {})["corpus"] = {"en": c["en"], "zh": c["zh"], "score": c["score"]}
        kept_tat += 1

    out = {}
    for wid, parts in words.items():
        ex = []
        if "book" in parts:
            ex.append({"en": parts["book"]["en"], "src": parts["book"]["src"], "kind": "book"})
        if "corpus" in parts:
            ex.append({"en": parts["corpus"]["en"], "zh": parts["corpus"]["zh"], "src": "Tatoeba 语料", "kind": "corpus"})
        if ex:
            out[wid] = {"ex": ex}

    json.dump(
        {
            "stats": {"book": kept_book, "tatoeba": kept_tat, "words": len(out)},
            "words": out,
        },
        open(os.path.join(OUT, "generated-examples.json"), "w", encoding="utf-8"),
        ensure_ascii=False,
        indent=0,
    )
    print(f"生成 {len(out)} 个词条（书籍 {kept_book} / Tatoeba {kept_tat}）")
    # 抽样
    sample = list(out.items())[:: max(1, len(out) // 12)][:12]
    for wid, v in sample:
        for x in v["ex"]:
            print(f"  [{wid}] {x['en'][:110]}  |  {x.get('src', '')}")


if __name__ == "__main__":
    main()
