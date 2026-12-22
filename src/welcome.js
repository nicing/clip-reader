let zh = window.clipHost.locale.startsWith("zh");
function strings() { return zh ? {
  showList: "展开侧栏", hideList: "收起侧栏", readerTitle: "下一篇，慢慢读。", readerDescription: "添加文章链接，或从左侧选择一篇文章。", articles: "文章", url: "文章链接", placeholder: "粘贴文章 URL", add: "添加文章", open: "打开 Clip…",
  empty: "把想读的文章，留在这里。", description: "点击下方添加文章，正文会保存在这台 Mac 上。",
  adding: "正在解析文章…", saved: "文章已添加", duplicate: "这篇文章已在列表中", count: (n) => String(n),
  errors: { INVALID_URL: "请输入有效的 http 或 https 文章链接。", BUSY: "正在解析另一篇文章，请稍后重试。", NO_ARTICLE: "没有找到可阅读的正文。页面可能需要登录、订阅，或依赖动态加载。", NOT_HTML: "这个链接不是网页文章，请换一个链接。", TOO_LARGE: "页面超过 8 MB，暂时无法解析。", TIMEOUT: "解析超时，请检查网络后重试。", NETWORK_ERROR: "无法连接到网页，请检查链接和网络后重试。", REDIRECT: "网页重定向次数过多，请使用文章的最终链接。", HTTP_ERROR: "网站拒绝了请求或文章已不存在。", X_AUTH_REQUIRED: "请在设置 → X 书签中重新连接已登录的 X 账号，再重试添加。", X_ARTICLE_UNAVAILABLE: "无法读取这篇 X 长文的完整正文，请确认文章可访问后重试。", X_RATE_LIMITED: "X 请求过于频繁，请稍后重试。", X_NETWORK_ERROR: "无法连接到 X，请检查网络后重试。", X_API_CHANGED: "X 的文章接口暂不可用，请稍后重试。" },
  failed: "添加失败，请稍后重试。",
} : {
  showList: "Show article list", hideList: "Hide article list", readerTitle: "Your next good read.", readerDescription: "Add a URL, or choose an article from the list.", articles: "Articles", url: "Article URL", placeholder: "Paste an article URL", add: "Add article", open: "Open Clip…",
  empty: "Keep something worth reading.", description: "Add an article below. The full text stays on this Mac.",
  adding: "Parsing article…", saved: "Article added", duplicate: "This article is already in your list", count: (n) => String(n),
  errors: { INVALID_URL: "Enter a valid HTTP or HTTPS article URL.", BUSY: "Another article is being parsed. Try again shortly.", NO_ARTICLE: "No readable article was found. This page may require login, a subscription, or dynamic loading.", NOT_HTML: "This link is not an HTML article.", TOO_LARGE: "This page exceeds the 8 MB limit.", TIMEOUT: "Parsing timed out. Check your connection and try again.", NETWORK_ERROR: "Unable to reach the page. Check the URL and your connection.", REDIRECT: "Too many redirects. Use the article’s final URL.", HTTP_ERROR: "The website refused the request or the article no longer exists.", X_AUTH_REQUIRED: "Reconnect your signed-in X account in Settings → X bookmarks, then try adding again.", X_ARTICLE_UNAVAILABLE: "The complete X Article could not be read. Check that it is accessible and try again.", X_RATE_LIMITED: "X is rate limiting requests. Try again later.", X_NETWORK_ERROR: "Unable to reach X. Check your connection and try again.", X_API_CHANGED: "The X Article endpoint is temporarily unavailable. Try again later." },
  failed: "Unable to add this article. Please try again.",
}; }
let text = strings();
const byId = (id) => document.getElementById(id);
let expanded = localStorage.getItem("clip-sidebar-expanded") !== "false";
let sidebarWidth = Number.parseFloat(localStorage.getItem("clip-sidebar-width")) || 232;
let selectedId = window.clipHost.currentArticle?.id || null;
let hasReader = Boolean(window.clipHost.currentArticle);
let entries = [];
let allEntries = [];
const filters = ["all", "unread", "archive", "favorite"];
let activeFilter = localStorage.getItem("clip-article-filter");
if (!filters.includes(activeFilter)) activeFilter = "all";
let opening = 0;
let commandTimer;
let draggedId;
let dragBefore;
let readerHeading = { visible: false };
let articleShortcutTask = Promise.resolve();
let articleShortcutDeleting = false;
let highlightsOpen = false;
let highlightsLoading = false;
let highlightsData = { items: [], unavailable: 0 };

