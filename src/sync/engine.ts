/**
 * 云端同步（PFM WebDAV）—— 同步引擎
 *
 * 职责：把 store 里的进度和远端一个 JSON 文件对齐。
 * 与上游的耦合只有三个已导出的 API：`store.get()` / `store.progress()` /
 * `store.subscribe()`，以及 `sanitizeProgress()` 做入站校验，所以升级上游时
 * 这一层基本不用动。
 *
 * 并发策略：整文件 + ETag 乐观锁（If-Match / If-None-Match: *）。
 * 412 表示别的设备刚写过 → 重拉、合并、重试，最多 3 轮。
 *
 * 触发时机：
 *   · 启动后自动拉一次（配置了且打开了自动同步）
 *   · 学习产生改动后 debounce 15s 推一次
 *   · 页面可见时每 5 分钟拉一次
 *   · 页面隐藏 / 关闭时用 keepalive 补推一次未上传的改动
 */
import { sanitizeProgress, store, type Progress } from "../store/store";
import { isConfigured, loadSyncConfig, remoteFileName, type SyncConfig } from "./config";
import { fingerprint, mergeProgress, stripSession } from "./merge";
import { DavError, davGet, davPut } from "./webdav";

export type SyncStatus = "off" | "idle" | "syncing" | "ok" | "error";

export interface SyncState {
  status: SyncStatus;
  message: string;
  /** 上次成功同步的时间戳（ms） */
  lastSync: number | null;
  /** 本地有改动还没上传 */
  pending: boolean;
}

const PUSH_DEBOUNCE = 15_000;
const PULL_INTERVAL = 5 * 60_000;

const initialState: SyncState = { status: "off", message: "", lastSync: null, pending: false };

