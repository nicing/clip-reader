const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { inside } = require("./document.cjs");
const EXTRACTION_VERSION = 2;

function articleURL(input) {
  try {
    if (typeof input !== "string" || input.length > 8192 || !input.trim()) throw new Error();
    const value = input.trim();
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error();
    url.hash = "";
    return url.href;
  } catch { throw Object.assign(new Error("Enter a valid HTTP or HTTPS article URL."), { code: "INVALID_URL" }); }
}

class ArticleLibrary {
  constructor(directory, extract) {
    fs.mkdirSync(directory, { recursive: true });
    this.directory = fs.realpathSync(directory);
    this.extract = extract;
    this.busy = false;
    this.history = [];
  }

  list() {
    const entries = [];
    for (const name of fs.readdirSync(this.directory)) {
      if (!/^[a-f\d-]{36}$/.test(name)) continue;
      try {
        const filename = this.filename(name);
        const metadata = path.join(path.dirname(filename), "metadata.json");
        if (!inside(this.directory, fs.realpathSync(metadata)) || fs.statSync(metadata).size > 64 * 1024) continue;
        const entry = JSON.parse(fs.readFileSync(metadata, "utf8"));
        if (entry.id === name && typeof entry.title === "string" && typeof entry.savedAt === "string") entries.push(entry);
      } catch { /* One damaged article must not hide the rest of the library. */ }
    }
    return entries.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || this.position(a) - this.position(b));
  }

  position(entry) { return Number.isFinite(entry.position) ? entry.position : -Date.parse(entry.savedAt); }

  firstPosition(pinned) {
    return Math.min(0, ...this.list().filter((entry) => Boolean(entry.pinned) === pinned).map((entry) => this.position(entry))) - 1;
  }

  entry(id) {
    const entry = this.list().find((entry) => entry.id === id);
    if (!entry) throw new Error("Unknown article.");
    return entry;
  }

  highlights(records, entries = this.list()) {
    const items = [], missing = [];
    for (const article of entries) {
      const base = `clip-highlights-v1:${this.filename(article.id)}`;
      const contexts = Object.keys(records).filter(key => key === base || key.startsWith(base + ":translation:"));
      let hasSource = false;
      for (const key of contexts) {
        let payload;
        try { payload = JSON.parse(records[key]); } catch { continue; }
        if (payload?.version !== 1 || !Array.isArray(payload.highlights)) continue;
        if (key === base) hasSource = true;
        const segments = payload.highlights.filter(segment => Number.isFinite(segment.start) && Number.isFinite(segment.end) && segment.end > segment.start).sort((a, b) => a.start - b.start);
        if (segments.some(segment => typeof segment.text !== "string")) {
          missing.push({ articleId: article.id, key });
          continue;
        }
        for (const segment of segments) if (segment.text.trim()) items.push({ articleId: article.id, title: article.title, text: segment.text, color: segment.color, target: { context: key.slice(base.length), id: segment.id, start: segment.start, end: segment.end, text: segment.text } });
      }
      if (hasSource) continue;
      let fd;
      try {
        fd = fs.openSync(path.join(path.dirname(this.filename(article.id)), "highlights.json"), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        if (!fs.fstatSync(fd).isFile() || fs.fstatSync(fd).size > 32 * 1024 * 1024) continue;
        const payload = JSON.parse(fs.readFileSync(fd, "utf8"));
        if (payload.version === 1 && Array.isArray(payload.texts)) for (const text of payload.texts) if (typeof text === "string" && text.trim()) items.push({ articleId: article.id, title: article.title, text, target: { context: "", text } });
      } catch { /* Missing or damaged highlights must not hide the rest. */ }
      finally { if (fd !== undefined) fs.closeSync(fd); }
    }
    return { items, missing };
  }

  saveEntry(entry) {
    const directory = path.dirname(this.filename(entry.id));
    const temporary = path.join(directory, `.metadata-${crypto.randomUUID()}`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(entry), { mode: 0o600 });
      fs.renameSync(temporary, path.join(directory, "metadata.json"));
    } finally { fs.rmSync(temporary, { force: true }); }
  }

  pin(id) {
    const entry = this.entry(id);
    const before = { pinned: entry.pinned, position: entry.position };
    entry.pinned = !entry.pinned;
    entry.position = this.firstPosition(entry.pinned);
    this.saveEntry(entry);
    this.history.push({ kind: "pin", id, before });
    return entry;
  }

  setState(id, field, value, recordUndo = true) {
    if (!["read", "archived", "favorite"].includes(field) || typeof value !== "boolean") throw new Error("Unknown article state.");
    const entry = this.entry(id);
    if (entry[field] === value) return entry;
    const before = { [field]: entry[field] };
    entry[field] = value;
    this.saveEntry(entry);
    if (recordUndo) this.history.push({ kind: field, id, before });
    return entry;
  }

  move(id, beforeId) {
    const entry = this.entry(id);
    const all = this.list();
    const group = all.filter((item) => item.id !== id && Boolean(item.pinned) === Boolean(entry.pinned));
    const target = beforeId ? this.entry(beforeId) : null;
    if (beforeId === id) return entry;
    const before = group.concat(entry).map(item => ({ id: item.id, position: item.position }));
    let index = group.findIndex((item) => item.id === beforeId);
    if (index < 0) index = target?.pinned && !entry.pinned ? 0 : group.length;
    group.splice(index, 0, entry);
    group.forEach((item, position) => { item.position = position; this.saveEntry(item); });
    this.history.push({ kind: "move", id, before });
    return entry;
  }

  rename(id, title, recordUndo = true) {
    if (typeof title !== "string" || !title.trim() || title.trim().length > 1000) throw new Error("Enter a title of 1–1000 characters.");
    const entry = this.entry(id);
    if (entry.title === title.trim()) return entry;
    const before = entry.title;
    const filename = this.filename(id);
    const raw = fs.readFileSync(filename, "utf8");
    const document = JSON.parse(raw);
    document.title = title.trim(); entry.title = document.title;
    const temporary = path.join(path.dirname(filename), `.article-${crypto.randomUUID()}`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(document), { mode: 0o600 });
      fs.renameSync(temporary, filename);
      try { this.saveEntry(entry); }
      catch (error) { fs.writeFileSync(temporary, raw, { mode: 0o600 }); fs.renameSync(temporary, filename); throw error; }
    } finally { fs.rmSync(temporary, { force: true }); }
    if (recordUndo) this.history.push({ kind: "rename", id, before });
    return entry;
  }

  delete(id, storage = {}) {
    const entry = this.entry(id);
    const directory = path.dirname(this.filename(id));
    if (fs.realpathSync(directory) !== directory) throw new Error("Unknown article.");
    if (!this.undoDirectory) { this.undoDirectory = fs.mkdtempSync(path.join(this.directory, ".undo-")); fs.chmodSync(this.undoDirectory, 0o700); }
    const token = crypto.randomUUID();
    const backup = this.undoPath(token);
    fs.renameSync(directory, backup);
    this.history.push({ kind: "delete", id, token, storage });
    return entry;
  }

  undoPath(token) {
    if (!this.undoDirectory || !/^[a-f\d-]{36}$/.test(token) || fs.realpathSync(this.undoDirectory) !== this.undoDirectory || fs.lstatSync(this.undoDirectory).isSymbolicLink()) throw new Error("Invalid undo storage.");
    return path.join(this.undoDirectory, token);
  }

  undo() {
    const action = this.history.at(-1);
    if (!action) return null;
    if (!/^[a-f\d-]{36}$/.test(action.id)) throw new Error("Invalid undo entry.");
    if (action.kind === "delete") {
      const backup = this.undoPath(action.token), destination = path.join(this.directory, action.id);
      if (fs.existsSync(destination) || fs.realpathSync(backup) !== backup || !fs.lstatSync(backup).isDirectory() || fs.realpathSync(path.join(backup, "article.clip")) !== path.join(backup, "article.clip")) throw new Error("Unable to restore the deleted article.");
      fs.renameSync(backup, destination);
      try { this.entry(action.id); } catch (error) { fs.renameSync(destination, backup); throw error; }
    } else if (action.kind === "rename") this.rename(action.id, action.before, false);
    else if (action.kind === "move") {
      for (const previous of action.before) {
        const entry = this.entry(previous.id);
        if (previous.position === undefined) delete entry.position; else entry.position = previous.position;
        this.saveEntry(entry);
      }
    } else {
      const entry = this.entry(action.id);
      for (const [field, value] of Object.entries(action.before)) { if (value === undefined) delete entry[field]; else entry[field] = value; }
      this.saveEntry(entry);
    }
    this.history.pop();
    return { kind: action.kind, entry: this.entry(action.id), storage: action.storage };
  }

  closeUndo() {
    if (this.undoDirectory && fs.existsSync(this.undoDirectory) && fs.realpathSync(this.undoDirectory) === this.undoDirectory && !fs.lstatSync(this.undoDirectory).isSymbolicLink()) fs.rmSync(this.undoDirectory, { recursive: true, force: true });
    this.undoDirectory = null; this.history = [];
  }

  duplicate(id) {
    const original = this.entry(id);
    const source = path.dirname(this.filename(id));
    const duplicateId = crypto.randomUUID();
    const temporary = fs.mkdtempSync(path.join(this.directory, ".copying-"));
    try {
      fs.cpSync(source, temporary, { recursive: true, filter: (filename) => {
        if (fs.lstatSync(filename).isSymbolicLink()) throw new Error("Article files must not be symbolic links.");
        return !path.basename(filename).startsWith(".");
      } });
      const entry = { ...original, id: duplicateId, duplicateOf: id, pinned: false, position: this.firstPosition(false), savedAt: new Date().toISOString() };
      fs.writeFileSync(path.join(temporary, "metadata.json"), JSON.stringify(entry), { mode: 0o600 });
      fs.renameSync(temporary, path.join(this.directory, duplicateId));
      return entry;
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  }

  remove(id) {
    const entry = this.entry(id);
    this.filename(id);
    const directory = path.join(this.directory, entry.id);
    if (fs.realpathSync(directory) !== directory) throw new Error("Unknown article.");
    fs.rmSync(directory, { recursive: true });
  }

  filename(id) {
    if (typeof id !== "string" || !/^[a-f\d-]{36}$/.test(id)) throw new Error("Unknown article.");
    const expected = path.join(this.directory, id, "article.clip");
    const filename = fs.realpathSync(expected);
    if (filename !== expected || !inside(this.directory, filename)) throw new Error("Unknown article.");
    return filename;
  }

  async add(input, preparedArticle) {
    const url = articleURL(input);
    const statusId = value => { try { const parsed = new URL(value); return ["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(parsed.hostname) ? parsed.pathname.match(/\/status\/(\d+)/)?.[1] : null; } catch { return null; } };
    const articleId = value => { try { const parsed = new URL(value); return ["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(parsed.hostname) ? parsed.pathname.match(/\/article\/(\d+)/)?.[1] : null; } catch { return null; } };
    const existing = this.list().find((entry) => !entry.duplicateOf && (entry.url === url || entry.inputURL === url || preparedArticle?.xArticleId && (entry.xArticleId === preparedArticle.xArticleId || articleId(entry.url) === preparedArticle.xArticleId || statusId(url) && statusId(entry.url) === statusId(url))));
    const needsRefresh = (entry, full = preparedArticle) => {
      if (!entry) return false;
      if (full?.xArticleId && entry.xArticleId !== full.xArticleId && statusId(entry.url) && statusId(entry.url) === statusId(full.url)) return true;
      return entry.extractionVersion !== EXTRACTION_VERSION && ["mp.weixin.qq.com", "x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(new URL(entry.url).hostname);
    };
    if (existing && !needsRefresh(existing)) return { entry: existing, duplicate: true };
    if (this.busy) throw Object.assign(new Error("An article is already being added."), { code: "BUSY" });
    this.busy = true;
    let temporary;
    try {
      const article = preparedArticle || await this.extract(url);
      const resolvedURL = articleURL(article.url);
      const redirected = this.list().find((entry) => !entry.duplicateOf && (entry.url === resolvedURL || entry.inputURL === resolvedURL));
      if (redirected && !needsRefresh(redirected, article)) return { entry: redirected, duplicate: true };
      if (!article.title || !article.text || !Array.isArray(article.blocks) || !article.blocks.length) throw Object.assign(new Error("No readable article was found."), { code: "NO_ARTICLE" });
      const previous = existing || redirected ? this.entry((existing || redirected).id) : null;
      const id = previous?.id || crypto.randomUUID();
      const fetchedAt = new Date().toISOString();
      const savedAt = previous?.savedAt || fetchedAt;
      const document = { ...article, url: resolvedURL, source: ["youtube", "x"].includes(article.sourceSite) ? article.sourceSite : "web", fetchedAt };
      const content = JSON.stringify(document);
      if (Buffer.byteLength(content) > 32 * 1024 * 1024) throw Object.assign(new Error("The extracted article is too large."), { code: "TOO_LARGE" });
      const entry = {
        ...(previous ? { pinned: Boolean(previous.pinned), position: this.position(previous) } : { position: this.firstPosition(false) }),
        read: previous?.read === true, archived: previous?.archived === true, favorite: previous?.favorite === true,
        id, url: resolvedURL, inputURL: url, title: String(article.title).slice(0, 1000),
        author: String(article.author || "").slice(0, 300), siteName: String(article.siteName || "").slice(0, 300),
        excerpt: String(article.excerpt || article.text).replace(/\s+/g, " ").slice(0, 240),
        thumbnailUrl: article.thumbnailUrl || "", savedAt, extractionVersion: EXTRACTION_VERSION,
        ...(article.xArticleId ? { xArticleId: article.xArticleId } : {}),
      };
      temporary = fs.mkdtempSync(path.join(this.directory, ".adding-"));
      fs.writeFileSync(path.join(temporary, "article.clip"), content, { mode: 0o600 });
      fs.writeFileSync(path.join(temporary, "metadata.json"), JSON.stringify(entry), { mode: 0o600 });
      if (previous) {
        const directory = path.join(this.directory, id);
        if (fs.realpathSync(directory) !== directory) throw new Error("Unknown article.");
        // Replace only the document and metadata; keep highlights and local media.
        const backup = path.join(temporary, "previous.clip");
        fs.copyFileSync(path.join(directory, "article.clip"), backup);
        fs.renameSync(path.join(temporary, "article.clip"), path.join(directory, "article.clip"));
        try { fs.renameSync(path.join(temporary, "metadata.json"), path.join(directory, "metadata.json")); }
        catch (error) { fs.renameSync(backup, path.join(directory, "article.clip")); throw error; }
        fs.rmSync(temporary, { recursive: true, force: true });
      } else fs.renameSync(temporary, path.join(this.directory, id));
      temporary = null;
      return { entry, duplicate: false };
    } finally {
      if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
      this.busy = false;
    }
  }
}

module.exports = { ArticleLibrary, articleURL };
