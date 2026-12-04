#!/usr/bin/env node
/**
 * 把 data/extra-examples.json 里的补充内容合并进词库。
 *
 * 上游的例句由作者的内容管线（.local/forge，不在仓库里）生成，我们没法重跑它，
 * 所以补充内容单独放在 data/extra-examples.json 这份「增量源」里，由本脚本并入：
 *   - 词条例句：追加到 entry.ex（有 src 的会渲染成引文注）
 *   - 搭配例句：把 "english｜中文" 紧凑串升级成 { en, zh, ex } 对象
 *
 * 幂等：同样的输入跑多少次结果都一样（按 en 文本去重）。
 *
 * 用法：
 *   node scripts/atlas/merge_extra_examples.mjs           # 写入
 *   node scripts/atlas/merge_extra_examples.mjs --check   # 只检查，有差异时 exit 2
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PUB = path.join(root, "public/atlas");
const EXTRA = path.join(root, "data/extra-examples.json");
const DATASET = path.join(root, "data/word-atlas.json");
const checkOnly = process.argv.includes("--check");

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
// 与 build_atlas.py 的落盘格式保持一致：entries / index 紧凑，data/*.json 单空格缩进
const writeJson = (p, v, pretty) => {
  const text = pretty ? JSON.stringify(v, null, 1) : JSON.stringify(v);
  fs.writeFileSync(p, text);
};

const splitPair = (s) => {
  const [en, zh] = String(s).split(/[｜|]/);
  return { en: (en || "").trim(), zh: (zh || "").trim() };
};
const colEn = (c) => (typeof c === "string" ? splitPair(c).en : (c?.en || "")).trim().toLowerCase();
const norm = (s) => String(s).replace(/\s+/g, " ").trim();
const exKey = (x) => norm(x.en).toLowerCase();

const extra = readJson(EXTRA);
const patches = extra.words || {};
const index = readJson(path.join(PUB, "index.json"));
const chunkSize = index.chunk || 100;

const touched = new Map(); // chunkNo -> entries
const byChunk = new Map();
index.words.forEach((row, order) => {
  const n = Math.floor(order / chunkSize);
  if (!byChunk.has(n)) byChunk.set(n, path.join(PUB, "entries", `${n}.json`));
});

let wordExamplesAdded = 0;
let wordExamplesUpdated = 0;
let colExamplesAdded = 0;
const unknownWords = [];

/** 把一条 patch 应用到 entry 上，返回是否改动。 */
function applyPatch(entry, patch) {
  let changed = false;
  for (const x of patch.ex || []) {
    if (!x || !x.en) continue;
    const same = entry.ex.find((e) => exKey(e) === exKey(x));
    if (same) {
      // 同句已经并入过：只补缺的字段（例如后补的中文译文），不动已有内容
      let filled = false;
      if (x.zh && !same.zh) {
        same.zh = norm(x.zh);
        filled = true;
      }
      if (x.src && !same.src) {
        same.src = norm(x.src);
        filled = true;
      }
      if (x.kind && !same.kind) {
        same.kind = x.kind;
        filled = true;
      }
      if (filled) {
        wordExamplesUpdated++;
        changed = true;
      }
      continue;
    }
    const item = { en: norm(x.en), zh: norm(x.zh || "") };
    if (x.src) item.src = norm(x.src);
    if (x.kind) item.kind = x.kind;
    entry.ex.push(item);
    wordExamplesAdded++;
    changed = true;
  }
  for (const [name, spec] of Object.entries(patch.col || {})) {
    const exs = (spec?.ex || []).filter((x) => x && x.en);
    if (!exs.length) continue;
    const at = entry.col.findIndex((c) => colEn(c) === name.trim().toLowerCase());
    const clean = exs.map((x) => {
      const item = { en: norm(x.en) };
      if (x.zh) item.zh = norm(x.zh);
      if (x.src) item.src = norm(x.src);
      if (x.kind) item.kind = x.kind;
      return item;
    });
    if (at >= 0) {
      const cur = entry.col[at];
      const base = typeof cur === "string" ? { en: splitPair(cur).en, zh: splitPair(cur).zh } : { ...cur };
      const have = new Set((base.ex || []).map((x) => exKey(x)));
      const add = clean.filter((x) => !have.has(exKey(x)));
      if (!add.length) continue;
      base.ex = [...(base.ex || []), ...add];
      entry.col[at] = base;
      colExamplesAdded += add.length;
      changed = true;
    } else {
      entry.col.push({ en: name.trim(), zh: norm(spec.zh || ""), ex: clean });
      colExamplesAdded += clean.length;
      changed = true;
    }
  }
  return changed;
}

const patchedIds = new Set();
for (const [chunkNo, file] of byChunk) {
  const entries = readJson(file);
  let changed = false;
  for (const entry of entries) {
    const id = entry.id || String(entry.w || "").toLowerCase();
    const patch = patches[id] || patches[String(entry.w || "").toLowerCase()];
    if (!patch) continue;
    patchedIds.add(String(id).toLowerCase());
    patchedIds.add(String(entry.w || "").toLowerCase());
    if (applyPatch(entry, patch)) changed = true;
  }
  if (changed) touched.set(file, entries);
}

for (const key of Object.keys(patches)) if (!patchedIds.has(key.toLowerCase())) unknownWords.push(key);

// data/word-atlas.json（供下载的整包）同样合并，保持两份一致
const dataset = readJson(DATASET);
let datasetChanged = false;
for (const entry of dataset) {
  const key = String(entry.w || "").toLowerCase();
  const patch = patches[entry.id] || patches[key];
  if (!patch) continue;
  // 只应用一次：上面的 chunk 循环已经统计过计数，这里静默应用
  const before = { we: wordExamplesAdded, wu: wordExamplesUpdated, ce: colExamplesAdded };
  if (applyPatch(entry, patch)) datasetChanged = true;
  wordExamplesAdded = before.we;
  wordExamplesUpdated = before.wu;
  colExamplesAdded = before.ce;
}

// index.json 的 examples 是词条级例句总数，读盘上的现状 + 本次新增即得到合并后的值
const countExamples = () =>
  [...byChunk.keys()].reduce((sum, n) => {
    const entries = readJson(path.join(PUB, "entries", `${n}.json`));
    return sum + entries.reduce((acc, e) => acc + (e.ex?.length || 0), 0);
  }, 0);

const totalAfter = countExamples() + wordExamplesAdded;

const changes = [];
if (touched.size)
  changes.push(
    `${touched.size} 个词条分片（新增 ${wordExamplesAdded} 条词条例句、补全 ${wordExamplesUpdated} 条、搭配例句 ${colExamplesAdded} 条）`,
  );
if (datasetChanged) changes.push("data/word-atlas.json");
if (totalAfter !== index.examples) changes.push(`index.json examples: ${index.examples} → ${totalAfter}`);

if (!changes.length) {
  console.log("补充例句已是最新（无需改动）。");
  process.exit(0);
}
if (checkOnly) {
  console.error("补充例句还没并入词库，先跑一次：node scripts/atlas/merge_extra_examples.mjs");
  for (const c of changes) console.error("  - " + c);
  process.exit(2);
}

for (const [file, entries] of touched) writeJson(file, entries, false);
if (datasetChanged) writeJson(DATASET, dataset, true);
if (totalAfter !== index.examples) {
  index.examples = totalAfter;
  writeJson(path.join(PUB, "index.json"), index, false);
}

console.log("已合并补充例句：");
for (const c of changes) console.log("  - " + c);
if (unknownWords.length) console.warn(`⚠ 这些词在词库里没找到，已跳过：${unknownWords.join(", ")}`);
