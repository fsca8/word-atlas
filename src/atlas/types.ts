export type Accent = "uk" | "us";

/** Compact row from atlas/index.json: [id, word, zh, ipa, cefr, topic, media, ipaUs]. */
export type IndexRow = [string, string, string, string, number, number, number, string?];

export interface Sense {
  pos: string;
  zh: string;
  en: string;
}

export interface Example {
  en: string;
  zh: string;
  /** 出处（书名 / 影视 / 语料）。可选：有就渲染成引文注。 */
  src?: string;
  /** 例句来源分类，决定右上角标签；缺省时按序号推（0 日常 / 1 雅思）。 */
  kind?: "daily" | "ielts" | "book" | "corpus";
}

/** 搭配例句：可以没有译文（语料原文），也不需要录音（缺录音时用设备语音）。 */
export interface PhraseExample {
  en: string;
  zh?: string;
  src?: string;
}

/** 常用搭配：兼容旧的 "english｜中文" 紧凑串，也可带例句。 */
export type Collocation = string | { en: string; zh?: string; ex?: PhraseExample[] };

export interface Entry {
  id: string;
  w: string;
  uk: string;
  us: string;
  senses: Sense[];
  ex: Example[];
  col: Collocation[];
  fam: string[];
  syn: string[];
  ant: string[];
  tip: string;
  cefr: string;
  topic: string;
  /** Usage caution (register, offensiveness, spelling), shown with the entry. */
  note?: string;
  /** Media bit flags, see MEDIA. */
  m: number;
  /** Absolute media URLs for datasets that do not follow the atlas layout. */
  media?: { img?: string | null; uk?: string | null; us?: string | null; ex?: string | null; ex2?: string | null };
}

export const MEDIA = { img: 1, uk: 2, us: 4, ex: 8, ex2: 16 } as const;

export interface WordRef {
  id: string;
  word: string;
  zh: string;
  /** Preferred transcription (UK when the entry has one). */
  ipa: string;
  /** US transcription when it differs from `ipa`, otherwise empty. */
  ipaUs?: string;
  cefr: number;
  topic: number;
  media: number;
  /** Position in the learning path. */
  order: number;
}

export interface Atlas {
  id: string;
  name: string;
  kind: "open" | "private";
  count: number;
  examples: number;
  illustrated: number;
  topics: [string, string][];
  cefr: string[];
  words: WordRef[];
  byId: Map<string, WordRef>;
  /** Loads full entries; chunked for the open atlas, in-memory for private sets. */
  entry: (id: string) => Promise<Entry>;
  peek: (id: string) => Entry | undefined;
  img: (ref: WordRef | Entry, size?: "thumb" | "full") => string | null;
  audio: (ref: WordRef | Entry, kind: "uk" | "us" | "ex" | "ex2") => string | null;
}