function syncReaderPaper() {
  const appearance = document.documentElement.dataset.theme;
  const saved = localStorage.getItem("clip-bg");
  const color = localStorage.getItem("clip-reader-paper-appearance") === appearance && /^#[\da-f]{6}$/i.test(saved || "") ? saved : appearance === "dark" ? "#18191C" : "#FFFFFF";
  const dark = color.toUpperCase() === "#18191C";
  const area = byId("reader-area");
  for (const [name, value] of [["--card", color], ["--text", dark ? "#fff" : "#1d1d1f"], ["--secondary", dark ? "#a2a2a7" : "#77777c"]]) {
    if (hasReader && !highlightsOpen) area.style.setProperty(name, value);
    else area.style.removeProperty(name);
  }
}
window.addEventListener("storage", (event) => {
  if (["clip-bg", "clip-reader-paper-appearance"].includes(event.key)) syncReaderPaper();
  if (event.key?.startsWith("clip-highlights-v1:")) void refreshHighlights();
});

function showReaderHeading(value) {
  readerHeading = value;
  byId("reader-header").classList.toggle("is-visible", value.visible);
  byId("reader-header").firstElementChild.setAttribute("aria-hidden", String(!value.visible));
  byId("reader-heading").textContent = value.title || "";
  byId("reader-heading").title = value.title || "";
  byId("reader-author").textContent = value.author || "";
  byId("reader-author").title = value.author || "";
  const date = byId("reader-date");
  date.hidden = !value.timestamp;
  date.dateTime = value.timestamp || "";
  date.textContent = value.timestamp ? new Intl.DateTimeFormat(zh ? "zh-CN" : "en", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value.timestamp)) : "";
  date.title = value.timestamp ? `${value.dateSource === "published" ? (zh ? "发布于" : "Published") : (zh ? "保存于" : "Saved")} ${date.textContent}` : "";
}
window.clipHost.onReaderHeading(showReaderHeading);

function showHighlights(value) {
  highlightsOpen = value;
  byId("highlights-page").hidden = !value;
  byId("highlights").setAttribute("aria-pressed", String(value));
  document.body.classList.toggle("highlights-open", value);
  document.querySelectorAll(".article-button").forEach(button => button.setAttribute("aria-current", String(!value && button.dataset.id === selectedId)));
  syncReaderPaper();
  layoutReader();
}
function drawHighlights() {
  byId("highlights-count").textContent = String(highlightsData.items.length);
  byId("highlights-status").textContent = highlightsData.unavailable ? (zh ? "部分旧高亮暂无法读取，请打开对应文章后重试。" : "Some older highlights could not be read. Open their articles and try again.") : highlightsData.items.length ? "" : (zh ? "还没有高亮内容。在文章中选择句子或段落，即可添加高亮。" : "No highlights yet. Select a sentence or paragraph in an article to highlight it.");
  const rows = highlightsData.items.map(item => {
    const row = document.createElement("li"); row.className = "highlight-item";
    const quote = document.createElement("p"); quote.className = "highlight-quote"; quote.textContent = item.text;
    const article = document.createElement("button"); article.className = "highlight-article"; article.type = "button"; article.textContent = `《${item.title}》`; article.setAttribute("aria-label", `${zh ? "阅读文章" : "Read article"}: ${item.title}`);
    article.addEventListener("click", () => {
      const entry = allEntries.find(entry => entry.id === item.articleId);
      if (entry) { setFilter(entry.archived === true ? "archive" : "all"); void selectArticle(entry, item.target).catch(showError); }
    });
    row.append(quote, article); return row;
  });
  byId("highlight-items").replaceChildren(...rows);
}
async function refreshHighlights() {
  if (!highlightsOpen || highlightsLoading) return;
  highlightsLoading = true;
  byId("highlights-page").setAttribute("aria-busy", "true");
  byId("highlights-status").textContent = zh ? "正在读取高亮…" : "Loading highlights…";
  try { highlightsData = await library("highlights"); drawHighlights(); }
  catch { byId("highlights-status").textContent = zh ? "读取高亮失败，请再次点击“高亮”重试。" : "Unable to load highlights. Click Highlights to retry."; }
  finally { highlightsLoading = false; byId("highlights-page").removeAttribute("aria-busy"); }
}

