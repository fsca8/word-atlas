/**
 * Pronunciation playback: a recorded clip first, then the device voice.
 *
 * The device voice is a notoriously flaky engine (Chrome/Android swallows an
 * utterance after `cancel()`, keeps a dead queue after an error, and some
 * engines accept `speak()` then never fire a single event). Every path here is
 * therefore bounded: it always settles, so the UI can never stay "playing".
 */

export type Played =
  "recorded" | "device" | "stopped" | "unsupported" | "unavailable";

/** Chrome drops an utterance queued in the same task as `cancel()`; let the engine flush. */
const CANCEL_GAP = 80;
/** No `start` event by then → the engine swallowed this utterance. */
const START_TIMEOUT = 900;
/** The recording never became playable (missing file / stalled network). */
const LOAD_TIMEOUT = 6000;
/** Upper bound for one utterance, in case the engine never reports its end. */
const HARD_MIN = 4000;
const HARD_PER_CHAR = 130;
/** Chrome cuts utterances longer than ~15 s; feed it sentence-sized chunks. */
const MAX_UTTERANCE = 180;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let element: HTMLAudioElement | null = null;
let utterance: SpeechSynthesisUtterance | null = null;
let cancelAt = 0;
let settle: (() => void) | null = null;
let token = 0;

function synth(): SpeechSynthesis | null {
  return typeof window !== "undefined" && "speechSynthesis" in window
    ? window.speechSynthesis
    : null;
}

/** Silence whatever is playing: the current clip, the current utterance, or both. */
export function stopAudio() {
  token++;
  const done = settle;
  settle = null;
  if (element) {
    const a = element;
    element = null;
    a.onended = a.onpause = a.onerror = a.onloadedmetadata = a.onplaying = null;
    a.pause();
  }
  if (utterance) {
    utterance.onstart = utterance.onend = utterance.onerror = null;
    utterance = null;
  }
  const s = synth();
  // `cancel()` on an idle engine is what breaks the next `speak()`, so only do it when needed.
  if (s && (s.speaking || s.pending || s.paused)) cancel(s);
  done?.();
}

function cancel(s: SpeechSynthesis) {
  s.cancel();
  s.resume(); // a canceled engine can stay paused, which swallows everything after it
  cancelAt = Date.now();
}

/** Play a recording, falling back to the device voice. Resolves when playback ends. */
export async function speak(
  url: string | null | undefined,
  text: string,
  accent: "uk" | "us" = "uk",
  rate = 1,
): Promise<Played> {
  stopAudio();
  const mine = token;
  try {
    if (url) {
      const heard = await recorded(url, rate, mine);
      if (heard !== "failed") return heard;
    }
    if (mine !== token) return "stopped";
    return await device(text, accent, rate, mine);
  } catch {
    // A browser throwing at us (blocked autoplay, an engine rejecting a voice…)
    // must read as "silent", never as an exception the UI has to handle.
    return "unavailable";
  }
}

type Recorded = "recorded" | "stopped" | "failed";

function recorded(url: string, rate: number, mine: number): Promise<Recorded> {
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const a = new Audio(url);
    a.preload = "auto";
    a.playbackRate = rate;
    element = a;
    const finish = (r: Recorded) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      a.onended =
        a.onpause =
        a.onerror =
        a.onloadedmetadata =
        a.onplaying =
          null;
      if (element === a) element = null;
      if (settle === abort) settle = null;
      resolve(r);
    };
    const abort = () => finish("stopped");
    settle = abort;
    /** A clip that never ends would pin the UI, so bound it by its own duration. */
    const arm = () => {
      clearTimeout(timer);
      const d = a.duration;
      const span =
        Number.isFinite(d) && d > 0
          ? (d / Math.max(rate, 0.5)) * 1000 + 2000
          : 120000;
      timer = setTimeout(
        () => {
          a.pause();
          finish("recorded");
        },
        Math.min(span, 120000),
      );
    };
    a.onended = () => finish("recorded");
    // Chrome also fires `pause` when a clip reaches its end; that is a normal finish.
    a.onpause = () =>
      finish(
        a.ended ||
          (Number.isFinite(a.duration) && a.currentTime >= a.duration - 0.05)
          ? "recorded"
          : "stopped",
      );
    a.onerror = () => finish("failed");
    a.onloadedmetadata = arm;
    a.onplaying = arm;
    timer = setTimeout(() => finish("failed"), LOAD_TIMEOUT);
    a.play().then(
      // It may only start after we gave up on it — never let it talk over the fallback voice.
      () => (done ? a.pause() : arm()),
      // A pause() from stopAudio() rejects play() with AbortError; that is not a load failure.
      () => finish(mine === token ? "failed" : "stopped"),
    );
  });
}

