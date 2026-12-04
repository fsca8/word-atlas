/**
 * 云端同步（PFM WebDAV）—— 界面
 *
 * 完全自带，不改上游任何页面：
 *   · 在 `#/me`（「我的」）页面右下角挂一个胶囊按钮，显示同步状态；
 *   · 点开是一个独立的设置面板（地址 / 账号 / 密码 / 自动同步 / 立即同步）。
 *
 * 用自己的 React root 挂在 body 上，样式全部作用在 `#wa-sync-root` 内，
 * 因此升级上游的页面与 CSS 都不会影响这里，反之亦然。
 */
import { AlertTriangle, Check, CloudOff, CloudUpload, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { useStore } from "../store/store";
import { toast } from "../ui/Toast";
import { emptySyncConfig, isConfigured, normalizeUrl, remoteFileName, saveSyncConfig, type SyncConfig } from "./config";
import { syncEngine, type SyncState } from "./engine";

const CSS = `
#wa-sync-root { position: relative; z-index: 60; }
#wa-sync-root .wa-sync-chip {
  position: fixed; right: 16px; bottom: calc(env(safe-area-inset-bottom, 0px) + 84px);
  display: inline-flex; align-items: center; gap: 7px;
  padding: 8px 13px; border-radius: 999px; cursor: pointer;
  font: 600 12.5px/1 var(--font-sans, system-ui, sans-serif);
  color: var(--ink-2, #434b65); background: var(--card, #fffdf8);
  border: 1px solid var(--line-strong, rgba(26,32,53,.15));
  box-shadow: var(--shadow-sm, 0 2px 6px -2px rgba(30,38,64,.12));
  transition: transform .15s, background .2s, color .2s;
}
#wa-sync-root .wa-sync-chip:hover { transform: translateY(-1px); }
#wa-sync-root .wa-sync-chip[data-tone="ok"] { color: var(--sage-ink, #4b6b45); }
#wa-sync-root .wa-sync-chip[data-tone="error"] { color: var(--terra-ink, #a8432a); }
#wa-sync-root .wa-sync-chip[data-tone="busy"] { color: var(--sky, #5f88a8); }
#wa-sync-root .wa-sync-chip .dot {
  width: 6px; height: 6px; border-radius: 50%; background: var(--ochre, #cb922c);
}
#wa-sync-root .wa-sync-spin { animation: wa-sync-rotate 1s linear infinite; }
@keyframes wa-sync-rotate { to { transform: rotate(360deg); } }

#wa-sync-root .wa-sync-mask {
  position: fixed; inset: 0; z-index: 70; display: grid; place-items: center;
  padding: 18px; background: rgba(12,16,28,.48); backdrop-filter: blur(3px);
}
#wa-sync-root .wa-sync-card {
  width: min(440px, 100%); max-height: min(86vh, 720px); overflow: auto;
  background: var(--card, #fffdf8); color: var(--ink, #1a2035);
  border: 1px solid var(--line-strong, rgba(26,32,53,.15)); border-radius: 20px;
  padding: 22px 22px 18px; box-shadow: 0 24px 60px -24px rgba(16,22,40,.45);
  font: 400 14px/1.55 var(--font-sans, system-ui, sans-serif);
}
#wa-sync-root h2 { margin: 0 0 4px; font: 600 19px/1.3 var(--font-serif, Georgia, serif); }
#wa-sync-root .wa-sync-sub { margin: 0 0 16px; color: var(--ink-3, #7a7d8a); font-size: 12.5px; }
#wa-sync-root label.field { display: block; margin: 0 0 12px; }
#wa-sync-root label.field > span { display: block; margin-bottom: 5px; font-size: 12px; font-weight: 600; color: var(--ink-3, #7a7d8a); }
#wa-sync-root input[type="text"], #wa-sync-root input[type="password"] {
  width: 100%; box-sizing: border-box; padding: 9px 11px; border-radius: 11px;
  border: 1px solid var(--line-strong, rgba(26,32,53,.15));
  background: var(--card-2, #faf5ec); color: inherit; font: inherit; font-size: 13px;
}
#wa-sync-root .wa-sync-row { display: flex; gap: 6px; }
#wa-sync-root .wa-sync-row input { flex: 1 1 auto; min-width: 0; }
#wa-sync-root input:focus { outline: 2px solid var(--ochre-soft, #f7e7c4); outline-offset: 1px; }
#wa-sync-root .wa-sync-check { display: flex; align-items: flex-start; gap: 8px; margin: 2px 0 12px; font-size: 13px; }
#wa-sync-root .wa-sync-check input { margin-top: 3px; }
#wa-sync-root .wa-sync-status {
  display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: 12px;
  background: var(--card-2, #faf5ec); border: 1px solid var(--line, rgba(26,32,53,.1));
  font-size: 12.5px; color: var(--ink-2, #434b65); margin: 0 0 14px;
}
#wa-sync-root .wa-sync-status[data-tone="error"] { color: var(--terra-ink, #a8432a); border-color: var(--terra-soft, #f5ddd1); }
#wa-sync-root .wa-sync-actions { display: flex; flex-wrap: wrap; gap: 8px; }
#wa-sync-root button {
  font: 600 13px/1 var(--font-sans, system-ui, sans-serif); padding: 10px 14px; border-radius: 12px;
  white-space: nowrap;
  border: 1px solid var(--line-strong, rgba(26,32,53,.15)); background: var(--card, #fffdf8);
  color: var(--ink, #1a2035); cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
}
#wa-sync-root button.primary { background: var(--ink, #1a2035); color: var(--paper, #f6f1e7); border-color: var(--ink, #1a2035); }
#wa-sync-root button:disabled { opacity: .5; cursor: default; }
#wa-sync-root .wa-sync-foot { margin: 14px 0 0; font-size: 11.5px; color: var(--ink-3, #7a7d8a); }
#wa-sync-root code { font-size: 11.5px; }
`;

function useSyncState(): SyncState {
  return useSyncExternalStore(syncEngine.subscribe, syncEngine.getState, syncEngine.getState);
}

function onMePage(): boolean {
  return location.hash.replace(/^#/, "").split("?")[0].startsWith("/me");
}

function useOnMePage(): boolean {
  const [on, setOn] = useState(onMePage);
  useEffect(() => {
    const update = () => setOn(onMePage());
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    // go() 用 pushState + 自绘过渡，不触发 hashchange，轮询兜底。
    const timer = setInterval(update, 800);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
      clearInterval(timer);
    };
  }, []);
  return on;
}

function statusLine(state: SyncState): string {
  switch (state.status) {
    case "syncing":
      return "同步中…";
    case "ok":
      return state.message || "已同步";
    case "error":
      return state.message || "同步失败";
    case "off":
      return "云端同步未开启";
    default:
      return state.pending ? "有改动待上传" : "已就绪";
  }
}

function toneOf(state: SyncState): string {
  if (state.status === "syncing") return "busy";
  if (state.status === "error") return "error";
  if (state.status === "ok") return "ok";
  return "idle";
}

function formatTime(ts: number | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Panel({ onClose }: { onClose: () => void }) {
  const state = useSyncState();
  const datasetId = useStore((s) => s.progress.datasetId);
  const [form, setForm] = useState<SyncConfig>(() => ({ ...emptySyncConfig, ...syncEngine.getConfig() }));
  const [passwordShown, setPasswordShown] = useState(false);
  const configured = isConfigured(form);
  const changed = JSON.stringify(form) !== JSON.stringify(syncEngine.getConfig());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const patch = (next: Partial<SyncConfig>) => setForm((f) => ({ ...f, ...next }));

  const save = useCallback(
    async (thenSync: boolean) => {
      const cfg: SyncConfig = { ...form, url: normalizeUrl(form.url), username: form.username.trim() };
      if (cfg.enabled && !isConfigured(cfg)) {
        toast("要填 WebDAV 地址、用户名和密码才能开启同步。", "warn");
        return;
      }
      if (!saveSyncConfig(cfg)) {
        toast("保存失败：浏览器拒绝了本地存储。", "warn");
        return;
      }
      setForm(cfg);
      syncEngine.reloadConfig();
      syncEngine.start();
      if (thenSync && cfg.enabled) {
        await syncEngine.syncNow();
        const s = syncEngine.getState();
        toast(s.status === "error" ? `同步失败：${s.message}` : statusLine(s), s.status === "error" ? "warn" : "ok");
      }
    },
    [form],
  );

  return (
    <div className="wa-sync-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="wa-sync-card" role="dialog" aria-modal="true" aria-label="云端同步">
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
          <div>
            <h2>云端同步</h2>
            <p className="wa-sync-sub">经 WebDAV 在你的设备和服务器之间同步学习进度。不开也能用，进度照旧存在本机。</p>
          </div>
          <button onClick={onClose} aria-label="关闭" style={{ padding: 8, borderRadius: 10 }}>
            <X size={15} />
          </button>
        </div>

        <div className="wa-sync-status" data-tone={state.status === "error" ? "error" : "info"}>
          {state.status === "error" ? (
            <AlertTriangle size={15} style={{ flex: "none", marginTop: 1 }} />
          ) : state.status === "off" ? (
            <CloudOff size={15} style={{ flex: "none", marginTop: 1 }} />
          ) : (
            <Check size={15} style={{ flex: "none", marginTop: 1 }} />
          )}
          <div>
            <div>{statusLine(state)}</div>
            <div style={{ color: "var(--ink-3, #7a7d8a)", marginTop: 2 }}>
              上次同步 {formatTime(state.lastSync)}
              {datasetId ? ` · 远端文件 ${remoteFileName(datasetId)}` : ""}
            </div>
          </div>
        </div>

        <div className="wa-sync-check">
          <input id="wa-sync-on" type="checkbox" checked={form.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
          <label htmlFor="wa-sync-on">在这台设备上启用云端同步</label>
        </div>

        <label className="field">
          <span>WebDAV 地址</span>
          <input
            type="text"
            inputMode="url"
            placeholder="https://pfm.example.org/dav"
            value={form.url}
            onChange={(e) => patch({ url: e.target.value })}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label className="field">
          <span>用户名</span>
          <input type="text" value={form.username} onChange={(e) => patch({ username: e.target.value })} autoComplete="username" spellCheck={false} />
        </label>
        <label className="field">
          <span>密码</span>
          <div className="wa-sync-row">
            <input
              type={passwordShown ? "text" : "password"}
              value={form.password}
              onChange={(e) => patch({ password: e.target.value })}
              autoComplete="current-password"
            />
            <button type="button" onClick={() => setPasswordShown((v) => !v)} title={passwordShown ? "隐藏" : "显示"}>
              {passwordShown ? "隐藏" : "显示"}
            </button>
          </div>
        </label>

        <div className="wa-sync-check">
          <input id="wa-sync-auto" type="checkbox" checked={form.auto} onChange={(e) => patch({ auto: e.target.checked })} />
          <label htmlFor="wa-sync-auto">自动同步（打开页面时拉取，学习后自动上传）</label>
        </div>

        <div className="wa-sync-actions">
          <button className="primary" onClick={() => void save(true)} disabled={!configured || state.status === "syncing"}>
            {state.status === "syncing" ? <Loader2 size={14} className="wa-sync-spin" /> : <CloudUpload size={14} />}
            保存并同步
          </button>
          <button
            onClick={() => void syncEngine.syncNow()}
            disabled={!syncEngine.getConfig().enabled || !configured || state.status === "syncing" || changed}
            title={changed ? "先保存改动" : ""}
          >
            立即同步
          </button>
          <button
            onClick={() => {
              setForm({ ...emptySyncConfig });
              saveSyncConfig({ ...emptySyncConfig });
              syncEngine.reloadConfig();
              toast("已清除这台设备上的同步设置。", "info");
            }}
          >
            清除设置
          </button>
        </div>

        <p className="wa-sync-foot">
          凭据只保存在这台浏览器的本地存储里，不会发给本站；关掉同步随时可以回到「只存本机」。
        </p>
      </div>
    </div>
  );
}

function Chip() {
  const onMe = useOnMePage();
  const state = useSyncState();
  const [open, setOpen] = useState(false);
  const tone = toneOf(state);

  if (!onMe && !open) return null;

  return (
    <>
      <button className="wa-sync-chip" data-tone={tone} onClick={() => setOpen(true)} title={statusLine(state)}>
        {state.status === "syncing" ? (
          <Loader2 size={14} className="wa-sync-spin" />
        ) : state.status === "error" ? (
          <AlertTriangle size={14} />
        ) : state.status === "ok" ? (
          <Check size={14} />
        ) : state.status === "off" ? (
          <CloudOff size={14} />
        ) : (
          <CloudUpload size={14} />
        )}
        云端同步
        {state.pending && <span className="dot" />}
      </button>
      {open && <Panel onClose={() => setOpen(false)} />}
    </>
  );
}

export function mountSyncUI(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("wa-sync-root")) return;
  const style = document.createElement("style");
  style.id = "wa-sync-style";
  style.textContent = CSS;
  document.head.appendChild(style);

  const host = document.createElement("div");
  host.id = "wa-sync-root";
  document.body.appendChild(host);
  createRoot(host).render(<Chip />);
}
