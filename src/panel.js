const byId = (id) => document.getElementById(id);
const panel = window.clipHost.panel;
let updateState;
document.body.classList.toggle("settings-page", panel.kind === "settings");
function apply(value) {
  const zh = value.locale.startsWith("zh");
  document.documentElement.lang = zh ? "zh-CN" : "en";
  document.documentElement.dataset.theme = value.dark ? "dark" : "light";
  byId("panel-heading").textContent = panel.kind === "settings" ? (zh ? "设置" : "Settings") : (zh ? "编辑标题" : "Edit Title");
  byId("appearance-label").textContent = zh ? "外观" : "Appearance";
  byId("appearance-description").textContent = zh ? "选择浅色或深色外观。" : "Choose light or dark appearance.";
  byId("language-label").textContent = zh ? "App 语言" : "App Language";
  byId("language-description").textContent = zh ? "更改后立即应用到所有窗口。" : "Apply immediately to all windows.";
  byId("general-heading").textContent = zh ? "通用" : "General";
  updateState = value.updates || { status: "disabled", currentVersion: "" };
  byId("updates-heading").textContent = zh ? "软件更新" : "Software Update";
  byId("updates-version").textContent = `Clip Reader ${updateState.currentVersion}`;
  const updateMessages = zh ? {
    idle: "启动后自动检查更新。", disabled: "开发模式下不检查更新。", checking: "正在检查更新…", current: "已是最新版本。",
    available: `新版本 ${updateState.version} 可用。`, downloading: `正在下载 ${updateState.version} · ${Math.floor(updateState.percent)}%`,
    downloaded: `版本 ${updateState.version} 已下载，重启后安装。`, installing: "正在准备重启…",
    error: updateState.error === "UPDATE_INVALID" ? "更新包校验失败，未安装。请重新检查更新。" : "更新失败，请检查网络后重试。",
  } : {
    idle: "Automatically checks after launch.", disabled: "Updates are disabled in development.", checking: "Checking for updates…", current: "You're up to date.",
    available: `Version ${updateState.version} is available.`, downloading: `Downloading ${updateState.version} · ${Math.floor(updateState.percent)}%`,
    downloaded: `Version ${updateState.version} is ready to install.`, installing: "Preparing to restart…",
    error: updateState.error === "UPDATE_INVALID" ? "Update verification failed. Check again to retry." : "Update failed. Check your connection and retry.",
  };
  byId("updates-status").textContent = updateMessages[updateState.status] || "";
  byId("update-action").textContent = updateState.status === "available" ? (zh ? "下载更新" : "Download Update") : updateState.status === "downloaded" ? (zh ? "重启并安装" : "Restart & Install") : (zh ? "检查更新" : "Check for Updates");
  byId("update-action").disabled = ["disabled", "checking", "downloading", "installing"].includes(updateState.status);
  byId("x-sync-heading").textContent = zh ? "X 书签" : "X Bookmarks";
  byId("x-sync-label").textContent = zh ? "自动同步长文章" : "Sync Articles Automatically";
  const sync = value.xSync || {};
  const errors = zh ? { X_AUTH_REQUIRED: "请在浏览器登录 X 后重试。", X_ACCOUNT_UNAVAILABLE: "无法确认当前账号，请重新登录 X 后重试。", X_RATE_LIMITED: "X 请求过于频繁，请稍后再试。", X_API_CHANGED: "X 接口暂不可用，请稍后重试。", X_NETWORK_ERROR: "连接 X 失败，请检查网络。", X_PARTIAL_IMPORT: "部分文章未能导入，下次会重试。" } : { X_AUTH_REQUIRED: "Sign into X in your browser and retry.", X_ACCOUNT_UNAVAILABLE: "Unable to confirm the account. Sign into X again.", X_RATE_LIMITED: "X rate limit reached. Try again later.", X_API_CHANGED: "X is temporarily unavailable. Try later.", X_NETWORK_ERROR: "Unable to connect to X. Check your network.", X_PARTIAL_IMPORT: "Some articles will be retried next time." };
  byId("x-sync-account").textContent = sync.checkingAccount ? (zh ? "正在读取账号…" : "Checking account…") : sync.username ? `${sync.accountVerified ? (zh ? "当前账号" : "Current account") : (zh ? "上次连接" : "Last connected")}: @${sync.username}` : (zh ? "尚未连接 X 账号" : "No X account connected");
  byId("x-sync-account").title = sync.browserName || "";
  const message = sync.running ? (zh ? `正在同步，新增 ${sync.imported} 篇…` : `Syncing, ${sync.imported} added…`) : errors[sync.error] || (sync.lastSuccessAt ? (zh ? `上次新增 ${sync.lastImported} 篇 · 每 30 分钟同步` : `${sync.lastImported} added last time · Every 30 min`) : (zh ? "仅导入 Article，跳过普通推文。" : "Articles only; regular posts are skipped."));
  byId("x-sync-status").textContent = message;
  byId("x-sync-status").title = message + (sync.browserName ? ` (${sync.browserName})` : "") + (sync.lastSuccessAt ? ` · ${new Date(sync.lastSuccessAt).toLocaleString()}` : "");
  byId("x-sync-enabled").checked = Boolean(sync.enabled);
  byId("x-sync-now").textContent = sync.running ? (zh ? "正在同步…" : "Syncing…") : sync.enabled ? (zh ? "立即同步" : "Sync Now") : (zh ? "连接并同步" : "Connect & Sync");
  byId("x-sync-now").disabled = Boolean(sync.running || sync.checkingAccount);
  ["system", "light", "dark"].forEach((name, index) => { byId(`appearance-${name}`).textContent = (zh ? ["跟随系统", "浅色", "深色"] : ["System", "Light", "Dark"])[index]; });
  byId("language").options[0].textContent = zh ? "跟随系统" : "System";
  byId("appearance").querySelectorAll("input").forEach((input) => { input.checked = input.value === value.appearance; });
  byId("language").value = value.language;
  for (const id of ["shortcuts-group-heading", "shortcuts-label", "settings-shortcuts-heading"]) byId(id).textContent = zh ? "快捷键" : "Keyboard Shortcuts";
  byId("shortcuts-description").textContent = zh ? "按 / 或 ? 查看快捷键。" : "Press / or ? to view shortcuts.";
  byId("open-shortcuts").textContent = zh ? "查看快捷键" : "View Shortcuts";
  byId("close-settings-shortcuts").setAttribute("aria-label", zh ? "关闭" : "Close");
  byId("settings-shortcut-list").replaceChildren();
  for (const [label, keys] of [[zh ? "展开 / 收起侧栏" : "Toggle sidebar", "⌘ B"], [zh ? "添加文章" : "Add article", "⌘ N"], [zh ? "打开 Clip" : "Open Clip", "⌘ O"], [zh ? "设置" : "Settings", "⌘ ,"], [zh ? "选择文章" : "Select article", "⌘ 1–9"], [zh ? "复制文章（列表聚焦）" : "Duplicate (list focused)", "⌘ D"], [zh ? "收藏 / 取消收藏" : "Favorite / Unfavorite", "S"], [zh ? "归档 / 取消归档" : "Archive / Unarchive", "E"], [zh ? "已读 / 未读" : "Read / Unread", "R"], [zh ? "置顶 / 取消置顶" : "Pin / Unpin", "P"], [zh ? "删除当前文章" : "Delete current article", "⌫"], [zh ? "撤销文章操作" : "Undo article action", "⌘ Z"], [zh ? "查看快捷键" : "Keyboard shortcuts", "/  ?"]]) {
    const name = document.createElement("dt"); name.textContent = label;
    const key = document.createElement("dd"); key.textContent = keys;
    byId("settings-shortcut-list").append(name, key);
  }
  byId("title-label").textContent = zh ? "文章标题" : "Article title";
  byId("cancel").textContent = zh ? "取消" : "Cancel";
  byId("save").textContent = zh ? "保存" : "Save";
}
apply(window.clipHost.preferences);
window.clipHost.onPreferences(apply);
byId(panel.kind === "settings" ? "preferences" : "rename-form").hidden = false;
if (panel.kind === "edit") { byId("article-title").value = panel.article.title; byId("article-title").focus(); byId("article-title").select(); }
async function action(operation, value) {
  const result = await window.clipHost.panelAction(operation, value);
  if (result.error) byId("panel-error").textContent = result.error;
}
for (const id of ["appearance", "language"]) byId(id).addEventListener("change", () => action("preferences", { appearance: byId("appearance").querySelector("input:checked").value, language: byId("language").value }));
byId("x-sync-now").addEventListener("click", () => action("xSync", "sync"));
byId("x-sync-enabled").addEventListener("change", event => action("xSync", event.target.checked));
byId("open-shortcuts").addEventListener("click", () => byId("settings-shortcuts").showModal());
byId("close-settings-shortcuts").addEventListener("click", () => byId("settings-shortcuts").close());
byId("rename-form").addEventListener("submit", (event) => { event.preventDefault(); void action("rename", byId("article-title").value); });
byId("cancel").addEventListener("click", () => action("close"));
byId("update-action").addEventListener("click", async () => {
  const result = await window.clipHost.update(updateState.status === "available" ? "download" : updateState.status === "downloaded" ? "install" : "check");
  if (result.error) byId("panel-error").textContent = result.error;
});
document.addEventListener("keydown", (event) => {
  if (byId("settings-shortcuts").open) return;
  if (event.key === "Escape") void action("close");
  if (panel.kind === "settings" && !event.target.closest('input,select,textarea') && ["/", "?"].includes(event.key)) { event.preventDefault(); byId("settings-shortcuts").showModal(); }
});
