/* Word Atlas offline cache.
 *
 * 词库是「URL 不变、内容会变」的静态 JSON（index.json / entries/N.json），
 * 所以 JSON 一律 network-first，并用 cache: "no-cache" 强制回源重验证，
 * 离线时才回落到缓存；插画 / 音频 / 缩略图等媒体走 cache-first。
 *
 * 约束：词库 JSON 不能走 cache-first —— 同一路径的内容会随词库更新变化，
 * 缓存命中后不会自动失效，新补的例句、新合并的词条就不会出现。
 */
const VERSION = "atlas-v2";
const SHELL = `${VERSION}-shell`;
const MEDIA = `${VERSION}-media`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

/** index.json 与 entries/*.json 是可变数据，必须重验证。 */
function isAtlasData(url) {
  return url.pathname.endsWith("/atlas/index.json") || /\/atlas\/entries\/[^/]+\.json$/.test(url.pathname);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // 页面导航：network-first（index.html 本身 no-store，离线回落到缓存壳）。
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(SHELL).then((c) => c.put(req, res.clone()));
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match(new URL("./", self.registration.scope).href))),
    );
    return;
  }

  // 词库 JSON：每次回源重验证（Caddy 上 /atlas/* 带 max-age，只有 no-cache 能绕过去），失败再用缓存。
  if (isAtlasData(url)) {
    event.respondWith(
      fetch(req, { cache: "no-cache" })
        .then((res) => {
          if (res.ok) caches.open(SHELL).then((c) => c.put(req, res.clone()));
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || Promise.reject(new Error("offline")))),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            const name = /\/atlas\/(img|thumb|audio)\//.test(url.pathname) ? MEDIA : SHELL;
            caches.open(name).then((c) => c.put(req, copy)).then(() => name === MEDIA && trim(MEDIA, 1500));
          }
          return res;
        }),
    ),
  );
});
