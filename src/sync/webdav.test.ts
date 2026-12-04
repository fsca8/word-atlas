import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { basicAuth, joinUrl, DavError, davGet, davPut, setFetchImpl } from "./webdav";
import type { SyncConfig } from "./config";

const cfg: SyncConfig = { enabled: true, url: "https://dav.example.org/dav/", username: "u", password: "p", auto: true };

afterEach(() => setFetchImpl(null));

function mock(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  setFetchImpl(async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  });
  return calls;
}

test("basicAuth 支持非 ASCII 凭据", () => {
  const header = basicAuth("词光", "密码");
  assert.ok(header.startsWith("Basic "));
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  assert.equal(decoded, "词光:密码");
});

test("joinUrl 去掉地址尾斜杠，不会拼出双斜杠", () => {
  assert.equal(joinUrl("https://dav.example.org/dav/", "progress.json"), "https://dav.example.org/dav/progress.json");
  assert.equal(joinUrl("dav.example.org/dav", "/progress.json"), "https://dav.example.org/dav/progress.json");
});

test("davGet：404 当作「远端还没有文件」，不抛错", async () => {
  mock(() => new Response("", { status: 404 }));
  const res = await davGet(cfg, "progress.json");
  assert.equal(res.status, 404);
  assert.equal(res.text, null);
});

test("davGet：带回 ETag（含弱校验前缀时原样保留）", async () => {
  mock(() => new Response('{"ok":1}', { status: 200, headers: { etag: 'W/"abc"' } }));
  const res = await davGet(cfg, "progress.json");
  assert.equal(res.text, '{"ok":1}');
  assert.equal(res.etag, 'W/"abc"');
});

test("davGet：401 转成「账号或密码不对」", async () => {
  mock(() => new Response("no", { status: 401 }));
  await assert.rejects(davGet(cfg, "progress.json"), (e: unknown) => {
    assert.ok(e instanceof DavError);
    assert.equal(e.status, 401);
    assert.match(e.message, /账号或密码/);
    return true;
  });
});

test("davPut：有 ETag 时带 If-Match，没有时带 If-None-Match: *", async () => {
  const calls = mock(() => new Response("", { status: 201, headers: { etag: '"v2"' } }));
  await davPut(cfg, "progress.json", "{}", { ifMatch: '"v1"' });
  assert.equal((calls[0].init?.headers as Record<string, string>)["If-Match"], '"v1"');

  await davPut(cfg, "progress.json", "{}", { createOnly: true });
  assert.equal((calls[1].init?.headers as Record<string, string>)["If-None-Match"], "*");
  assert.equal((calls[1].init?.headers as Record<string, string>)["If-Match"], undefined);
});

test("davPut：412 暴露成可识别的冲突状态（引擎据此重拉合并）", async () => {
  mock(() => new Response("", { status: 412 }));
  await assert.rejects(davPut(cfg, "progress.json", "{}", { ifMatch: '"stale"' }), (e: unknown) => {
    assert.ok(e instanceof DavError);
    assert.equal(e.status, 412);
    return true;
  });
});

test("网络/CORS 失败转成 status 0 的可读错误", async () => {
  setFetchImpl(async () => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(davGet(cfg, "progress.json"), (e: unknown) => {
    assert.ok(e instanceof DavError);
    assert.equal(e.status, 0);
    assert.match(e.message, /跨域|网络/);
    return true;
  });
});

test("请求带 Basic 认证头与不缓存指令", async () => {
  const calls = mock(() => new Response("{}", { status: 200 }));
  await davGet(cfg, "progress.json");
  const headers = calls[0].init?.headers as Record<string, string>;
  assert.equal(headers.Authorization, basicAuth("u", "p"));
  assert.equal(calls[0].init?.cache, "no-store");
});
