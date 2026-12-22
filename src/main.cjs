const { app, BrowserWindow, WebContentsView, Menu, dialog, ipcMain, protocol, net, shell, session, clipboard, nativeTheme, webContents } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { openDocument, inside } = require("./document.cjs");
const { startBridge } = require("./bridge.cjs");
const { ArticleLibrary } = require("./library.cjs");
const { captureArticle } = require("./capture.cjs");
const readerFonts = require("./fonts.json");
const articleStateFields = { read: "read", archive: "archived", favorite: "favorite" };
const { translationLanguage } = require("./translation-cache.cjs");
const { XArticleSync } = require("./x-article-sync.cjs");
const { extractXArticle } = require("./x-article-content.cjs");
const xRequest = require("./x-request.cjs");
const { UpdateController } = require("./updates.cjs");

protocol.registerSchemesAsPrivileged([
  { scheme: "clip-reader", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: "clip-media", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const resources = path.resolve(__dirname, "../generated");
const windows = new Map();
const hosts = new Map();
const media = new Map();
const queuedFiles = [];
let bridge;
let locale;
let library;
let xArticleSync;
let updates;
let captureController;
let libraryMutationTask = Promise.resolve();
const highlightSnapshotViews = new Set();
let quitting = false;
let readyToQuit = false;
let preferences = { appearance: "system", language: "system" };
let settingsWindow;
const panels = new Map();
const titleQueue = [];
const titleJobs = new Map();
let activeTitleJobs = 0;

function translationContext(filename) {
  const directory = inside(library.directory, filename)
    ? path.join(path.dirname(filename), "translations")
    : path.join(app.getPath("userData"), "translations", crypto.createHash("sha256").update(filename).digest("hex"));
  try { return bridge.document(filename, directory); }
  catch { return { origin: bridge.origin, cache: null }; }
}
function retryFailedTitles() {
  for (const [key, status] of titleJobs) if (!["pending", "completed"].includes(status)) titleJobs.delete(key);
}
function notifyLibraryChanged() {
  for (const state of windows.values()) if (!state.window.isDestroyed()) state.window.webContents.send("reader:library-changed");
}
async function listHighlights(window) {
  const readRecords = () => window.webContents.executeJavaScript(`Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith("clip-highlights-v1:")))`);
  const records = await readRecords();
  let result = library.highlights(records, localizedEntries());
  for (const missing of result.missing) {
    if (quitting || window.isDestroyed()) break;
    let view;
    try {
      const document = openDocument(library.filename(missing.articleId));
      const base = `clip-highlights-v1:${document.filename}`;
      const suffix = missing.key.slice(base.length);
      const context = suffix.match(/^:translation:([a-f\d]{64}):([a-zA-Z-]{2,20}):(translation-only|immersive)$/);
      if (suffix && (!context || context[1] !== crypto.createHash("sha256").update(document.raw).digest("hex"))) continue;
      view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
      highlightSnapshotViews.add(view);
      const contents = view.webContents;
      contents.setAudioMuted(true); contents.setBackgroundThrottling(false);
      const host = { window, kind: "highlight-snapshot", document, mediaIds: new Map(), localeFiles: new Set(["en", "zh_CN", "zh_TW", "ja_JP", "ko_KR"].map(name => path.join(resources, "_locales", `${name}.json`))), highlightSnapshot: { key: missing.key, expected: records[missing.key], language: context?.[2], style: context?.[3] } };
      const contentsId = contents.id;
      hosts.set(contentsId, host);
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("will-navigate", event => event.preventDefault());
      contents.once("destroyed", () => { clearMedia(host); hosts.delete(contentsId); });
      await contents.loadURL(`clip-reader://app/viewer/clip.html?${new URLSearchParams({ path: document.filename, locale, highlightSnapshot: "1" })}`);
      for (let attempt = 0; attempt < 200 && !quitting && !contents.isDestroyed(); attempt++) {
        if (await contents.executeJavaScript("window.__clipHighlightSnapshotReady === true")) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    } catch { /* Keep the other saved highlights available if one context fails. */ }
    finally { if (view) { highlightSnapshotViews.delete(view); if (!view.webContents.isDestroyed()) view.webContents.close(); } }
  }
  result = library.highlights(await readRecords(), localizedEntries());
  return { items: result.items, unavailable: result.missing.length };
}
async function translateNextTitle() {
  if (activeTitleJobs >= 2 || !titleQueue.length || quitting) return;
  const job = titleQueue.shift();
  activeTitleJobs += 1;
  try {
    const entry = library.entry(job.id);
    if (entry.title !== job.title || translationLanguage(locale) !== job.language) { titleJobs.delete(job.key); return; }
    const cache = translationContext(library.filename(job.id)).cache;
    if (!cache) throw new Error("Translation storage is unavailable.");
    await cache.translateTitle(job.title, job.language);
    titleJobs.set(job.key, "completed");
  } catch (error) { titleJobs.set(job.key, error.message); }
  finally { activeTitleJobs -= 1; if (!quitting) notifyLibraryChanged(); void translateNextTitle(); }
}
function localizedEntries() {
  const language = translationLanguage(locale);
  return library.list().map((entry) => {
    const cache = translationContext(library.filename(entry.id)).cache;
    const title = cache?.cachedTitle(entry.title, language);
    const key = JSON.stringify([entry.id, entry.title, language]);
    if (!title && titleJobs.get(key) === "completed") titleJobs.delete(key);
    if (!title && !titleJobs.has(key)) {
      titleJobs.set(key, "pending"); titleQueue.push({ id: entry.id, title: entry.title, language, key });
      void translateNextTitle();
    }
    const status = titleJobs.get(key);
    return { ...entry, title: title || entry.title, originalTitle: entry.title, translationPending: !title && status === "pending", translationError: !title && status !== "pending" && status !== "completed" ? status : "" };
  });
}

function appearanceState() {
  return { ...preferences, dark: nativeTheme.shouldUseDarkColors, reduceTransparency: nativeTheme.prefersReducedTransparency, settingsOpen: Boolean(settingsWindow && !settingsWindow.isDestroyed() && panels.get(settingsWindow.id)?.shown), locale, translationLanguage: translationLanguage(locale), xSync: xArticleSync?.status(), updates: updates?.status() };
}

function broadcastPreferences() {
  for (const host of hosts.values()) {
    if (host.window.isDestroyed()) continue;
    const contents = host.kind === "reader" ? windows.get(host.window.id)?.readerView.webContents : host.window.webContents;
    if (contents && !contents.isDestroyed()) contents.send("reader:preferences", appearanceState());
  }
  for (const { window } of windows.values()) window.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#272729" : "#F5F5F7");
  for (const [id, panel] of panels) {
    const window = BrowserWindow.fromId(id);
    window.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#272729" : "#F5F5F7");
    window.setTitle(panel.kind === "settings" ? (locale.startsWith("zh") ? "设置" : "Settings") : (locale.startsWith("zh") ? "编辑标题" : "Edit Title"));
  }
}

function mediaURL(state, candidate) {
  const filename = state.document?.allowedMedia(candidate);
  if (!filename) return "";
  const root = state.document.roots.find((directory) => inside(directory, filename));
  let id = state.mediaIds.get(root);
  if (!id) {
    id = crypto.randomUUID();
    state.mediaIds.set(root, id);
    media.set(id, { root, state });
  }
  const relative = path.relative(root, filename).split(path.sep).map(encodeURIComponent).join("/");
  return `clip-media://${id}/${relative}`;
}

function validSender(event) {
  return hosts.has(event.sender.id) && event.senderFrame === event.sender.mainFrame && event.senderFrame.url.startsWith("clip-reader://app/");
}

function undoFocused(window, contents = webContents.getFocusedWebContents()) {
  if (!contents) { window ||= [...windows.values()][0]?.window; contents = window?.webContents; }
  if (!contents || contents.isDestroyed()) return;
  const host = hosts.get(contents.id);
  window = host?.window || window;
  if (!host || host.kind === "panel") { contents.undo(); return; }
  void contents.executeJavaScript(`(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; return Boolean(document.querySelector('dialog[open]') || node?.isContentEditable || node?.closest?.('input,textarea,select,iframe,[role="textbox"]')); })()`).then(editing => {
    if (contents.isDestroyed() || window?.isDestroyed()) return;
    if (editing) contents.undo(); else window.webContents.send("reader:undo");
  }).catch(() => { if (window && !window.isDestroyed() && host.kind === "reader" && !host.document) window.webContents.send("reader:undo"); });
}

ipcMain.on("reader:host", (event, operation, ...args) => {
  try {
    if (!validSender(event)) throw new Error("Untrusted Reader request.");
    const state = hosts.get(event.sender.id);
    const document = state.document;
    let value;
    if (operation === "bootstrap") {
      if (state.kind === "library") retryFailedTitles();
      const current = windows.get(state.window.id)?.readerHost.document;
      const currentArticle = current ? { title: current.data.title || "Clip Reader", id: path.dirname(current.filename).startsWith(library.directory + path.sep) ? path.basename(path.dirname(current.filename)) : null } : null;
      value = { currentArticle, locale, translationLanguage: translationLanguage(locale), documentVersion: document ? crypto.createHash("sha256").update(document.raw).digest("hex") : "", preferences: appearanceState(), focused: state.window.isFocused(), panel: panels.get(state.window.id) || null, readerFonts: readerFonts.map((font) => ({ value: font.family, label: font.label })), port: bridge.port, bridgeOrigin: document ? translationContext(document.filename).origin : bridge.origin, viewerPath: path.join(resources, "viewer/clip.html") };
      if (state.highlightSnapshot) value.highlightSnapshot = state.highlightSnapshot;
    } else if (operation === "read") {
      const filename = args[0];
      if (document && filename === document.filename) {
        state.document = openDocument(filename);
        clearMedia(state);
        if (state.kind === "reader") state.window.setTitle(state.document.data.title || "Clip Reader");
        value = state.document.raw;
      }
      else if (state.localeFiles.has(filename)) value = fs.readFileSync(filename, "utf8");
      else throw new Error("This file is outside the Reader document.");
    } else if (operation === "writeHighlights" && document) {
      if (state.kind !== "reader") throw new Error("Untrusted highlights write.");
      document.writeHighlights(args[0], args[1]);
      notifyLibraryChanged();
    } else if (operation === "path" && ["dirname", "resolve", "join"].includes(args[0])) {
      value = path[args[0]](...args.slice(1));
    } else if (operation === "fileURLToPath") {
      value = fileURLToPath(args[0]);
    } else if (operation === "mediaURL") {
      value = mediaURL(state, args[0]);
    } else if (operation === "getItem" && document) {
      const item = document.getItem(args[0]);
      value = item ? { ...item, fileURL: mediaURL(state, item.filePath) } : null;
    } else if (operation === "copy" && document && typeof args[0] === "string" && args[0].length <= 32 * 1024 * 1024) {
      clipboard.writeText(args[0]);
    } else throw new Error("Unknown Reader operation.");
    event.returnValue = { value };
  } catch (error) { event.returnValue = { error: error.message }; }
});
ipcMain.on("reader:open", (event) => { if (validSender(event)) void chooseFile(BrowserWindow.fromWebContents(event.sender)); });
ipcMain.on("reader:shortcut-help", (event) => {
  if (!validSender(event)) return;
  const host = hosts.get(event.sender.id);
  if (!["reader", "library"].includes(host.kind)) return;
  host.window.webContents.send("reader:shortcut-help");
  host.window.webContents.focus();
});
ipcMain.on("reader:toggle-sidebar", (event) => {
  if (!validSender(event)) return;
  const host = hosts.get(event.sender.id);
  if (host.kind === "reader" && host.document) host.window.webContents.send("reader:toggle-library");
});
ipcMain.on("reader:command-held", (event, held) => {
  if (!validSender(event) || typeof held !== "boolean") return;
  const host = hosts.get(event.sender.id);
  if (["reader", "library"].includes(host.kind)) host.window.webContents.send("reader:command-held", held);
});
ipcMain.on("reader:article-shortcut", (event, key) => {
  if (!validSender(event) || !["s", "e", "r", "p", "Backspace"].includes(key)) return;
  const host = hosts.get(event.sender.id);
  if (["reader", "library"].includes(host.kind)) host.window.webContents.send("reader:article-shortcut", key);
});
ipcMain.on("reader:layout", (event, bounds) => {
  if (!validSender(event)) return;
  const host = hosts.get(event.sender.id);
  if (host.kind !== "library" || !bounds || !["x", "y", "width", "height"].every((key) => Number.isFinite(bounds[key]))) return;
  const state = windows.get(host.window.id);
  const [width, height] = host.window.getContentSize();
  const zoom = event.sender.getZoomFactor();
  const x = Math.max(0, Math.min(width, Math.round(bounds.x * zoom)));
  const y = Math.max(0, Math.min(height, Math.round(bounds.y * zoom)));
  const rectangle = { x, y, width: Math.max(0, Math.min(width - x, Math.round(bounds.width * zoom))), height: Math.max(0, Math.min(height - y, Math.round(bounds.height * zoom))) };
  state.readerBounds = rectangle;
  state.readerVisible = bounds.visible === true && rectangle.width >= 300 && rectangle.height > 0;
  updateReaderBounds(state);
});
ipcMain.on("reader:heading", (event, heading) => {
  if (typeof heading === "boolean") heading = { visible: heading };
  if (!validSender(event) || typeof heading?.visible !== "boolean") return;
  const host = hosts.get(event.sender.id);
  if (host.kind !== "reader" || !host.document) return;
  const data = host.document.data;
  const id = path.basename(path.dirname(host.document.filename));
  const savedAt = inside(library.directory, host.document.filename) ? library.list().find((entry) => entry.id === id)?.savedAt : undefined;
  const timestamp = [[data.publishedAt, "published"], [data.datePublished, "published"], [data.createdAt, "published"], [savedAt, "saved"], [data.fetchedAt, "saved"]].find(([value]) => (typeof value === "string" || typeof value === "number") && !Number.isNaN(new Date(value).getTime()));
  const title = typeof heading.title === "string" ? heading.title.slice(0, 1000) : String(data.title || "Clip").slice(0, 1000);
  host.window.setTitle(title);
  host.window.webContents.send("reader:heading", { visible: heading.visible, title, author: String(data.author || "").slice(0, 300), timestamp: timestamp ? new Date(timestamp[0]).toISOString() : "", dateSource: timestamp?.[1] });
});
ipcMain.handle("reader:library", (event, operation, value) => {
  const mutating = ["delete", "undo", "read", "archive", "favorite", "pin", "move", "duplicate"].includes(operation);
  const perform = async () => {
  try {
    if (!validSender(event) || hosts.get(event.sender.id).kind !== "library" || new URL(event.senderFrame.url).pathname !== "/welcome.html") throw new Error("Untrusted library request.");
    if (quitting && mutating) return { value: { cancelled: true } };
    if (operation === "list") return { value: localizedEntries() };
    if (operation === "highlights") return { value: await listHighlights(hosts.get(event.sender.id).window) };
    if (operation === "retryTranslation") { retryFailedTitles(); notifyLibraryChanged(); return { value: true }; }
    if (operation === "add") {
      if (captureController) throw Object.assign(new Error("An article is already being added."), { code: "BUSY" });
      captureController = new AbortController();
      try {
        const added = await library.add(value);
        for (const state of windows.values()) {
          state.window.webContents.send("reader:library-changed");
        }
        return { value: added };
      }
      finally { captureController = null; }
    }
    if (operation === "open") {
      return { value: await loadFile(library.filename(value), hosts.get(event.sender.id).window) };
    }
    if (operation === "openHighlight") {
      const target = value?.target;
      if (!target || typeof target.text !== "string" || !target.text.trim() || target.text.length > 32 * 1024 * 1024 || typeof target.context !== "string" || target.context !== "" && !/^:translation:[a-f\d]{64}:[a-zA-Z-]{2,20}:(translation-only|immersive)$/.test(target.context) || target.id !== undefined && (typeof target.id !== "string" || target.id.length > 128) || [target.start, target.end].some(offset => offset !== undefined && (!Number.isSafeInteger(offset) || offset < 0))) throw new Error("Unknown highlight.");
      const window = hosts.get(event.sender.id).window;
      const filename = library.filename(value.id);
      const opened = await loadFile(filename, window);
      if (!opened.cancelled && !opened.error && windows.get(window.id)?.readerHost.document?.filename === filename) windows.get(window.id).readerView.webContents.send("reader:reveal-highlight", { context: target.context, id: target.id, start: target.start, end: target.end, text: target.text });
      return { value: opened };
    }
    const window = hosts.get(event.sender.id).window;
    if (operation === "settings") { showPanel("settings", window); return { value: true }; }
    if (operation === "focusReader") { windows.get(window.id).readerView.webContents.focus(); return { value: true }; }
    if (operation === "context") {
      const entry = library.entry(value);
      let action = null;
      const labels = locale.startsWith("zh") ? [entry.read === true ? "标为未读" : "标为已读", entry.archived === true ? "取消归档" : "归档", entry.favorite === true ? "取消收藏" : "收藏", entry.pinned ? "取消置顶" : "置顶", "编辑", "删除"] : [entry.read === true ? "Mark as Unread" : "Mark as Read", entry.archived === true ? "Unarchive" : "Archive", entry.favorite === true ? "Unfavorite" : "Favorite", entry.pinned ? "Unpin" : "Pin", "Edit", "Delete"];
      const menu = Menu.buildFromTemplate(["read", "archive", "favorite", "pin", "edit", "delete"].map((id, index) => ({ id, label: labels[index], click: () => { action = articleStateFields[id] ? { operation: id, value: { id: entry.id, value: entry[articleStateFields[id]] !== true } } : id; } })));
      await new Promise((resolve) => menu.popup({ window, callback: resolve }));
      return { value: action };
    }
    if (operation === "edit") { showPanel("edit", window, library.entry(value)); return { value: true }; }
    if (operation === "delete") {
      const filename = library.filename(value);
      const storage = await event.sender.executeJavaScript(`(() => { const base = ${JSON.stringify(`clip-highlights-v1:${filename}`)}; return Object.fromEntries(Object.keys(localStorage).filter(key => key === base || key.startsWith(base + ":translation:")).map(key => [key, localStorage.getItem(key)])); })()`);
      const affected = [...windows.values()].filter((state) => state.readerHost.document?.filename === filename);
      for (const state of affected) {
        clearMedia(state.readerHost); state.readerHost.document = null; updateReaderBounds(state);
        const contents = state.readerView.webContents;
        if (contents.isLoading()) await new Promise((resolve) => { contents.once("did-stop-loading", resolve); contents.stop(); });
        await contents.loadURL("about:blank");
      }
      bridge.forgetDocument(filename);
      library.delete(value, storage);
      await event.sender.executeJavaScript(`(() => { const base = ${JSON.stringify(`clip-highlights-v1:${filename}`)}; for (const key of Object.keys(localStorage)) if (key === base || key.startsWith(base + ":translation:")) localStorage.removeItem(key); })()`);
      for (const state of affected) {
        state.window.setTitle("Clip Reader"); state.window.webContents.send("reader:cleared");
      }
    } else if (operation === "undo") {
      const restored = library.undo();
      if (!restored) return { value: null };
      if (restored.storage) await event.sender.executeJavaScript(`Object.entries(${JSON.stringify(restored.storage)}).forEach(([key, value]) => localStorage.setItem(key, value));`);
      if (restored.kind === "delete") await loadFile(library.filename(restored.entry.id), window, false);
      if (restored.kind === "rename") for (const state of windows.values()) if (state.readerHost.document?.filename === library.filename(restored.entry.id)) await loadFile(library.filename(restored.entry.id), state.window, false);
      notifyLibraryChanged();
      return { value: { kind: restored.kind, entry: restored.entry } };
    } else if (["read", "archive", "favorite"].includes(operation)) {
      if (typeof value?.id !== "string" || typeof value.value !== "boolean") throw new Error("Unknown article state.");
      library.setState(value.id, articleStateFields[operation], value.value);
    } else if (operation === "pin") library.pin(value);
    else if (operation === "move") library.move(value?.id, value?.beforeId);
    else if (operation === "duplicate") {
      const entry = library.duplicate(value);
      const sourceKey = `clip-highlights-v1:${library.filename(value)}`;
      const targetKey = `clip-highlights-v1:${library.filename(entry.id)}`;
      try {
        await event.sender.executeJavaScript(`(() => { const source = ${JSON.stringify(sourceKey)}, target = ${JSON.stringify(targetKey)}; for (const key of Object.keys(localStorage)) if (key === source || key.startsWith(source + ":translation:")) localStorage.setItem(target + key.slice(source.length), localStorage.getItem(key)); })()`);
      } catch (error) { library.remove(entry.id); throw error; }
      for (const state of windows.values()) state.window.webContents.send("reader:library-changed");
      showPanel("edit", window, entry);
      return { value: entry };
    } else throw new Error("Unknown library operation.");
    for (const state of windows.values()) state.window.webContents.send("reader:library-changed");
    return { value: true };
  } catch (error) { return { error: error.message, code: error.code }; }
  };
  if (!mutating) return perform();
  const task = libraryMutationTask.then(perform, perform);
  libraryMutationTask = task.then(() => {}, () => {});
  return task;
});
ipcMain.handle("reader:panel", async (event, operation, value) => {
  try {
    if (!validSender(event) || hosts.get(event.sender.id).kind !== "panel") throw new Error("Untrusted panel request.");
    const window = hosts.get(event.sender.id).window;
    const panel = panels.get(window.id);
    if (operation === "close") { window.close(); return { value: true }; }
    if (operation === "xSync" && panel.kind === "settings") {
      if (value === "sync") { xArticleSync.setEnabled(true); }
      else if (typeof value === "boolean") xArticleSync.setEnabled(value);
      else throw new Error("Unknown sync action.");
      return { value: xArticleSync.status() };
    }
    if (operation === "preferences" && panel.kind === "settings") {
      if (!["system", "light", "dark"].includes(value?.appearance) || !["system", "zh-CN", "en"].includes(value?.language)) throw new Error("Unknown preferences.");
      const filename = path.join(app.getPath("userData"), "preferences.json");
      const next = { appearance: value.appearance, language: value.language };
      fs.writeFileSync(`${filename}.tmp`, JSON.stringify(next), { mode: 0o600 });
      fs.renameSync(`${filename}.tmp`, filename);
      preferences = next;
      locale = process.env.CLIP_READER_LOCALE || (preferences.language === "system" ? app.getLocale() : preferences.language);
      retryFailedTitles();
      nativeTheme.themeSource = preferences.appearance;
      broadcastPreferences();
      notifyLibraryChanged();
      return { value: appearanceState() };
    }
    if (operation === "rename" && panel.kind === "edit") {
      const entry = library.rename(panel.article.id, value);
      for (const state of windows.values()) {
        state.window.webContents.send("reader:library-changed");
        if (state.readerHost.document?.filename === library.filename(entry.id)) void loadFile(library.filename(entry.id), state.window);
      }
      window.close(); return { value: entry };
    }
    throw new Error("Unknown panel operation.");
  } catch (error) { return { error: error.message }; }
});

ipcMain.handle("reader:updates", async (event, operation) => {
  if (!validSender(event)) return { error: "Untrusted update request." };
  const host = hosts.get(event.sender.id);
  if (host.kind !== "library" && !(host.kind === "panel" && panels.get(host.window.id)?.kind === "settings")) return { error: "Untrusted update request." };
  if (!["check", "download", "install"].includes(operation)) return { error: "Unknown update action." };
  return { value: await updates[operation]() };
});

function showPanel(kind, parent, article) {
  if (kind === "settings") void xArticleSync.refreshAccount();
  if (kind === "settings" && settingsWindow && !settingsWindow.isDestroyed()) {
    panels.get(settingsWindow.id).shown = true;
    if (!process.env.CLIP_READER_HEADLESS) { if (settingsWindow.isMinimized()) settingsWindow.restore(); settingsWindow.show(); settingsWindow.focus(); }
    broadcastPreferences(); return;
  }
  const window = new BrowserWindow({ width: kind === "settings" ? 650 : 440, height: kind === "settings" ? 600 : 250, useContentSize: kind === "settings", resizable: false, minimizable: kind === "settings", maximizable: false, parent: kind === "edit" ? parent : undefined, modal: kind === "edit", show: !process.env.CLIP_READER_HEADLESS, title: kind === "settings" ? (locale.startsWith("zh") ? "设置" : "Settings") : (locale.startsWith("zh") ? "编辑标题" : "Edit Title"), backgroundColor: nativeTheme.shouldUseDarkColors ? "#272729" : "#F5F5F7", webPreferences: { preload: path.join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const id = window.webContents.id;
  const windowId = window.id;
  panels.set(windowId, { kind, article, shown: true });
  hosts.set(id, { window, kind: "panel", document: null, mediaIds: new Map(), localeFiles: new Set() });
  if (kind === "settings") settingsWindow = window;
  window.center();
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.on("page-title-updated", (event) => event.preventDefault());
  if (kind === "settings") window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault(); panels.get(windowId).shown = false; window.hide(); broadcastPreferences();
    const main = [...windows.values()][0]?.window;
    if (main && !process.env.CLIP_READER_HEADLESS) { main.show(); main.focus(); }
  });
  window.on("closed", () => { panels.delete(windowId); hosts.delete(id); if (kind === "settings") settingsWindow = null; broadcastPreferences(); });
  void window.loadURL("clip-reader://app/panel.html");
  broadcastPreferences();
}
ipcMain.on("reader:drop", (event, files) => {
  if (!validSender(event) || !Array.isArray(files)) return;
  for (const filename of files.filter((item) => typeof item === "string")) void loadFile(filename);
});

async function chooseFile(window) {
  const result = await dialog.showOpenDialog(window, {
    title: locale.startsWith("zh") ? "打开 Clip" : "Open Clip",
    filters: [{ name: "Clip", extensions: ["clip", "json"] }],
    properties: ["openFile", "multiSelections"],
  });
  if (!result.canceled) for (const filename of result.filePaths) await loadFile(filename);
}

function clearMedia(state) {
  for (const id of state.mediaIds.values()) media.delete(id);
  state.mediaIds.clear();
}

function updateReaderBounds(state) {
  if (state.readerVisible && state.readerHost.document) {
    state.readerView.setBounds(state.readerBounds);
    state.readerView.setVisible(true);
  } else state.readerView.setVisible(false);
}

function showLibrary(window) {
  if (!window || window.isDestroyed() || !windows.has(window.id)) window = [...windows.values()][0]?.window;
  const created = !window || window.isDestroyed();
  if (created) window = createWindow();
  const show = () => {
    if (window.isDestroyed()) return;
    window.webContents.send("reader:show-library");
    window.webContents.focus();
  };
  if (created || window.webContents.isLoadingMainFrame()) window.webContents.once("did-finish-load", show);
  else show();
}

async function loadFile(filename, targetWindow, markRead = true) {
  let window;
  try {
    const document = openDocument(filename);
    window = targetWindow || [...windows.values()][0]?.window || createWindow();
    const state = windows.get(window.id);
    const host = state.readerHost;
    const id = path.dirname(document.filename).startsWith(library.directory + path.sep) ? path.basename(path.dirname(document.filename)) : null;
    if (host.document?.filename !== document.filename || host.document?.raw !== document.raw || state.readerNavigation?.failed) {
      window.webContents.send("reader:heading", { visible: false });
      clearMedia(host);
      host.document = document;
      updateReaderBounds(state);
      const navigation = { failed: false };
      const contents = state.readerView.webContents;
      const hasVideo = [...(Array.isArray(document.data.blocks) ? document.data.blocks : []), ...(Array.isArray(document.data.media) ? document.data.media : [])].some(block => block && (["video", "hls", "audio"].includes(block.type) || block.type === "embed" && block.provider === "youtube" || block.type === "quote"));
      let localReady;
      const ready = hasVideo ? new Promise(resolve => { localReady = resolve; contents.once("dom-ready", localReady); }) : null;
      const loading = contents.loadURL(`clip-reader://app/viewer/clip.html?${new URLSearchParams({ path: document.filename, locale })}`).catch(error => { navigation.failed = true; throw error; });
      navigation.promise = ready ? Promise.race([ready, loading]).finally(() => contents.removeListener("dom-ready", localReady)) : loading;
      state.readerNavigation = navigation;
    }
    await state.readerNavigation?.promise;
    if (host.document?.filename !== document.filename || window.isDestroyed()) return { cancelled: true };
    const opened = { id, title: host.document.data.title || "Clip Reader" };
    const entry = id ? library.list().find(entry => entry.id === id) : null;
    if (markRead && entry && entry.read !== true) { library.setState(id, "read", true, false); notifyLibraryChanged(); }
    window.setTitle(opened.title);
    window.webContents.send("reader:opened", opened);
    if (!process.env.CLIP_READER_HEADLESS) app.addRecentDocument(document.filename);
    return opened;
  } catch (error) {
    if (quitting || window?.isDestroyed() || error.code === "ERR_ABORTED" || error.errno === -3) return { cancelled: true };
    await dialog.showMessageBox({ type: "error", title: "Clip Reader", message: locale.startsWith("zh") ? "无法打开此 Clip" : "Unable to open this Clip", detail: error.message });
    return { error: error.message };
  }
}

function externalURL(value) {
  try { const url = new URL(value); return ["https:", "http:", "mailto:", "spotify:"].includes(url.protocol) ? url.href : null; } catch { return null; }
}

function createWindow() {
  const preferences = { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false };
  const window = new BrowserWindow({
    width: 1060, height: 744, minWidth: 780, minHeight: 500,
    title: "Clip Reader", titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 22 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#272729" : "#F5F5F7",
    show: !process.env.CLIP_READER_HEADLESS,
    webPreferences: preferences,
  });
  const readerView = new WebContentsView({ webPreferences: preferences });
  readerView.setBorderRadius(14);
  window.contentView.addChildView(readerView);
  readerView.setVisible(false);
  const makeHost = (kind) => ({
    window, kind, document: null, mediaIds: new Map(),
    localeFiles: new Set(["en", "zh_CN", "zh_TW", "ja_JP", "ko_KR"].map((name) => path.join(resources, "_locales", `${name}.json`))),
  });
  const shellHost = makeHost("library");
  const readerHost = makeHost("reader");
  const state = { window, readerView, readerHost, readerBounds: { x: 232, y: 48, width: 820, height: 688 }, readerVisible: true };
  windows.set(window.id, state);
  window.center();
  window.on("focus", () => window.webContents.send("reader:window-focus", true));
  window.on("blur", () => { window.webContents.send("reader:window-focus", false); window.webContents.send("reader:command-held", false); });
  for (const [contents, host] of [[window.webContents, shellHost], [readerView.webContents, readerHost]]) {
    const id = contents.id;
    hosts.set(id, host);
    contents.on("before-input-event", (_event, input) => {
      if (input.key === "Meta" || input.key === "Control") window.webContents.send("reader:command-held", input.type === "keyDown");
      if (input.type === "keyDown" && (input.meta || input.control) && !input.alt && !input.shift && input.key.toLowerCase() === "z") {
        _event.preventDefault();
        undoFocused(window, contents);
      }
    });
    contents.setWindowOpenHandler(({ url }) => {
      const allowed = externalURL(url);
      if (allowed) void shell.openExternal(allowed);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      event.preventDefault();
      const allowed = externalURL(url);
      if (allowed) void shell.openExternal(allowed);
    });
    contents.on("page-title-updated", (event) => event.preventDefault());
    contents.on("destroyed", () => { clearMedia(host); hosts.delete(id); });
  }
  const windowId = window.id;
  window.on("closed", () => {
    if (!readerView.webContents.isDestroyed()) readerView.webContents.close();
    windows.delete(windowId);
  });
  void window.loadURL("clip-reader://app/welcome.html");
  return window;
}

app.on("open-file", (event, filename) => {
  event.preventDefault();
  if (bridge) void loadFile(filename); else queuedFiles.push(filename);
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => {
  if (!bridge) return;
  const window = [...windows.values()][0]?.window || createWindow();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
});
app.on("before-quit", event => {
  if (readyToQuit) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true; updates?.stop(); captureController?.abort(); bridge?.close();
  for (const view of highlightSnapshotViews) if (!view.webContents.isDestroyed()) view.webContents.close();
  for (const state of windows.values()) if (!state.readerView.webContents.isDestroyed() && state.readerView.webContents.isLoading()) state.readerView.webContents.stop();
  void Promise.all([xArticleSync?.close(), libraryMutationTask]).finally(() => { try { library?.closeUndo(); } finally { readyToQuit = true; app.quit(); } });
});

app.whenReady().then(async () => {
  if (process.env.CLIP_READER_HEADLESS) app.dock?.hide();
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "preferences.json"), "utf8"));
    if (["system", "light", "dark"].includes(saved.appearance)) preferences.appearance = saved.appearance;
    if (["system", "zh-CN", "en"].includes(saved.language)) preferences.language = saved.language;
  } catch {}
  nativeTheme.themeSource = preferences.appearance;
  nativeTheme.on("updated", broadcastPreferences);
  locale = process.env.CLIP_READER_LOCALE || (preferences.language === "system" ? app.getLocale() : preferences.language);
  updates = new UpdateController({ updater: require("electron-updater").autoUpdater, version: app.getVersion(), enabled: app.isPackaged, prepareInstall: async () => { await libraryMutationTask; } });
  updates.on("changed", () => { if (!quitting) broadcastPreferences(); });
  bridge = await startBridge({ locale, fetch: (url, options) => net.fetch(url, options) });
  library = new ArticleLibrary(path.join(app.getPath("userData"), "articles"), (url) => captureArticle(url, captureController?.signal, async (tweetId, signal, required) => {
    if (!required && !xArticleSync.state.browser) return null;
    const credentials = await xArticleSync.client.login({ browser: xArticleSync.state.browser, profile: xArticleSync.state.profile }, signal);
    const full = await xArticleSync.client.article({ tweetId }, credentials, signal);
    return full ? extractXArticle(full, signal) : null;
  }));
  xArticleSync = new XArticleSync({ filename: path.join(app.getPath("userData"), "x-article-sync.json"), library, fetch: (url, options) => xRequest.fetch(net, url, options), extract: extractXArticle, onChange: () => { if (!quitting) { notifyLibraryChanged(); broadcastPreferences(); } } });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  // Desktop WebViews must identify the installed app to the official player.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ["https://www.youtube.com/embed/*", "https://www.youtube-nocookie.com/embed/*"] }, (details, callback) => {
    const headers = { ...details.requestHeaders };
    if (details.resourceType === "subFrame" && hosts.get(details.webContentsId)?.kind === "reader") {
      for (const key of Object.keys(headers)) if (key.toLowerCase() === "referer") delete headers[key];
      headers.Referer = "https://com.nicing.clip-reader/";
    }
    callback({ requestHeaders: headers });
  });
  protocol.handle("clip-reader", async (request) => {
    const url = new URL(request.url);
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const staticPaths = {
      "welcome.html": path.join(__dirname, "welcome.html"),
      "welcome.js": path.join(__dirname, "welcome.js"),
      "welcome.css": path.join(__dirname, "welcome.css"),
      "panel.html": path.join(__dirname, "panel.html"),
      "panel.js": path.join(__dirname, "panel.js"),
      "panel.css": path.join(__dirname, "panel.css"),
      "reader.css": path.join(__dirname, "reader.css"),
      "reader-fonts.css": path.join(resources, "reader-fonts.css"),
      "logo.png": path.join(resources, "logo.png"),
      ...Object.fromEntries(readerFonts.flatMap((font) => [font.regular, font.bold]).map((filename) => [`fonts/${filename}`, path.resolve(__dirname, "../assets/fonts", filename)])),
    };
    const filename = staticPaths[relative] || path.resolve(resources, relative);
    if (url.host !== "app" || (!staticPaths[relative] && (!inside(resources, filename) || !/^(viewer\/[^/]+\.(html|js)|fonts\/[^/]+\.woff2)$/.test(relative)))) return new Response("Not found", { status: 404 });
    const response = await net.fetch(pathToFileURL(filename).href);
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://platform.twitter.com https://platform.x.com https://open.spotify.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' clip-media: https: http: data: blob:; media-src 'self' clip-media: https: http: blob:; connect-src 'self' clip-media: http://127.0.0.1:* https:; worker-src 'self' blob:; frame-src https: http://127.0.0.1:*; object-src 'none'; base-uri 'self'");
    if (relative === "viewer/clip.html" && url.searchParams.has("highlightSnapshot")) {
      headers.delete("Content-Length");
      headers.set("Content-Security-Policy", headers.get("Content-Security-Policy").replace(/img-src [^;]+/, "img-src 'none'").replace(/media-src [^;]+/, "media-src 'none'").replace(/font-src [^;]+/, "font-src 'none'").replace(/frame-src [^;]+/, "frame-src 'none'"));
      return new Response((await response.text()).replace(/<link\b[^>]*href="https:\/\/fonts.googleapis.com[^>]*>/g, ""), { status: response.status, headers });
    }
    return new Response(response.body, { status: response.status, headers });
  });
  protocol.handle("clip-media", (request) => {
    const url = new URL(request.url);
    const mount = media.get(url.host);
    if (!mount) return new Response("Not found", { status: 404 });
    const filename = path.resolve(mount.root, decodeURIComponent(url.pathname).replace(/^\/+/, ""));
    if (!inside(mount.root, filename) || !mount.state.document.allowedMedia(filename)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(filename).href, { headers: request.headers }).then((response) => {
      const headers = new Headers(response.headers);
      headers.set("Access-Control-Allow-Origin", "*");
      return new Response(response.body, { status: response.status, headers });
    });
  });
  const nativeEdit = Menu.buildFromTemplate([{ role: "editMenu" }]).items[0];
  const editMenu = { label: nativeEdit.label, submenu: Menu.buildFromTemplate(nativeEdit.submenu.items.map(item => item.role === "undo" ? { id: "reader-undo", label: locale.startsWith("zh") ? "撤销" : "Undo", accelerator: "CmdOrCtrl+Z", click: (_item, window) => undoFocused(window) } : item)) };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Clip Reader", submenu: [{ role: "about" }, { label: locale.startsWith("zh") ? "检查更新…" : "Check for Updates…", click: () => { showPanel("settings"); void updates.check(); } }, { type: "separator" }, { label: locale.startsWith("zh") ? "设置…" : "Settings…", accelerator: "CmdOrCtrl+,", click: () => showPanel("settings") }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] },
    { label: locale.startsWith("zh") ? "文件" : "File", submenu: [
      { label: locale.startsWith("zh") ? "展开/收起侧栏" : "Toggle Sidebar", accelerator: "CmdOrCtrl+B", click: (_item, window) => { if (window && windows.has(window.id)) window.webContents.send("reader:toggle-library"); } },
      { label: locale.startsWith("zh") ? "添加文章…" : "Add Article…", accelerator: "CmdOrCtrl+N", click: (_item, window) => showLibrary(window && windows.has(window.id) ? window : undefined) },
      { label: locale.startsWith("zh") ? "添加文章链接…" : "Add Article URL…", accelerator: "CmdOrCtrl+L", click: (_item, window) => showLibrary(window) },
      { label: locale.startsWith("zh") ? "打开 Clip…" : "Open Clip…", accelerator: "CmdOrCtrl+O", click: (_item, window) => chooseFile(window) },
      { role: "recentDocuments", submenu: [{ role: "clearRecentDocuments" }] },
      { type: "separator" }, { role: "close" },
    ] },
    editMenu, { role: "viewMenu" }, { role: "windowMenu" },
    { label: locale.startsWith("zh") ? "前往" : "Go", submenu: Array.from({ length: 9 }, (_, index) => ({ label: `${locale.startsWith("zh") ? "文章" : "Article"} ${index + 1}`, accelerator: `CmdOrCtrl+${index + 1}`, click: (_item, window) => { if (window && windows.has(window.id)) window.webContents.send("reader:select-index", index); } })) },
  ]));
  const args = process.argv.slice(app.isPackaged ? 1 : 2).filter((arg) => !arg.startsWith("-") && fs.existsSync(arg));
  const files = [...queuedFiles, ...args];
  if (files.length) { for (const filename of files) await loadFile(filename); }
  else createWindow();
  xArticleSync.start();
  updates.start();
}).catch((error) => { console.error(error); app.exit(1); });
