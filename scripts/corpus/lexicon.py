#!/usr/bin/env python3
"""词形与词库工具：把 7,298 个词条展开成可匹配的词形集合。

不规则动词表直接从 src/lib/text.ts 里解析，保证和应用里的高亮逻辑一致
（否则会出现「例句里有这个词、但界面高亮不到」的情况）。
"""
import json, pathlib, re, sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ATLAS = str(REPO / "data/word-atlas.json")
TEXT_TS = str(REPO / "src/lib/text.ts")

ARCHAIC = set(
    "thee thou thy thine ye hath dost doth hast art shalt wilt whence hither thither "
    "ere 'twas 'tis nay aye wherefore howbeit methinks".split()
)

# 常见功能词：算「已知词汇」，用于估计句子难度
FUNCTION = set(
    """a about above after again against all am an and any are as at be because been before being below
    between both but by can could did do does doing down during each few for from further had has have having
    he her here hers herself him himself his how i if in into is it its itself just me more most my myself
    no nor not now of off on once only or other our ours ourselves out over own same she should so some such
    than that the their theirs them themselves then there these they this those through to too under until
    up very was we were what when where which while who whom why will with would you your yours yourself
    yourselves s t don't didn't doesn't isn't aren't wasn't weren't won't wouldn't can't couldn't shouldn't
    ll re ve d m""".split()
)


def irregular_map():
    src = open(TEXT_TS, encoding="utf-8").read()
    m = re.search(r'"(arise .*?furthest)"', src, re.S)
    out = {}
    if not m:
        return out
    for row in m.group(1).split("|"):
        parts = row.split(" ")
        base, rest = parts[0], parts[1:]
        out.setdefault(base, set()).update(rest)
    return out


IRREG = irregular_map()


def _degrees(w: str) -> set:
    if re.search(r"[^aeiou]y$", w) and len(w) > 2:
        return {w[:-1] + "ier", w[:-1] + "iest"}
    if w.endswith("e"):
        return {w + "r", w + "st"}
    return {w + "er", w + "est"}


def inflections(w: str, pos: str = "") -> set:
    """按词性生成屈折形式。

    不区分词性会造出假匹配（flow → flower 被当成比较级），所以有 pos 时按它裁剪：
    名词只加复数、动词只加 -s/-ed/-ing、形容词才加 -er/-est。
    """
    p = (pos or "").lower()
    noun = bool(re.search(r"\bn\.|noun", p))
    verb = bool(re.search(r"\bv\.|verb|aux", p))
    adj = bool(re.search(r"\badj\b|\.?adj\.|adjective|adverb|\badv\b", p))

    forms = {w}
    if " " in w or "-" in w or w.endswith("'s"):
        return forms
    forms |= IRREG.get(w, set())

    if adj and not (noun or verb):
        forms |= _degrees(w)
        return {f for f in forms if 1 < len(f) <= 32}

    if not verb and not noun:
        # 词性未知：退化成保守集合（复数 + 属性形容词的比较级）
        forms |= _degrees(w)

    if not verb:
        if re.search(r"(s|x|z|ch|sh)$", w):
            forms.add(w + "es")
        elif re.search(r"[^aeiou]y$", w):
            forms.add(w[:-1] + "ies")
        elif w.endswith("o"):
            forms |= {w + "es", w + "s"}
        else:
            forms.add(w + "s")
        if w.endswith("f") and len(w) > 3:
            forms.add(w[:-1] + "ves")
        if w.endswith("fe") and len(w) > 3:
            forms.add(w[:-2] + "ves")

    if verb:
        if w.endswith("e"):
            forms.add(w + "d")
        elif re.search(r"[^aeiou]y$", w):
            forms.add(w[:-1] + "ied")
        else:
            forms.add(w + "ed")
            if re.search(r"[^aeiou][aeiou][bdgklmnprt]$", w):
                forms.add(w + w[-1] + "ed")
        if w.endswith("ie"):
            forms.add(w[:-2] + "ying")
        elif w.endswith("e") and not w.endswith("ee") and len(w) > 2:
            forms.add(w[:-1] + "ing")
        else:
            forms.add(w + "ing")
            if re.search(r"[^aeiou][aeiou][bdgklmnprt]$", w):
                forms.add(w + w[-1] + "ing")
        # 第三人称单数：动词也有 -s
        if not noun:
            forms.add(w + "s")
            if re.search(r"(s|x|z|ch|sh)$", w):
                forms.add(w + "es")

    return {f for f in forms if 1 < len(f) <= 32}


def load_lexicon(atlas_path=ATLAS):
    """→ (entries, form2ids, known)"""
    entries = json.load(open(atlas_path, encoding="utf-8"))
    form2ids = {}
    known = set(FUNCTION)
    for e in entries:
        wid = e["id"]
        pos = " ".join(x.get("pos", "") for x in e.get("senses", []))
        for f in inflections(e["w"].lower(), pos):
            form2ids.setdefault(f, set()).add(wid)
            known.add(f)
    return entries, form2ids, known


def phrase_forms(entries, form2ids):
    """多词 / 连字符词条：生成可用于短语匹配的正则片段。"""
    pats = []
    for e in entries:
        w = e["w"].lower()
        if " " in w or "-" in w:
            parts = re.split(r"[ -]", w)
            body = r"[\s\-]+".join(re.escape(p) for p in parts)
            pats.append((w, body, e["id"]))
    return pats


TOKEN = re.compile(r"[A-Za-z][A-Za-z'’-]*")


def tokens(lower_text: str):
    return TOKEN.findall(lower_text)
