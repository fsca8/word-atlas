import assert from "node:assert/strict";
import { test } from "node:test";
import { pickVoice, speak, splitSpeech, stopAudio } from "./speech";

/* The module talks to the browser directly, so each test installs a tiny fake
 * of `Audio` / `speechSynthesis` / `window` before exercising it. */

const g = globalThis as unknown as Record<string, unknown>;

class FakeAudio {
  playbackRate = 1;
  preload = "";
  duration = 2;
  paused = false;
  onended: (() => void) | null = null;
  onpause: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onloadedmetadata: (() => void) | null = null;
  onplaying: (() => void) | null = null;
  constructor(
    public src: string,
    private mode: "ok" | "error" | "silent",
  ) {
    setTimeout(() => {
      if (this.mode === "ok") {
        this.onplaying?.();
        setTimeout(() => this.onended?.(), 5);
      } else if (this.mode === "error") {
        this.onerror?.();
      }
    }, 0);
  }
  play() {
    return this.mode === "error"
      ? Promise.reject(new Error("404"))
      : Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}

function useAudio(mode: "ok" | "error" | "silent") {
  g.Audio = class {
    constructor(src: string) {
      return new FakeAudio(src, mode);
    }
  };
}

class FakeUtterance {
  lang = "";
  rate = 1;
  voice: unknown = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(public text: string) {}
}

type Engine = (u: FakeUtterance, n: number) => void;

function useSynth(engine: Engine) {
  const spoken: FakeUtterance[] = [];
  const s = {
    speaking: false,
    pending: false,
    paused: false,
    cancels: 0,
    speak(u: FakeUtterance) {
      spoken.push(u);
      engine(u, spoken.length);
    },
    cancel() {
      s.cancels++;
    },
    resume() {},
    getVoices() {
      return [
        {
          name: "Google UK English Female",
          lang: "en-GB",
          default: true,
          localService: false,
        },
      ];
    },
  };
  g.window = { speechSynthesis: s };
  g.SpeechSynthesisUtterance = FakeUtterance;
  return { synth: s, spoken };
}

/** An engine that speaks normally. */
const speaks: Engine = (u) => {
  u.onstart?.();
  setTimeout(() => u.onend?.(), 5);
};

test("splits long text into utterance-sized chunks", () => {
  assert.deepEqual(splitSpeech("  Hello there.   Play again! "), [
    "Hello there. Play again!",
  ]);
  const long = `${"a".repeat(250)}. Short one.`;
  const chunks = splitSpeech(long, 180);
  assert.ok(
    chunks.length >= 3,
    `expected several chunks, got ${chunks.length}`,
  );
  assert.ok(
    chunks.every((c) => c.length <= 180),
    "every chunk must fit the limit",
  );
  assert.ok(
    chunks.join(" ").includes("Short one."),
    "clauses must not be lost",
  );
  assert.deepEqual(splitSpeech("   "), []);
});

test("falls back to another English voice when the accent is missing", () => {
  const us = {
    name: "Google US English",
    lang: "en-US",
  } as SpeechSynthesisVoice;
  const synth = { getVoices: () => [us] } as unknown as SpeechSynthesis;
  assert.equal(pickVoice(synth, "en-GB"), us);
  const none = {
    getVoices: () => [{ name: "Ting-Ting", lang: "zh-CN" }],
  } as unknown as SpeechSynthesis;
  assert.equal(pickVoice(none, "en-GB"), null);
});

test("plays the recording without asking the device voice", async () => {
  useAudio("ok");
  const { spoken } = useSynth(speaks);
  assert.equal(await speak("atlas/audio/ex/a.mp3", "Hello.", "uk"), "recorded");
  assert.equal(spoken.length, 0);
});

test("uses the device voice when the recording is missing", async () => {
  useAudio("error");
  const { spoken } = useSynth(speaks);
  assert.equal(
    await speak("atlas/audio/ex2/a.mp3", "Hello there.", "uk"),
    "device",
  );
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].lang, "en-GB");
});

test("a silent engine cannot hang the caller", async () => {
  useAudio("silent");
  useSynth(() => {});
  const started = Date.now();
  const result = await speak(null, "Nobody ever fires an event.", "us");
  assert.equal(result, "unavailable");
  assert.ok(Date.now() - started < 4000, "must give up instead of hanging");
});

test("retries an utterance the engine swallowed after cancel()", async () => {
  useAudio("silent");
  const { synth, spoken } = useSynth((u, n) => {
    if (n > 1) speaks(u, n);
  });
  assert.equal(await speak(null, "The queue went dead.", "uk"), "device");
  assert.equal(spoken.length, 2);
  assert.equal(
    synth.cancels,
    1,
    "the dead queue must be cleared before retrying",
  );
});

test("stops a speech in progress and settles at once", async () => {
  useAudio("silent");
  useSynth((u) => u.onstart?.());
  const running = speak(null, "A long sentence that never ends.", "uk");
  await new Promise((r) => setTimeout(r, 60));
  const started = Date.now();
  stopAudio();
  assert.equal(await running, "stopped");
  assert.ok(Date.now() - started < 100);
});

test("survives an engine that throws", async () => {
  useAudio("silent");
  const broken = {
    speaking: false,
    pending: false,
    paused: false,
    speak() {
      throw new Error("engine exploded");
    },
    cancel() {},
    resume() {},
    getVoices: () => [],
  };
  g.window = { speechSynthesis: broken };
  g.SpeechSynthesisUtterance = FakeUtterance;
  assert.equal(await speak(null, "Hello.", "uk"), "unavailable");
});

test("reports unsupported when the browser has no speech engine", async () => {
  useAudio("error");
  delete g.window;
  assert.equal(await speak(null, "Hello.", "uk"), "unsupported");
});
