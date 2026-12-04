#!/usr/bin/env python3
"""从 Tatoeba（CC BY 2.0 FR）里为每个词条挑一条带中文译文的日常例句。

输出 <WA_CORPUS_DIR>/out/tatoeba-candidates.json : {word_id: {en, zh, score}}
"""
import bz2, json, os, re, sys, tempfile, time
from opencc import OpenCC

from lexicon import ARCHAIC, TOKEN, load_lexicon, phrase_forms

T2S = OpenCC("t2s")  # Tatoeba 的中文简繁混杂，统一转简体

# 不适合出现在学习卡片里的句子（命中则整句跳过，不针对某个词）
UNSUITABLE = set(
    """sex sexual fuck fucking shit bitch whore rape raped nude naked porn penis vagina orgasm
    prostitute breasts condom masturbat""".split()
)

ROOT = os.environ.get("WA_CORPUS_DIR") or os.path.join(tempfile.gettempdir(), "wa-corpus")
TAT = os.path.join(ROOT, "tatoeba")
OUT = os.path.join(ROOT, "out")


def rows(name):
    path = os.path.join(TAT, name)
    with bz2.open(path, "rt", encoding="utf-8", errors="ignore") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) >= 3:
                yield parts


def main():
    entries, form2ids, known = load_lexicon()
    phrases = phrase_forms(entries, form2ids)
    phrase_len = {}
    for w, _body, wid in phrases:
        parts = tuple(p for p in re.split(r"[\s\-]+", w) if p)
        phrase_len.setdefault(parts, set()).add(wid)

    cmn = {}
    for sid, lang, text in rows("cmn_sentences.tsv.bz2"):
        cmn[sid] = text

    pairs = []  # (eng_id, cmn_id)
    with bz2.open(os.path.join(TAT, "eng-cmn_links.tsv.bz2"), "rt", encoding="utf-8", errors="ignore") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 2:
                continue
            eng_id, cmn_id = parts[0], parts[1]
            if cmn_id in cmn:
                pairs.append((eng_id, cmn_id))
    needed = {e for e, _c in pairs}
    print(f"配对 {len(pairs)} 条（有中文译文的英文句子 {len(needed)} 句）", flush=True)

    eng = {}
    for sid, lang, text in rows("eng_sentences.tsv.bz2"):
        if sid in needed:
            eng[sid] = text
    print(f"读到英文句子 {len(eng)}", flush=True)

    best = {}
    t0 = time.time()
    for i, (eng_id, cmn_id) in enumerate(pairs, 1):
        text = eng.get(eng_id)
        if not text:
            continue
        toks = TOKEN.findall(text)
        n = len(toks)
        if n < 5 or n > 18:
            continue
        if any(t.isupper() and len(t) > 1 for t in toks):
            continue
        if any(any(c.isdigit() for c in t) for t in toks):
            continue
        low = [t.lower().rstrip("'’s") if t.lower().endswith(("'s", "’s")) else t.lower() for t in toks]
        if any(x in UNSUITABLE or x.startswith(tuple(UNSUITABLE)) for x in low):
            continue
        if any(x in ARCHAIC for x in low):
            continue
        proper = sum(1 for j, t in enumerate(toks) if j > 0 and t[0].isupper() and t.lower() != "i")
        if proper:
            continue
        hits = set()
        for x in low:
            ids = form2ids.get(x)
            if ids:
                hits |= ids
        for j in range(n):
            for k in (2, 3):
                if j + k <= n:
                    ids = phrase_len.get(tuple(low[j : j + k]))
                    if ids:
                        hits |= ids
        if not hits:
            continue
        unknown = sum(1 for x in low if x not in known)
        ratio = unknown / n
        if ratio > 0.34:
            continue
        score = 100.0
        score -= abs(n - 11) * 1.5
        score -= ratio * 40
        # 中文译文太短往往对不上意思
        zh = T2S.convert(cmn[cmn_id].strip())
        if len(zh) < 4:
            continue
        sent = " ".join(toks)
        for wid in hits:
            prev = best.get(wid)
            if prev is None or score > prev["score"]:
                best[wid] = {"en": text.strip(), "zh": zh, "score": round(score, 2)}
        if i % 20000 == 0:
            print(f"{i}/{len(pairs)} 覆盖 {len(best)}  {time.time()-t0:.0f}s", flush=True)

    os.makedirs(OUT, exist_ok=True)
    json.dump(best, open(os.path.join(OUT, "tatoeba-candidates.json"), "w"), ensure_ascii=False, indent=0)
    print(f"完成：{len(best)} 个词条有候选，用时 {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main()
