const { contextBridge, ipcRenderer, webUtils } = require("electron");
const initial = ipcRenderer.sendSync("reader:host", "bootstrap");
if (initial?.error) throw new Error(initial.error);

const isReader = location.pathname === "/viewer/clip.html";
let pendingHighlightReveal, highlightRevealCallback;
ipcRenderer.on("reader:reveal-highlight", (_event, target) => { pendingHighlightReveal = target; highlightRevealCallback?.(target); });
function applyReaderPaper() {
  const color = localStorage.getItem("clip-bg") || "#FFFFFF";
  if (document.documentElement) {
    document.documentElement.style.setProperty("--bg", color);
    document.documentElement.classList.toggle("theme-dark", color.toUpperCase() === "#18191C");
  }
  [...document.querySelectorAll(".bg-btn")].find((button) => button.getAttribute("data-bg")?.toUpperCase() === color.toUpperCase())?.click();
}
function syncReaderAppearance(value) {
  const appearance = value.dark ? "dark" : "light";
  if (localStorage.getItem("clip-reader-paper-appearance") !== appearance) {
    localStorage.setItem("clip-bg", value.dark ? "#18191C" : "#FFFFFF");
    localStorage.setItem("clip-reader-paper-appearance", appearance);
  }
  applyReaderPaper();
}
if (isReader && !initial.value.highlightSnapshot) {
  syncReaderAppearance(initial.value.preferences);
  ipcRenderer.on("reader:preferences", (_event, value) => syncReaderAppearance(value));
  localStorage.setItem("clip-translate-source", "auto");
  localStorage.setItem("clip-translate-target", initial.value.translationLanguage);
  localStorage.setItem("clip-translate-style", "translation-only");
}

function call(operation, ...args) {
  const result = ipcRenderer.sendSync("reader:host", operation, ...args);
  if (result?.error) throw new Error(result.error);
  return result?.value;
}