async function device(
  text: string,
  accent: "uk" | "us",
  rate: number,
  mine: number,
): Promise<Played> {
  const s = synth();
  if (!s) return "unsupported";
  const chunks = splitSpeech(text, MAX_UTTERANCE);
  if (!chunks.length) return "unavailable";
  const lang = accent === "uk" ? "en-GB" : "en-US";
  const voice = pickVoice(s, lang);
  const cooling = CANCEL_GAP - (Date.now() - cancelAt);
  if (cooling > 0) await sleep(cooling);
  if (mine !== token) return "stopped";
  if (s.speaking || s.pending) {
    cancel(s);
    await sleep(CANCEL_GAP);
    if (mine !== token) return "stopped";
  }
  for (const chunk of chunks) {
    const r = await utterOnce(s, chunk, lang, voice, rate, mine);
    if (r === "stopped") return "stopped";
    if (r === "dropped") return "unavailable";
  }
  return "device";
}

async function utterOnce(
  s: SpeechSynthesis,
  text: string,
  lang: string,
  voice: SpeechSynthesisVoice | null,
  rate: number,
  mine: number,
): Promise<"done" | "stopped" | "dropped"> {
  // One retry: a swallowed utterance usually leaves the queue dead, and only
  // cancel + a fresh tick revives it.
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await say(s, text, lang, voice, rate, mine);
    if (r !== "dropped" || mine !== token) return r;
    cancel(s);
    await sleep(CANCEL_GAP);
  }
  return "dropped";
}

function say(
  s: SpeechSynthesis,
  text: string,
  lang: string,
  voice: SpeechSynthesisVoice | null,
  rate: number,
  mine: number,
): Promise<"done" | "stopped" | "dropped"> {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = Math.min(2, Math.max(0.5, rate * 0.95));
    if (voice) {
      try {
        u.voice = voice;
      } catch {
        // Some engines only accept their own voice objects; the lang still applies.
      }
    }
    let done = false;
    let started = false;
    let startTimer: ReturnType<typeof setTimeout> | undefined;
    let hardTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (r: "done" | "stopped" | "dropped") => {
      if (done) return;
      done = true;
      clearTimeout(startTimer);
      clearTimeout(hardTimer);
      u.onstart = u.onend = u.onerror = null;
      if (utterance === u) utterance = null;
      if (settle === abort) settle = null;
      resolve(r);
    };
    const abort = () => finish("stopped");
    // Keep the utterance referenced: a collected one never fires its events.
    utterance = u;
    settle = abort;
    u.onstart = () => {
      started = true;
      clearTimeout(startTimer);
      hardTimer = setTimeout(
        () => finish("done"),
        Math.max(HARD_MIN, text.length * HARD_PER_CHAR),
      );
    };
    u.onend = () => finish("done");
    u.onerror = (e) =>
      finish(
        e.error === "canceled" || e.error === "interrupted"
          ? "stopped"
          : "dropped",
      );
    startTimer = setTimeout(
      () => finish(started ? "done" : mine === token ? "dropped" : "stopped"),
      START_TIMEOUT,
    );
    try {
      s.speak(u);
    } catch {
      finish("dropped");
    }
  });
}

/** Split text into utterance-sized chunks, preferring sentence and clause breaks. */
export function splitSpeech(text: string, max = MAX_UTTERANCE): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?;]+[.!?;]*\s*/g) ?? [clean];
  const out: string[] = [];
  let cur = "";
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if ((cur + " " + sentence).trim().length <= max) {
      cur = (cur ? `${cur} ` : "") + sentence;
      continue;
    }
    if (cur) out.push(cur);
    cur = "";
    if (sentence.length <= max) {
      cur = sentence;
      continue;
    }
    // A single long sentence: fall back to clause boundaries, then hard cuts.
    for (const piece of sentence.split(/(?<=[,:—–])\s+/)) {
      if (piece.length > max) {
        for (let i = 0; i < piece.length; i += max)
          out.push(piece.slice(i, i + max).trim());
      } else if ((cur + " " + piece).trim().length <= max) {
        cur = (cur ? `${cur} ` : "") + piece;
      } else {
        if (cur) out.push(cur);
        cur = piece;
      }
    }
  }
  if (cur) out.push(cur);
  return out.filter(Boolean);
}

/** Prefer an enhanced voice of the requested accent, else any English voice. */
export function pickVoice(
  s: SpeechSynthesis,
  lang: string,
): SpeechSynthesisVoice | null {
  const voices = s.getVoices();
  if (!voices.length) return null;
  const good = /premium|enhanced|natural|neural|google|siri/i;
  const norm = (v: SpeechSynthesisVoice) =>
    v.lang.replace("_", "-").toLowerCase();
  const exact = voices.filter((v) => norm(v) === lang.toLowerCase());
  const english = voices.filter((v) => /^en(-|$)/i.test(norm(v)));
  const pick = (list: SpeechSynthesisVoice[]) =>
    list.find((v) => good.test(v.name)) ?? list[0] ?? null;
  return pick(exact) ?? pick(english) ?? null;
}