function localize() {
  text = strings();
  document.documentElement.lang = zh ? "zh-CN" : "en";
  for (const [id, value] of Object.entries({ heading: text.articles, "url-label": text.url, "new-label": text.add, "add-heading": text.add, "cancel-add": zh ? "取消" : "Cancel", add: zh ? "添加" : "Add", "settings-label": zh ? "设置" : "Settings", "reader-empty-title": text.readerTitle, "reader-empty-description": text.readerDescription, open: text.open, "empty-title": text.empty, "empty-description": text.description, "shortcut-heading": zh ? "键盘快捷键" : "Keyboard Shortcuts" })) byId(id).textContent = value;
  byId("article-url").placeholder = text.placeholder;
  byId("highlights-label").textContent = zh ? "高亮" : "Highlights";
  byId("highlights-heading").textContent = zh ? "全部高亮" : "All highlights";
  drawHighlights();
  byId("add").setAttribute("aria-label", text.add);
  byId("add").title = text.add;
  byId("new").title = `${text.add} (⌘N)`;
  byId("articles").setAttribute("aria-label", text.articles);
  byId("filter-label").textContent = zh ? "文章分类" : "Article filter";
  filters.forEach((filter, index) => { byId(`filter-${filter}`).textContent = (zh ? ["全部", "未读", "归档", "收藏"] : ["All", "Unread", "Archive", "Starred"])[index]; });
  byId("article-filters").querySelectorAll("input").forEach(input => { input.checked = input.value === activeFilter; });
  requestAnimationFrame(updateFilterIndicator);
  byId("close-shortcuts").setAttribute("aria-label", zh ? "关闭" : "Close");
  byId("sidebar-resizer").setAttribute("aria-label", zh ? "调整侧栏宽度" : "Resize sidebar");
  byId("shortcut-list").replaceChildren();
  for (const [label, keys] of [[zh ? "展开 / 收起侧栏" : "Toggle sidebar", "⌘ B"], [text.add, "⌘ N"], [zh ? "打开 Clip" : "Open Clip", "⌘ O"], [zh ? "设置" : "Settings", "⌘ ,"], [zh ? "选择文章" : "Select article", "⌘ 1–9"], [zh ? "复制文章（列表聚焦）" : "Duplicate (list focused)", "⌘ D"], [zh ? "收藏 / 取消收藏" : "Favorite / Unfavorite", "S"], [zh ? "归档 / 取消归档" : "Archive / Unarchive", "E"], [zh ? "已读 / 未读" : "Read / Unread", "R"], [zh ? "置顶 / 取消置顶" : "Pin / Unpin", "P"], [zh ? "删除当前文章" : "Delete current article", "⌫"], [zh ? "撤销文章操作" : "Undo article action", "⌘ Z"], [zh ? "查看快捷键" : "Keyboard shortcuts", "/  ?"]]) {
    const name = document.createElement("dt"); name.textContent = label;
    const key = document.createElement("dd"); key.textContent = keys;
    byId("shortcut-list").append(name, key);
  }
  setSidebar(expanded, false);
}
function applyPreferences(value) {
  zh = value.locale.startsWith("zh");
  document.documentElement.dataset.theme = value.dark ? "dark" : "light";
  syncReaderPaper();
  document.body.classList.toggle("reduce-transparency", value.reduceTransparency);
  byId("settings").setAttribute("aria-pressed", String(value.settingsOpen));
  localize();
  showReaderHeading(readerHeading);
}
applyPreferences(window.clipHost.preferences);
window.clipHost.onPreferences((value) => { const previous = zh; applyPreferences(value); if (zh !== previous) drawEntries(); });
document.body.classList.toggle("window-focused", window.clipHost.focused);
window.clipHost.onWindowFocus((focused) => { document.body.classList.toggle("window-focused", focused); if (!focused) commandHeld(false); });

