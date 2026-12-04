/**
 * 云端同步（PFM WebDAV）—— 配置与远端路径
 *
 * 这一层只负责「同步怎么配、进度文件叫什么」，不碰网络。
 * 凭据存在本机浏览器 localStorage：能用是因为它只在这台设备上，
 * 换设备要重新填一次（与上游「无账号」的定位保持一致，同步是可选增强）。
 */

export interface SyncConfig {
  enabled: boolean;
  /** WebDAV 目录基址，含挂载前缀，例如 https://pfm.example.org/dav */
  url: string;
  username: string;
  password: string;
  /** 打开页面自动拉取、学习后自动上传 */
  auto: boolean;
}

const KEY = "word-atlas:sync:v1";

export const emptySyncConfig: SyncConfig = {
  enabled: false,
  url: "",
  username: "",
  password: "",
  auto: true,
};

export function normalizeUrl(url: string): string {
  const trimmed = (url || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function sanitizeSyncConfig(v: unknown): SyncConfig {
  const out = { ...emptySyncConfig };
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  const o = v as Record<string, unknown>;
  if (typeof o.enabled === "boolean") out.enabled = o.enabled;
  if (typeof o.auto === "boolean") out.auto = o.auto;
  if (typeof o.url === "string") out.url = normalizeUrl(o.url);
  if (typeof o.username === "string") out.username = o.username.slice(0, 128);
  if (typeof o.password === "string") out.password = o.password.slice(0, 256);
  return out;
}

export function loadSyncConfig(): SyncConfig {
  try {
    const raw = localStorage.getItem(KEY);
    return sanitizeSyncConfig(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...emptySyncConfig };
  }
}

export function saveSyncConfig(cfg: SyncConfig): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(cfg));
    return true;
  } catch {
    return false;
  }
}

/** 配置齐全（地址与账号都有）才算可用；否则同步入口只展示设置表单。 */
export function isConfigured(cfg: SyncConfig): boolean {
  return !!normalizeUrl(cfg.url) && !!cfg.username.trim() && !!cfg.password;
}

/** 每个词库一个文件，避免切换词库时互相覆盖。 */
export function remoteFileName(datasetId: string): string {
  const safe = (datasetId || "atlas").replace(/[^A-Za-z0-9._-]/g, "_");
  return `progress-${safe}.json`;
}

/** 远端完整 URL（地址已去尾斜杠）。 */
export function remoteFileUrl(cfg: SyncConfig, datasetId: string): string {
  const base = normalizeUrl(cfg.url);
  return base ? `${base}/${remoteFileName(datasetId)}` : "";
}
