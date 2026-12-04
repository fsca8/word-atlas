import assert from "node:assert/strict";
import { test } from "node:test";
import type { CardState } from "../store/srs";
import type { Progress } from "../store/store";
import { cardStamp, fingerprint, mergeProgress, stripSession } from "./merge";

const card = (patch: Partial<CardState> = {}): CardState => ({
  due: 1,
  s: 1,
  d: 5,
  el: 0,
  sd: 1,
  ls: 0,
  reps: 1,
  lapses: 0,
  st: 2,
  last: 1000,
  seen: 500,
  ...patch,
});

const progress = (patch: Partial<Progress> = {}): Progress => ({
  version: 2,
  datasetId: "word-atlas-open",
  cards: {},
  bookmarks: [],
  days: {},
  typing: [],
  session: null,
  mistakes: [],
  ...patch,
});

test("cardStamp 取 last 与 seen 的较大值", () => {
  assert.equal(cardStamp(card({ last: 900, seen: 500 })), 900);
  assert.equal(cardStamp(card({ last: undefined, seen: 700 })), 700);
});

test("同一张卡取更新的一方，另一方的旧状态不会覆盖", () => {
  const local = progress({ cards: { library: card({ reps: 3, last: 2000 }) } });
  const remote = progress({ cards: { library: card({ reps: 2, last: 1000 }) } });
  assert.equal(mergeProgress(local, remote).cards.library.reps, 3, "本机更新，保留本机");

  const remoteNewer = progress({ cards: { library: card({ reps: 5, last: 3000 }) } });
  assert.equal(mergeProgress(local, remoteNewer).cards.library.reps, 5, "远端更新，采用远端");
});

test("只在一侧存在的词都保留（双向并集）", () => {
  const local = progress({ cards: { a: card() } });
  const remote = progress({ cards: { b: card() } });
  const merged = mergeProgress(local, remote);
  assert.deepEqual(Object.keys(merged.cards).sort(), ["a", "b"]);
});

test("每日统计逐字段取 max，不做累加（同步多次不会翻倍）", () => {
  const local = progress({ days: { "2026-12-01": { n: 10, r: 20, c: 15, t: 600 } } });
  const remote = progress({ days: { "2026-12-01": { n: 6, r: 20, c: 18, t: 900 }, "2026-12-02": { n: 3, r: 1, c: 1, t: 60 } } });
  const merged = mergeProgress(local, remote);
  assert.deepEqual(merged.days["2026-12-01"], { n: 10, r: 20, c: 18, t: 900 });
  assert.deepEqual(merged.days["2026-12-02"], { n: 3, r: 1, c: 1, t: 60 });
});

test("收藏与错词取并集去重", () => {
  const local = progress({ bookmarks: ["a", "b"], mistakes: ["x"] });
  const remote = progress({ bookmarks: ["b", "c"], mistakes: ["y", "x"] });
  const merged = mergeProgress(local, remote);
  assert.deepEqual(merged.bookmarks, ["a", "b", "c"]);
  assert.deepEqual(merged.mistakes, ["x", "y"]);
});

test("打字记录按 (at, mode) 去重并按时间排序", () => {
  const local = progress({ typing: [{ at: 200, mode: "word", items: 20, wpm: 40, accuracy: 90 }] });
  const remote = progress({
    typing: [
      { at: 100, mode: "word", items: 20, wpm: 30, accuracy: 80 },
      { at: 200, mode: "word", items: 20, wpm: 40, accuracy: 90 },
    ],
  });
  const merged = mergeProgress(local, remote);
  assert.deepEqual(
    merged.typing.map((t) => t.at),
    [100, 200],
  );
});

test("进行中的会话永远不跨设备，也不被远端顶掉", () => {
  const session = { id: "s1", started: 1, steps: [], index: 0, graded: {}, newIds: [], reviewIds: [] };
  const local = progress({ session });
  const remote = progress({ session: { ...session, id: "other", index: 5 } });
  assert.equal(mergeProgress(local, remote).session?.id, "s1");
  assert.equal(stripSession(local).session, null);
});

test("词库不同就不合并（远端不属于这个词库时原样保留本机）", () => {
  const local = progress({ cards: { a: card() } });
  const remote = progress({ datasetId: "word-atlas-private", cards: { b: card() } });
  assert.deepEqual(mergeProgress(local, remote), local);
});

test("fingerprint 与键序无关，可用于判断「有没有变化」", () => {
  const a = progress({ cards: { x: card(), y: card() }, days: { "2026-12-01": { n: 1, r: 0, c: 0, t: 5 } } });
  const b: Progress = {
    mistakes: [],
    session: null,
    typing: [],
    days: { "2026-12-01": { n: 1, r: 0, c: 0, t: 5 } },
    bookmarks: [],
    cards: { y: card(), x: card() },
    datasetId: "word-atlas-open",
    version: 2,
  };
  assert.equal(fingerprint(a), fingerprint(b));
  assert.notEqual(fingerprint(a), fingerprint({ ...a, cards: { ...a.cards, x: card({ reps: 9 }) } }));
});
