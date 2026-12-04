#!/usr/bin/env python3
"""从 Gutenberg 正文里为每个词条挑一条「书籍名句」候选。

输出 <WA_CORPUS_DIR>/out/book-candidates.json : {word_id: {en, bid, score}}
（bid 是 Gutenberg 书号，出处阶段再换成人读的书名/作者/热度。）
"""
import json, math, os, re, sys, tempfile, time
from lexicon import ARCHAIC, TOKEN, load_lexicon, inflections, phrase_forms

ROOT = os.environ.get("WA_CORPUS_DIR") or os.path.join(tempfile.gettempdir(), "wa-corpus")
BOOKS = os.path.join(ROOT, "books")
OUT = os.path.join(ROOT, "out")

SENT = re.compile(r'[^.!?\n]+[.!?]+["”’]?|[^.!?\n]+$')


def is_caps(tok):
    return tok.isupper() and len(tok) > 1


def evaluate(toks, low, hits, known, min_len, max_len):
    """返回 (score, target_hits) 或 None。hits: 本句命中的 word_id 集合。"""
    n = len(toks)
    if n < min_len or n > max_len:
        return None
    for t in toks:
        if is_caps(t):
            return None
        if any(c.isdigit() for c in t):
            return None
        if "_" in t or "http" in t.lower():
            return None
    if any(x in ARCHAIC for x in low):
        return None
    # 句中出现的大写词（专有名词）最多 1 个；句首不算
    proper = sum(1 for i, x in enumerate(toks) if i > 0 and x[0].isupper() and x.lower() != "i")
    if proper > 1:
        return None
    unknown = sum(1 for x in low if x not in known)
    ratio = unknown / n
    if ratio > 0.30:
        return None
    counts = {}
    for x in low:
        counts[x] = counts.get(x, 0) + 1
    target_hits = sum(counts.get(f, 0) for f in hits)
    score = 100.0
    score -= abs(n - 15) * 1.2
    score -= ratio * 45
    score -= proper * 6
    if target_hits > 1:
        score -= 5 * (target_hits - 1)
    else:
        score += 3
    # 片段起始（关系从句 / 连词开头）读起来不像例句
    if low[0] in {"that", "which", "who", "whom", "whose", "what", "all", "and", "but", "or", "so", "then", "yet", "for", "nor", "as", "if"}:
        score -= 14
    return score, target_hits


def main():
    entries, form2ids, known = load_lexicon()
    phrases = phrase_forms(entries, form2ids)
    phrase_len = {}
    for w, body, wid in phrases:
        parts = tuple(p for p in re.split(r"[\s\-]+", w) if p)
        phrase_len.setdefault(parts, set()).add(wid)

    best = {}
    files = sorted(f for f in os.listdir(BOOKS) if f.endswith(".txt"))
    t0 = time.time()
    for bi, fn in enumerate(files, 1):
        bid = int(fn[:-4])
        text = open(os.path.join(BOOKS, fn), encoding="utf-8", errors="ignore").read()
        text = text.replace("\r", "")
        if len(text) < 20000:
            continue
        sentences = [m for m in SENT.finditer(text)]
        if not sentences:
            continue
        ends = [m.end() for m in sentences]
        cur_sid = 0
        bucket = []

        def flush(sid, bucket):
            if not bucket:
                return
            toks = bucket
            n = len(toks)
            if n < 9 or n > 24:
                return
            raw = sentences[sid].group(0)
            raw = re.sub(r"\s+", " ", raw).strip()
            if not raw or not raw[0].isupper() or raw[-1] not in ".!?":
                return
            if raw.count('"') + raw.count("“") > 2:
                return
            low = [t.lower().rstrip("'’s") if t.lower().endswith(("'s", "’s")) else t.lower() for t in toks]
            hits = set()
            for x in low:
                ids = form2ids.get(x)
                if ids:
                    hits |= ids
            for i in range(n):
                for k in (2, 3):
                    if i + k <= n:
                        ids = phrase_len.get(tuple(low[i : i + k]))
                        if ids:
                            hits |= ids
            if not hits:
                return
            sent_text = raw
            res = evaluate(toks, low, [x for x in low], known, 9, 24)
            if res is None:
                return
            score, _ = res
            for wid in hits:
                prev = best.get(wid)
                if prev is None or score > prev["score"]:
                    best[wid] = {"en": sent_text, "bid": bid, "score": round(score, 2)}

        for m in TOKEN.finditer(text):
            start = m.start()
            while cur_sid + 1 < len(ends) and start > ends[cur_sid]:
                flush(cur_sid, bucket)
                bucket = []
                cur_sid += 1
            bucket.append(m.group(0))
        flush(cur_sid, bucket)

        if bi % 200 == 0:
            print(f"{bi}/{len(files)} 词条覆盖 {len(best)}  {time.time()-t0:.0f}s", flush=True)

    os.makedirs(OUT, exist_ok=True)
    json.dump(best, open(os.path.join(OUT, "book-candidates.json"), "w"), ensure_ascii=False, indent=0)
    print(f"完成：{len(best)} 个词条有候选，用时 {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main()
