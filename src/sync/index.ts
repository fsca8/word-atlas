/**
 * 云端同步（PFM WebDAV）—— 入口
 *
 * 上游只多这一行：`import "./sync";`（见 src/main.tsx）。
 * 这里做两件事：启动同步引擎、挂载自带的设置界面。
 * 想彻底摘掉这个功能，删掉整个 `src/sync/` 目录 + 那一行 import 即可，
 * 上游代码保持原样，`git rebase` 不会有冲突。
 */
import { syncEngine } from "./engine";
import { mountSyncUI } from "./ui";

syncEngine.start();

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => mountSyncUI());
  else mountSyncUI();
}