function errorText(e: unknown): string {
  if (e instanceof DavError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

export function serializeProgress(progress: Progress): string {
  // 与「导出备份」同一形状：远端存下来的文件可以直接当备份导入。
  return JSON.stringify(
    { app: "word-atlas", version: 2, exported: new Date().toISOString(), progress: stripSession(progress) },
    null,
    0,
  );
}

export function parseProgress(text: string, datasetId: string): Progress | null {
  try {
    const data = JSON.parse(text) as { app?: string; version?: number; progress?: unknown };
    if (!data || data.app !== "word-atlas" || data.version !== 2) return null;
    return sanitizeProgress(data.progress, datasetId);
  } catch {
    return null;
  }
}

class SyncEngine {
  private state: SyncState = { ...initialState };
  private listeners = new Set<() => void>();
  private cfg: SyncConfig = { enabled: false, url: "", username: "", password: "", auto: true };
  private started = false;
  private busy = false;
  private applying = false;
  private dirty = false;
  private lastProgress: Progress | null = null;
  private lastETag: string | null = null;
  private pushTimer: ReturnType<typeof setTimeout> | undefined;
  private pullTimer: ReturnType<typeof setInterval> | undefined;
  private bootTimer: ReturnType<typeof setTimeout> | undefined;

  getState = (): SyncState => this.state;
  getConfig = (): SyncConfig => this.cfg;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private ready(): boolean {
    return this.cfg.enabled && isConfigured(this.cfg);
  }

  /** 重新读配置；关闭同步时把状态归零并停掉定时器。 */
  reloadConfig(): void {
    this.cfg = loadSyncConfig();
    if (!this.cfg.enabled) {
      this.stopTimers();
      this.dirty = false;
      this.set({ status: "off", message: "", pending: false });
      return;
    }
    if (!isConfigured(this.cfg)) {
      this.set({ status: "off", message: "还差 WebDAV 地址或账号。" });
      return;
    }
    if (this.state.status === "off") this.set({ status: "idle", message: "" });
  }

  start(): void {
    if (this.started || typeof window === "undefined") return;
    this.started = true;
    this.reloadConfig();
    if (!this.cfg.enabled) return;

    this.lastProgress = store.get().progress;
    store.subscribe(() => this.onStoreChange());
    window.addEventListener("pagehide", () => this.flushOnHide());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        // 手机切后台可能不会再回来：先尝试推一次（pagehide 的 keepalive 只是兜底）。
        if (this.dirty && this.ready() && !this.busy && this.cfg.auto) void this.syncNow();
        return;
      }
      if (!this.ready() || !this.cfg.auto) return;
      if (this.state.lastSync && Date.now() - this.state.lastSync < PULL_INTERVAL) return;
      void this.syncNow();
    });

    if (this.cfg.auto) {
      this.bootTimer = setTimeout(() => void this.syncNow(), 1500);
      this.pullTimer = setInterval(() => {
        if (document.visibilityState === "visible") void this.syncNow();
      }, PULL_INTERVAL);
    }
  }

  private stopTimers(): void {
    clearTimeout(this.pushTimer);
    clearTimeout(this.bootTimer);
    clearInterval(this.pullTimer);
    this.pushTimer = undefined;
    this.bootTimer = undefined;
    this.pullTimer = undefined;
  }

  private onStoreChange(): void {
    if (this.applying) {
      this.lastProgress = store.get().progress;
      return;
    }
    const p = store.get().progress;
    // 设置项也会触发订阅，进度对象没换就忽略。
    if (p === this.lastProgress) return;
    this.lastProgress = p;
    if (!this.ready() || !this.cfg.auto) return;
    this.dirty = true;
    if (!this.state.pending) this.set({ pending: true });
    clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => void this.syncNow(), PUSH_DEBOUNCE);
  }

  /** 远端读一次；404 → 远端还没有文件。 */
  private async readRemote(name: string): Promise<{ progress: Progress | null; etag: string | null }> {
    const datasetId = store.get().progress.datasetId;
    const res = await davGet(this.cfg, name);
    if (res.status === 404 || res.text === null) return { progress: null, etag: null };
    return { progress: parseProgress(res.text, datasetId), etag: res.etag };
  }

  private apply(progress: Progress): void {
    this.applying = true;
    try {
      store.progress(() => progress);
    } finally {
      this.applying = false;
    }
    this.lastProgress = store.get().progress;
  }

  /** 拉取 → 合并 → 写入本地 → 必要时上传；412 时整体重来（最多 3 轮）。 */
  async syncNow(): Promise<void> {
    if (typeof window === "undefined") return;
    if (!this.ready()) {
      this.set({ status: "off", message: this.cfg.enabled ? "WebDAV 地址或账号还没填全。" : "" });
      return;
    }
    if (this.busy) return;
    this.busy = true;
    clearTimeout(this.pushTimer);
    this.set({ status: "syncing", message: "" });
    const name = remoteFileName(store.get().progress.datasetId);

    try {
      let outcome = "已是最新";
      for (let attempt = 0; attempt < 3; attempt++) {
        const remote = await this.readRemote(name);
        const local = store.get().progress;
        const merged = remote.progress ? mergeProgress(local, remote.progress) : local;
        if (fingerprint(merged) !== fingerprint(local)) this.apply(merged);

        const needPush = !remote.progress || fingerprint(merged) !== fingerprint(remote.progress);
        if (!needPush) {
          this.lastETag = remote.etag;
          outcome = `已同步 ${Object.keys(merged.cards).length} 个词`;
          break;
        }
        try {
          const put = await davPut(this.cfg, name, serializeProgress(merged), remote.progress ? { ifMatch: remote.etag } : { createOnly: true });
          this.lastETag = put.etag ?? remote.etag;
          outcome = remote.progress ? `已合并，${Object.keys(merged.cards).length} 个词` : `已上传 ${Object.keys(merged.cards).length} 个词`;
          break;
        } catch (e) {
          if (e instanceof DavError && e.status === 412 && attempt < 2) continue; // 别的设备刚写过
          throw e;
        }
      }
      this.dirty = false;
      this.set({ status: "ok", message: outcome, lastSync: Date.now(), pending: false });
    } catch (e) {
      this.set({ status: "error", message: errorText(e), pending: this.dirty });
    } finally {
      this.busy = false;
    }
  }

  /** 页面卸载时的最后补救：不等响应，只要求请求发出去。 */
  private flushOnHide(): void {
    if (!this.ready() || !this.dirty) return;
    if (this.busy) return;
    const name = remoteFileName(store.get().progress.datasetId);
    const body = serializeProgress(store.get().progress);
    const etag = this.lastETag;
    this.dirty = false;
    void davPut(this.cfg, name, body, etag ? { ifMatch: etag, keepalive: true } : { createOnly: true, keepalive: true }).catch(
      () => {
        this.dirty = true;
      },
    );
  }
}

export const syncEngine = new SyncEngine();
