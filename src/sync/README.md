# 云端同步（WebDAV）

可选功能：把学习进度同步到任意 WebDAV 服务（自建 PFM / Nextcloud / 坚果云一类都行）。
不开这个功能时，行为和上游完全一致——进度只存在本机浏览器。

## 怎么用

1. 在服务器上给这个词站建一个**独立的 WebDAV 账号**，绑定一个只有它能看到的目录。
2. 打开站点 → 「我的」→ 右下角「云端同步」→ 填 WebDAV 地址（含挂载路径）、用户名、密码 → 保存并同步。
3. 另一台设备重复第 2 步，两边就会自动合并。

凭据存在这台浏览器的 localStorage 里，不会发给本站静态服务；随时可以「清除设置」。

## 服务端要求

- 支持 `GET` / `PUT`，并**正确实现条件请求**：`If-Match`、`If-None-Match: *` 在不满足时返回 `412`。
  （用于乐观并发：别的设备刚写过时不会互相覆盖。）
- 响应带 `ETag`。
- 如果站点和 WebDAV 不同源，需要放行 CORS：`Authorization`、`Content-Type`、`If-Match` 请求头，
  `GET` / `PUT` / `OPTIONS` 方法。（同源部署不需要。）

## 数据格式

远端是一个 JSON 文件 `progress-<datasetId>.json`，内容与「导出备份」同形状：

```json
{ "app": "word-atlas", "version": 2, "exported": "2026-01-01T00:00:00.000Z", "progress": { "...": "..." } }
```

所以远端文件可以直接当备份导入，反过来导出的备份也可以手工传上去顶替远端。

## 合并规则

两台设备各自离线学过，两边都合法，因此不做「谁后写谁赢」：

| 字段 | 规则 |
|---|---|
| `cards` | 逐词取「最后作答时间」(`last ?? seen`) 更新的一方 |
| `days` | 逐日逐字段取 max（相加会在重复同步时翻倍） |
| `bookmarks` / `mistakes` | 并集去重，上限分别是 20000 / 300 |
| `typing` | 按 `(at, mode)` 去重后按时间排序，保留最近 500 轮 |
| `session` | 永不跨设备（进行中的一轮练习只在发起它的设备上有效） |

细则与单测见 `merge.ts` / `merge.test.ts`。

## 触发时机

- 启动后自动拉一次（需开启「自动同步」）
- 学习产生改动后 debounce 15 秒上传
- 页面可见时每 5 分钟拉取一次
- 页面隐藏 / 关闭时用 `keepalive` 补传未上传的改动
- 「立即同步」手动触发

## 实现边界（为了能跟上游同步）

整块功能只依赖上游三个已导出的 API：`store.get()` / `store.progress()` / `store.subscribe()`
和校验函数 `sanitizeProgress()`；对上游源码的改动**只有 `src/main.tsx` 里的一行
`import "./sync";`**。UI 自己挂 React root，不改任何页面组件，也不动 `app.css`。

摘掉这个功能：删掉 `src/sync/` 目录和那一行 import 即可。
