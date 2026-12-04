/**
 * 云端同步（PFM WebDAV）—— 进度合并
 *
 * 同一台设备离线学习、另一台又在学，两边的进度都合法，不能「谁后写谁赢」：
 * 直接整体覆盖会丢词。这里按字段合并：
 *
 *   cards     逐词取「最近一次复习时间」更新的那一份（last ?? seen 作时间戳）
 *   days      逐日逐字段取 max —— 相加会重复计数（同一份数据同步多次就翻倍）
 *   bookmarks 取并集，本机顺序优先
 *   mistakes  取并集去重（保留最近 300 条）
 *   typing    按 (at, mode) 去重后按时间排序（保留最近 500 轮）
 *   session   永不跨设备：进行中的一轮练习只在发起它的设备上有效
 *
 * 合并函数是纯函数，方便单测；改规则请连同 merge.test.ts 一起改。
 */
import type { CardState } from "../store/srs";
import type { DayStat, Progress, TypingRound } from "../store/store";

/** 卡片的新鲜度：最后一次作答优先，没有就用首次遇到的时间。 */
export function cardStamp(card: CardState): number {
  return Math.max(card.last ?? 0, card.seen ?? 0);
}

function mergeDays(local: Progress["days"], remote: Progress["days"]): Progress["days"] {
  const out: Record<string, DayStat> = { ...local };
  for (const [k, r] of Object.entries(remote)) {
    const l = out[k];
    if (!l) {
      out[k] = { ...r };
      continue;
    }
    out[k] = {
      n: Math.max(l.n, r.n),
      r: Math.max(l.r, r.r),
      c: Math.max(l.c, r.c),
      t: Math.max(l.t, r.t),
    };
  }
  return out;
}

function mergeCards(local: Progress["cards"], remote: Progress["cards"]): Progress["cards"] {
  const out: Record<string, CardState> = { ...local };
  for (const [id, r] of Object.entries(remote)) {
    const l = out[id];
    if (!l) out[id] = r;
    else if (cardStamp(r) > cardStamp(l)) out[id] = r;
  }
  return out;
}

function unionStrings(local: string[], remote: string[], limit: number): string[] {
  const seen = new Set(local);
  const out = [...local];
  for (const x of remote) {
    if (!seen.has(x)) {
      seen.add(x);
      out.push(x);
    }
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

function mergeTyping(local: TypingRound[], remote: TypingRound[]): TypingRound[] {
  const byKey = new Map<string, TypingRound>();
  for (const t of [...local, ...remote]) {
    const key = `${t.at}:${t.mode}`;
    if (!byKey.has(key)) byKey.set(key, t);
  }
  return [...byKey.values()].sort((a, b) => a.at - b.at).slice(-500);
}

/** 上传前清掉进行中的会话：那是设备本地状态，不能污染别的设备。 */
export function stripSession(p: Progress): Progress {
  return { ...p, session: null };
}

export function mergeProgress(local: Progress, remote: Progress): Progress {
  if (remote.datasetId !== local.datasetId) return local;
  return {
    version: 2,
    datasetId: local.datasetId,
    cards: mergeCards(local.cards, remote.cards),
    bookmarks: unionStrings(local.bookmarks, remote.bookmarks, 20000),
    days: mergeDays(local.days, remote.days),
    typing: mergeTyping(local.typing, remote.typing),
    session: local.session,
    mistakes: unionStrings(local.mistakes, remote.mistakes, 300),
  };
}

/**
 * 稳定指纹：键序无关，用于「要不要上传 / 要不要写入本地」的判断。
 * 用 JSON.stringify 逐层比较在这里不可靠（对象键序取决于构造顺序）。
 */
export function fingerprint(p: Progress): string {
  const cards = Object.keys(p.cards)
    .sort()
    .map((id) => {
      const c = p.cards[id];
      return `${id}:${c.reps}:${c.lapses}:${c.st}:${c.due}:${c.s}:${c.d}:${c.el}:${c.sd}:${c.ls}:${c.last ?? 0}:${c.seen}`;
    });
  const days = Object.keys(p.days)
    .sort()
    .map((k) => {
      const d = p.days[k];
      return `${k}:${d.n}:${d.r}:${d.c}:${d.t}`;
    });
  const typing = [...p.typing]
    .map((t) => `${t.at}:${t.mode}:${t.items}:${t.wpm}:${t.accuracy}`)
    .sort();
  return JSON.stringify({
    datasetId: p.datasetId,
    cards,
    days,
    bookmarks: [...p.bookmarks].sort(),
    mistakes: [...p.mistakes].sort(),
    typing,
  });
}