function layoutReader() {
  const rect = byId("reader-viewport").getBoundingClientRect();
  window.clipHost.setReaderBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: !highlightsOpen && !byId("shortcut-help").open && !byId("add-panel").open });
}
new ResizeObserver(layoutReader).observe(byId("reader-viewport"));
function setSidebarWidth(value, persist = true) {
  const gutter = Math.max(24, Number.parseFloat(localStorage.getItem("clip-reader-gutter")) || 24);
  const readerMinimum = Math.max(400, 320 + gutter * 2);
  const maximum = Math.max(232, Math.min(480, Math.floor(innerWidth - 8 - readerMinimum)));
  sidebarWidth = Math.max(180, Math.min(maximum, Math.round(value)));
  document.documentElement.style.setProperty("--sidebar-width", `${sidebarWidth}px`);
  byId("sidebar-resizer").setAttribute("aria-valuemin", "180");
  byId("sidebar-resizer").setAttribute("aria-valuemax", String(maximum));
  byId("sidebar-resizer").setAttribute("aria-valuenow", String(sidebarWidth));
  if (persist) localStorage.setItem("clip-sidebar-width", String(sidebarWidth));
  layoutReader();
}
setSidebarWidth(sidebarWidth, false);
function updateFilterIndicator() {
  const item = byId("article-filters").querySelector("input:checked").parentElement;
  byId("filter-indicator").style.width = `${item.offsetWidth}px`;
  byId("filter-indicator").style.transform = `translateX(${item.offsetLeft}px)`;
}
new ResizeObserver(updateFilterIndicator).observe(byId("article-filters"));
function setFilter(value) {
  if (!filters.includes(value)) return;
  activeFilter = value;
  localStorage.setItem("clip-article-filter", value);
  byId("article-filters").querySelectorAll("input").forEach(input => { input.checked = input.value === value; });
  drawEntries();
  byId("article-scroll").scrollTop = 0;
  updateFilterIndicator();
}
byId("article-filters").addEventListener("change", event => setFilter(event.target.value));
byId("article-filters").addEventListener("keydown", event => {
  if (!["Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const filter = event.key === "Home" ? filters[0] : filters.at(-1);
  setFilter(filter);
  byId("article-filters").querySelector(`input[value="${filter}"]`).focus();
});
window.addEventListener("resize", () => setSidebarWidth(sidebarWidth, false));
const resizer = byId("sidebar-resizer");
let sidebarDrag;
resizer.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  sidebarDrag = { id: event.pointerId, x: event.clientX, width: sidebarWidth };
  resizer.setPointerCapture(event.pointerId);
  document.body.classList.add("resizing-sidebar");
});
resizer.addEventListener("pointermove", (event) => {
  if (sidebarDrag?.id === event.pointerId) setSidebarWidth(sidebarDrag.width + event.clientX - sidebarDrag.x, false);
});
resizer.addEventListener("lostpointercapture", () => {
  if (!sidebarDrag) return;
  sidebarDrag = null;
  document.body.classList.remove("resizing-sidebar");
  localStorage.setItem("clip-sidebar-width", String(sidebarWidth));
});
resizer.addEventListener("pointerup", (event) => {
  if (resizer.hasPointerCapture(event.pointerId)) resizer.releasePointerCapture(event.pointerId);
});
window.addEventListener("blur", () => {
  if (sidebarDrag && resizer.hasPointerCapture(sidebarDrag.id)) resizer.releasePointerCapture(sidebarDrag.id);
});
resizer.addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  setSidebarWidth(sidebarWidth + (event.key === "ArrowLeft" ? -8 : 8));
});
function setSidebar(value, persist = true) {
  expanded = value;
  if (!expanded && !highlightsOpen && byId("sidebar").contains(document.activeElement)) void library("focusReader");
  byId("sidebar").hidden = !expanded;
  byId("sidebar-resizer").hidden = !expanded;
  document.body.classList.toggle("sidebar-open", expanded);
  byId("sidebar-toggle").setAttribute("aria-expanded", String(expanded));
  byId("sidebar-toggle").setAttribute("aria-label", expanded ? text.hideList : text.showList);
  byId("sidebar-toggle").title = `${expanded ? text.hideList : text.showList} (⌘B)`;
  if (persist) localStorage.setItem("clip-sidebar-expanded", String(expanded));
  requestAnimationFrame(layoutReader);
}
function showAdd() {
  setSidebar(true);
  if (!byId("add-panel").open) {
    if (!byId("add").disabled) status("");
    byId("add-panel").showModal();
  }
  layoutReader();
  byId("article-url").focus();
}
byId("cancel-add").addEventListener("click", () => byId("add-panel").close());
byId("sidebar-toggle").addEventListener("click", () => setSidebar(!expanded));
byId("new").addEventListener("click", showAdd);
byId("settings").addEventListener("click", () => library("settings").catch(showError));
byId("highlights").addEventListener("click", () => { showHighlights(true); void refreshHighlights(); });
byId("open").addEventListener("click", () => window.clipHost.open());
window.clipHost.onToggleLibrary(() => setSidebar(!expanded));
window.clipHost.onShowLibrary(showAdd);