contextBridge.exposeInMainWorld("clipHost", {
  ...initial.value,
  files: {
    readFileSync: (filename) => call("read", filename),
    writeFileSync: (filename, content) => call("writeHighlights", filename, content),
  },
  paths: Object.fromEntries(["resolve", "join", "dirname"].map((operation) => [operation, (...args) => call("path", operation, ...args)])),
  urls: {
    fileURLToPath: (url) => call("fileURLToPath", url),
    pathToFileURL: (filename) => ({ href: call("mediaURL", filename) }),
  },
  open: () => ipcRenderer.send("reader:open"),
  copyText: (text) => call("copy", text),
  library: Object.fromEntries(["list", "highlights", "retryTranslation", "add", "open", "openHighlight", "read", "archive", "favorite", "pin", "move", "context", "edit", "duplicate", "delete", "undo", "settings", "focusReader"].map((operation) => [operation, (value) => ipcRenderer.invoke("reader:library", operation, value)])),
  onRevealHighlight: (callback) => { highlightRevealCallback = callback; if (pendingHighlightReveal) callback(pendingHighlightReveal); },
  panelAction: (operation, value) => ipcRenderer.invoke("reader:panel", operation, value),
  update: (operation) => ipcRenderer.invoke("reader:updates", operation),
  setReaderBounds: (bounds) => ipcRenderer.send("reader:layout", bounds),
  onReaderOpened: (callback) => { ipcRenderer.on("reader:opened", (_event, article) => callback(article)); },
  onShowLibrary: (callback) => { ipcRenderer.on("reader:show-library", () => callback()); },
  onToggleLibrary: (callback) => { ipcRenderer.on("reader:toggle-library", () => callback()); },
  onLibraryChanged: (callback) => { ipcRenderer.on("reader:library-changed", () => callback()); },
  onReaderCleared: (callback) => { ipcRenderer.on("reader:cleared", () => callback()); },
  onReaderHeading: (callback) => { ipcRenderer.on("reader:heading", (_event, value) => callback(value)); },
  onPreferences: (callback) => { ipcRenderer.on("reader:preferences", (_event, value) => callback(value)); },
  onWindowFocus: (callback) => { ipcRenderer.on("reader:window-focus", (_event, value) => callback(value)); },
  onCommandHeld: (callback) => { ipcRenderer.on("reader:command-held", (_event, value) => callback(value)); },
  onSelectIndex: (callback) => { ipcRenderer.on("reader:select-index", (_event, value) => callback(value)); },
  onShortcutHelp: (callback) => { ipcRenderer.on("reader:shortcut-help", () => callback()); },
  onArticleShortcut: (callback) => { ipcRenderer.on("reader:article-shortcut", (_event, key) => callback(key)); },
  onUndo: (callback) => { ipcRenderer.on("reader:undo", () => callback()); },
});
contextBridge.exposeInMainWorld("eagle", {
  app: { locale: initial.value.locale },
  item: { getById: async (id) => call("getItem", String(id)) },
});
window.addEventListener("DOMContentLoaded", () => {
  if (isReader && !initial.value.highlightSnapshot) applyReaderPaper();
  if (isReader) {
    const sidebarToggle = document.createElement("button");
    sidebarToggle.id = "reader-sidebar-toggle";
    sidebarToggle.className = "toolbar-icon-btn";
    sidebarToggle.type = "button";
    sidebarToggle.setAttribute("aria-expanded", "false");
    sidebarToggle.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>';
    let readerLocale = initial.value.locale;
    const syncSidebarToggle = () => {
      sidebarToggle.hidden = localStorage.getItem("clip-sidebar-expanded") !== "false";
      const label = readerLocale.startsWith("zh") ? "展开侧栏" : "Show sidebar";
      sidebarToggle.setAttribute("aria-label", label);
      sidebarToggle.title = `${label} (⌘B)`;
    };
    syncSidebarToggle();
    sidebarToggle.addEventListener("click", () => ipcRenderer.send("reader:toggle-sidebar"));
    for (const type of ["mouseenter", "pointermove", "mouseleave", "focusin", "focusout", "pointerdown", "click"]) {
      sidebarToggle.addEventListener(type, () => document.getElementById("viewerToolbar")?.dispatchEvent(new Event(type)));
    }
    window.addEventListener("storage", (event) => { if (event.key === "clip-sidebar-expanded") syncSidebarToggle(); });
    ipcRenderer.on("reader:preferences", (_event, value) => { readerLocale = value.locale; syncSidebarToggle(); });
    document.body.appendChild(sidebarToggle);
    const card = document.getElementById("card");
    const loadVideoEmbeds = () => card?.querySelectorAll("iframe.youtube-frame").forEach(frame => { frame.loading = "eager"; });
    loadVideoEmbeds();
    if (card) new MutationObserver(loadVideoEmbeds).observe(card, { childList: true, subtree: true });
    window.addEventListener("message", event => {
      if (!["https://platform.twitter.com", "https://platform.x.com"].includes(event.origin)) return;
      const frame = [...(card?.querySelectorAll("iframe.quote-frame") || [])].find(frame => frame.contentWindow === event.source);
      if (!frame) return;
      let message = event.data;
      if (typeof message === "string") { try { message = JSON.parse(message); } catch { return; } }
      const notification = message?.["twttr.embed"];
      const size = notification?.params?.[0];
      if (notification?.method !== "twttr.private.resize" || !Number.isFinite(size?.height) || size.height < 1 || size.height > 20000 || !Number.isFinite(size?.width) || size.width < 1 || size.width > 5000) return;
      const wrapper = frame.closest(".quote-frame-wrap");
      if (wrapper) wrapper.style.height = `${Math.ceil(size.height)}px`;
    });
    const attachHeading = () => {
      const title = card?.querySelector(".title");
      const wrap = document.querySelector(".wrap");
      if (!title || !wrap) return false;
      let previous;
      const publishHeading = () => {
        const visible = title.getBoundingClientRect().bottom <= wrap.getBoundingClientRect().top;
        const text = title.textContent || "";
        const key = `${visible}:${text}`;
        if (key !== previous) { previous = key; ipcRenderer.send("reader:heading", { visible, title: text }); }
      };
      const observer = new IntersectionObserver(publishHeading, { root: wrap, threshold: [0, 1] });
      observer.observe(title);
      new MutationObserver(publishHeading).observe(title, { childList: true, subtree: true, characterData: true });
      return true;
    };
    if (card && !attachHeading()) {
      const observer = new MutationObserver(() => { if (attachHeading()) observer.disconnect(); });
      observer.observe(card, { childList: true });
    }
  }
  for (const type of ["keydown", "keyup"]) document.addEventListener(type, (event) => {
    if (event.key === "Meta" || event.key === "Control") ipcRenderer.send("reader:command-held", type === "keydown");
  });
  document.addEventListener("keydown", (event) => {
    const editing = event.composedPath().some(node => node?.isContentEditable || node?.matches?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'));
    const key = event.key === "Backspace" ? event.key : event.key.toLowerCase();
    if ((isReader || location.pathname === "/welcome.html") && event.isTrusted && !editing && !event.isComposing && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !document.querySelector("dialog[open]") && ["s", "e", "r", "p", "Backspace"].includes(key)) {
      event.preventDefault(); event.stopImmediatePropagation(); ipcRenderer.send("reader:article-shortcut", key); return;
    }
    if (!editing && !event.metaKey && !event.ctrlKey && ["/", "?"].includes(event.key)) {
      event.preventDefault(); ipcRenderer.send("reader:shortcut-help");
    }
  }, true);
  document.addEventListener("dragover", (event) => event.preventDefault());
  document.addEventListener("drop", (event) => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files || []);
    ipcRenderer.send("reader:drop", files.map((file) => webUtils.getPathForFile(file)));
  });
});
