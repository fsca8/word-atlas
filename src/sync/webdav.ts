/**
 * 云端同步（PFM WebDAV）—— 最小 WebDAV 客户端
 *
 * 只用到浏览器原生 fetch 能做到的三件事：GET 一个文件、条件 PUT 覆盖、
 * 用 If-Match / If-None-Match 做乐观并发（PFM 对这两者都按 RFC 4918 回 412）。
 * 不引第三方 WebDAV 库：一处 CORS、一处凭据，代码量不值得多一个依赖。
 *
 * 注意：跨域请求会先发 OPTIONS 预检，PFM 侧必须放行
 * PROPFIND/PUT/MKCOL 这些方法并允许 Authorization 头（本机 config.yaml 已配）。
 */
import { normalizeUrl, type SyncConfig } from "./config";

export interface DavResult {
  status: number;
  etag: string | null;
  text: string | null;
}

export class DavError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "DavError";
    this.status = status;
  }
}

/** Basic 头按 UTF-8 编码，用户名 / 密码有中文时才不会 btoa 抛错。 */
export function basicAuth(username: string, password: string): string {
  const raw = `${username}:${password}`;
  const bytes = new TextEncoder().encode(raw);
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return `Basic ${btoa(binary)}`;
}

export function joinUrl(base: string, fileName: string): string {
  return `${normalizeUrl(base)}/${fileName.replace(/^\/+/, "")}`;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

let fetchImpl: FetchLike = (input, init) => fetch(input, init);

/** 仅测试用：替换底层 fetch。 */
export function setFetchImpl(fn: FetchLike | null): void {
  fetchImpl = fn ?? ((input, init) => fetch(input, init));
}

function headersFor(cfg: SyncConfig, extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: basicAuth(cfg.username, cfg.password), ...extra };
}

function etagOf(res: Response): string | null {
  const raw = res.headers.get("etag");
  if (!raw) return null;
  // 有的实现会在弱校验前缀上带 W/，条件请求里要原样回送。
  const value = raw.trim();
  return /^W\/"|^"|^W\//.test(value) ? value : `"${value}"`;
}

function statusError(status: number): DavError {
  if (status === 401 || status === 403) return new DavError("WebDAV 账号或密码不对，或账号没有写入权限。", status);
  if (status === 404) return new DavError("WebDAV 地址不对：远端没找到这个路径。", status);
  if (status === 405) return new DavError("WebDAV 服务不允许这个操作（可能绑定了只读账号）。", status);
  if (status === 412) return new DavError("远端文件已被其他设备改过。", status);
  if (status === 507) return new DavError("WebDAV 服务没有空间了。", status);
  return new DavError(`WebDAV 返回 ${status}。`, status);
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(url, init);
  } catch (e) {
    if (e instanceof DavError) throw e;
    // fetch 只在网络 / CORS 层失败时抛 TypeError，拿不到状态码。
    const hint = e instanceof Error ? e.message : String(e);
    throw new DavError(`连不上 WebDAV（网络不通或被跨域拦截）：${hint}`, 0);
  }
}

/** GET；404 视为「远端还没有文件」，返回 text: null。 */
export async function davGet(cfg: SyncConfig, fileName: string, signal?: AbortSignal): Promise<DavResult> {
  const res = await request(joinUrl(cfg.url, fileName), {
    method: "GET",
    headers: headersFor(cfg),
    cache: "no-store",
    signal,
  });
  if (res.status === 404) return { status: 404, etag: null, text: null };
  if (!res.ok) throw statusError(res.status);
  return { status: res.status, etag: etagOf(res), text: await res.text() };
}

export interface PutOptions {
  /** 有则带 If-Match（乐观并发）；远端不存在时传 null 走 If-None-Match: *。 */
  ifMatch?: string | null;
  /** true 表示「只在远端不存在时创建」。 */
  createOnly?: boolean;
  keepalive?: boolean;
}

export async function davPut(
  cfg: SyncConfig,
  fileName: string,
  body: string,
  opts: PutOptions = {},
): Promise<DavResult> {
  const extra: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.ifMatch) extra["If-Match"] = opts.ifMatch;
  else if (opts.createOnly) extra["If-None-Match"] = "*";

  const res = await request(joinUrl(cfg.url, fileName), {
    method: "PUT",
    headers: headersFor(cfg, extra),
    body,
    keepalive: opts.keepalive,
    cache: "no-store",
  });
  if (!res.ok) throw statusError(res.status);
  return { status: res.status, etag: etagOf(res), text: null };
}