function commandHeld(held) {
  clearTimeout(commandTimer);
  if (held) commandTimer = setTimeout(() => document.body.classList.add("command-hints"), 200);
  else document.body.classList.remove("command-hints");
}
window.clipHost.onCommandHeld(commandHeld);
window.addEventListener("blur", () => commandHeld(false));
window.clipHost.onSelectIndex((index) => {
  const entry = index === 8 && entries.length >= 9 ? entries.at(-1) : index < 8 ? entries[index] : null;
  if (entry) selectArticle(entry).catch(showError);
});
function showShortcuts() {
  if (byId("shortcut-help").open) byId("shortcut-help").close();
  else byId("shortcut-help").showModal();
  layoutReader();
}
window.clipHost.onShortcutHelp(showShortcuts);
window.clipHost.onArticleShortcut(key => {
  if (highlightsOpen || articleShortcutDeleting || document.querySelector("dialog[open]")) return;
  const id = selectedId;
  if (!id) return;
  const operation = { s: "favorite", e: "archive", r: "read", p: "pin", Backspace: "delete" }[key];
  if (!operation) return;
  if (operation === "delete") articleShortcutDeleting = true;
  articleShortcutTask = articleShortcutTask.then(async () => {
    if (document.querySelector("dialog[open]")) return;
    const entry = (await library("list")).find(entry => entry.id === id);
    if (!entry) return;
    const field = { favorite: "favorite", archive: "archived", read: "read" }[operation];
    await action(operation, field ? { id: entry.id, value: entry[field] !== true } : entry.id);
  }).catch(showError).finally(() => { if (operation === "delete") articleShortcutDeleting = false; });
});
window.clipHost.onUndo(() => {
  if (document.querySelector("dialog[open]")) return;
  articleShortcutTask = articleShortcutTask.then(() => action("undo")).catch(showError);
});
byId("close-shortcuts").addEventListener("click", () => byId("shortcut-help").close());
for (const id of ["shortcut-help", "add-panel"]) {
  byId(id).addEventListener("close", () => { layoutReader(); if (hasReader && !highlightsOpen && !byId("shortcut-help").open && !byId("add-panel").open) void library("focusReader"); });
  byId(id).addEventListener("click", (event) => { if (event.target === byId(id)) { const b = event.target.getBoundingClientRect(); if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom) event.target.close(); } });
}

function markSelected(article) {
  if (article.cancelled) return;
  selectedId = article.id;
  hasReader = true;
  showHighlights(false);
  syncReaderPaper();
  byId("reader-empty").hidden = true;
  document.querySelectorAll(".article-button").forEach((button) => button.setAttribute("aria-current", String(button.dataset.id === selectedId)));
}
window.clipHost.onReaderOpened(markSelected);
window.clipHost.onReaderCleared(() => { hasReader = false; selectedId = null; byId("reader-empty").hidden = false; syncReaderPaper(); showReaderHeading({ visible: false }); });
if (window.clipHost.currentArticle) markSelected(window.clipHost.currentArticle);
async function selectArticle(entry, target) {
  const version = ++opening;
  markSelected(entry);
  const article = await library(target ? "openHighlight" : "open", target ? { id: entry.id, target } : entry.id);
  if (version !== opening || article.cancelled) return;
  if (article.error) throw new Error(article.error);
  markSelected(article);
}
function status(message, error = false) {
  byId("status").textContent = message;
  byId("status").classList.toggle("error", error);
}
function showError(error) {
  showAdd();
  const detail = error.code === "HTTP_ERROR" ? ` (${error.message})` : "";
  status((text.errors[error.code] || text.failed) + detail, true);
}
async function library(operation, value) {
  const result = await window.clipHost.library[operation](value);
  if (result.error) throw Object.assign(new Error(result.error), { code: result.code });
  return result.value;
}
async function action(operation, id) {
  if (!operation) return;
  const result = await library(operation, id);
  if (result?.cancelled) return;
  if (operation === "undo" && !result) return;
  await render();
  if (operation === "undo" && result.kind === "delete" && !entries.some(entry => entry.id === result.entry.id)) setFilter(result.entry.archived === true ? "archive" : "all");
  if (operation === "delete") {
    if (entries.length) await selectArticle(entries[0]);
    else { hasReader = false; selectedId = null; byId("reader-empty").hidden = false; syncReaderPaper(); }
  } else if (operation === "duplicate") await selectArticle(result);
}
const pinSVG = '<svg class="pin" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M5 1h6v1l-1 1v4l2 2v1H8.6v5l-.6 1-.6-1v-5H4V9l2-2V3L5 2z"/></svg>';
function updateArticleTimes() {
  const locale = zh ? "zh-CN" : "en";
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "always" });
  const absolute = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  for (const time of document.querySelectorAll(".article-added")) {
    const timestamp = Date.parse(time.dateTime);
    time.hidden = !Number.isFinite(timestamp);
    if (time.hidden) continue;
    const seconds = Math.max(0, (Date.now() - timestamp) / 1000);
    const [unit, duration] = seconds < 3600 ? ["minute", 60] : seconds < 86400 ? ["hour", 3600] : seconds < 2592000 ? ["day", 86400] : seconds < 31536000 ? ["month", 2592000] : ["year", 31536000];
    time.textContent = seconds < 60 ? (zh ? "刚刚" : "Just now") : relative.format(-Math.floor(seconds / duration), unit);
    time.title = `${zh ? "添加于" : "Added"} ${absolute.format(new Date(timestamp))}`;
  }
}
setInterval(updateArticleTimes, 60000);
function drawEntries() {
  const scrollTop = byId("article-scroll").scrollTop;
  const focusedId = document.activeElement?.closest(".article-button")?.dataset.id;
  const focusedIndex = entries.findIndex(entry => entry.id === focusedId);
  entries = allEntries.filter(entry => activeFilter === "archive" ? entry.archived === true : activeFilter === "favorite" ? entry.favorite === true : entry.archived !== true && (activeFilter !== "unread" || entry.read !== true));
  byId("articles").replaceChildren();
  byId("count").textContent = text.count(entries.length);
  byId("count").setAttribute("aria-label", zh ? `${entries.length} 篇文章` : `${entries.length} articles`);
  const emptyCopy = zh ? { unread: ["暂时没有未读文章。", "新添加的文章会出现在这里。"], archive: ["还没有归档文章。", "在文章右键菜单中选择归档。"], favorite: ["还没有收藏文章。", "在文章右键菜单中选择收藏。"] } : { unread: ["You're all caught up.", "New articles appear here."], archive: ["No archived articles yet.", "Archive an article from its context menu."], favorite: ["No favorites yet.", "Favorite an article from its context menu."] };
  byId("empty-title").textContent = emptyCopy[activeFilter]?.[0] || text.empty;
  byId("empty-description").textContent = emptyCopy[activeFilter]?.[1] || text.description;
  byId("empty").hidden = entries.length > 0;
  entries.forEach((entry, index) => {
    const row = document.createElement("li"); row.className = "article"; row.draggable = true; row.dataset.id = entry.id;
    const button = document.createElement("button"); button.className = "article-button"; button.type = "button"; button.dataset.id = entry.id;
    button.setAttribute("aria-current", String(!highlightsOpen && entry.id === selectedId)); button.title = entry.title;
    button.setAttribute("aria-busy", String(Boolean(entry.translationPending)));
    if (entry.translationError) button.title += zh ? "\n自动翻译失败，暂时显示原文。" : "\nAutomatic translation failed. Showing the original.";
    const metadata = document.createElement("span"); metadata.className = "article-meta";
    const author = document.createElement("span"); author.className = "article-author"; author.textContent = entry.author || entry.siteName || (zh ? "未知作者" : "Unknown author"); author.title = author.textContent; metadata.append(author);
    if (entry.pinned) metadata.insertAdjacentHTML("beforeend", pinSVG);
    const added = document.createElement("time"); added.className = "article-added"; added.dateTime = entry.savedAt; metadata.append(added); button.append(metadata);
    const title = document.createElement("span"); title.className = "article-title"; title.textContent = entry.title; button.append(title);
    if (index < 8 || index === entries.length - 1 && entries.length >= 9) {
      const badge = document.createElement("span"); badge.className = "key-badge"; badge.setAttribute("aria-hidden", "true"); badge.textContent = index < 8 ? String(index + 1) : "9"; button.append(badge);
    }
    button.addEventListener("click", () => selectArticle(entry).catch(showError));
    button.addEventListener("contextmenu", async (event) => {
      event.preventDefault(); button.focus();
      try { const choice = await library("context", entry.id); await action(choice?.operation || choice, choice?.value || entry.id); } catch (error) { showError(error); }
    });
    row.addEventListener("dragstart", (event) => { draggedId = entry.id; event.dataTransfer.setData("application/x-clip-reader-article", entry.id); event.dataTransfer.effectAllowed = "move"; row.classList.add("dragging"); });
    row.addEventListener("dragover", (event) => {
      if (!draggedId || !event.dataTransfer.types.includes("application/x-clip-reader-article")) return;
      event.preventDefault(); event.stopPropagation(); clearDrop();
      const bounds = row.getBoundingClientRect();
      const after = event.clientY > bounds.top + bounds.height / 2;
      dragBefore = after ? entries[index + 1]?.id || null : entry.id;
      row.classList.add(after ? "drop-after" : "drop-before");
    });
    row.addEventListener("dragend", () => { draggedId = null; clearDrop(); row.classList.remove("dragging"); });
    row.append(button); byId("articles").append(row);
  });
  updateArticleTimes();
  byId("article-scroll").scrollTop = scrollTop;
  if (focusedId) {
    const target = [...document.querySelectorAll(".article-button")].find(button => button.dataset.id === focusedId) || byId("articles").children[Math.min(focusedIndex, entries.length - 1)]?.querySelector("button") || byId("article-filters").querySelector("input:checked");
    target.focus({ preventScroll: true });
  }
}
async function render() { allEntries = await library("list"); drawEntries(); return entries; }
function clearDrop() { document.querySelectorAll(".drop-before,.drop-after").forEach((row) => row.classList.remove("drop-before", "drop-after")); }
byId("article-scroll").addEventListener("dragover", (event) => {
  if (!draggedId || !event.dataTransfer.types.includes("application/x-clip-reader-article")) return;
  event.preventDefault(); clearDrop(); dragBefore = null; byId("articles").lastElementChild?.classList.add("drop-after");
});
byId("article-scroll").addEventListener("drop", async (event) => {
  if (!draggedId || event.dataTransfer.getData("application/x-clip-reader-article") !== draggedId) return;
  event.preventDefault(); const id = draggedId; draggedId = null; clearDrop();
  try { await library("move", { id, beforeId: dragBefore }); await render(); } catch (error) { showError(error); }
});
byId("articles").addEventListener("keydown", (event) => {
  const button = event.target.closest(".article-button");
  if (!button) return;
  const index = entries.findIndex((entry) => entry.id === button.dataset.id);
  if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
    event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? entries.length - 1 : Math.max(0, Math.min(entries.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
    const target = byId("articles").children[next]?.querySelector("button"); target?.focus(); if (entries[next]) selectArticle(entries[next]).catch(showError);
  } else if (event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "d" || !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key === "Delete") {
    event.preventDefault(); action(event.metaKey ? "duplicate" : "delete", button.dataset.id).catch(showError);
  }
});
byId("add-form").addEventListener("submit", async (event) => {
  event.preventDefault(); byId("add").disabled = true; byId("article-url").disabled = true; byId("add-form").setAttribute("aria-busy", "true"); status(text.adding);
  try {
    const { entry, duplicate } = await library("add", byId("article-url").value);
    setFilter(entry.archived === true ? "archive" : "all");
    await render(); byId("article-url").value = ""; status(duplicate ? text.duplicate : text.saved);
    byId("add-panel").close();
    void selectArticle(entry).catch(showError);
    [...document.querySelectorAll(".article-button")].find((button) => button.dataset.id === entry.id)?.scrollIntoView({ block: "nearest" });
  } catch (error) { showError(error); }
  finally { byId("add").disabled = false; byId("article-url").disabled = false; byId("add-form").removeAttribute("aria-busy"); }
});
window.clipHost.onLibraryChanged(() => { void render().catch(showError); void refreshHighlights(); });
window.addEventListener("online", () => library("retryTranslation").catch(() => {}));
render().then(async (items) => { if (!hasReader && items.length) await selectArticle(items[0]); }).catch(showError);
