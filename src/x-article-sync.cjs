const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { XBookmarksClient } = require("./x-bookmarks.cjs");

class XArticleSync {
  constructor({ filename, library, fetch, extract, onChange = () => {}, client = new XBookmarksClient(fetch), now = Date.now, maxPages = 100, pause = 600 }) {
    Object.assign(this, { filename, library, extract, onChange, client, now, maxPages, pause });
    let saved = {};
    try { if (!fs.lstatSync(filename).isSymbolicLink()) saved = JSON.parse(fs.readFileSync(filename, "utf8")); } catch {}
    const ids = values => Array.isArray(values) ? values.filter(value => typeof value === "string" && /^\d+$/.test(value)).slice(-20000) : [];
    this.state = { enabled: saved.enabled === true, browser: ["arc", "chrome", "edge", "firefox", "brave"].includes(saved.browser) ? saved.browser : "", profile: /^(Default|Profile \d+)$/.test(saved.profile) ? saved.profile : "", browserName: String(saved.browserName || "").slice(0, 60), seen: ids(saved.seen), imported: ids(saved.imported), pending: Array.isArray(saved.pending) ? saved.pending.filter(item => /^\d+$/.test(item?.id) && /^\d+$/.test(item?.tweetId)).slice(-2000) : [], backfillCursor: typeof saved.backfillCursor === "string" ? saved.backfillCursor.slice(0, 4096) : "", hasBaseline: saved.hasBaseline === true, lastSuccessAt: Number(saved.lastSuccessAt) || 0, lastAttemptAt: Number(saved.lastAttemptAt) || 0, lastImported: Number(saved.lastImported) || 0, error: "" };
    this.running = false;
    this.state.accountId = /^\d+$/.test(saved.accountId || "") ? saved.accountId : "";
    this.state.username = /^[A-Za-z0-9_]{1,15}$/.test(saved.username || "") ? saved.username : "";
    this.accountVerified = false;
    this.accountError = "";
  }
  status() { const { enabled, browserName, username, lastSuccessAt, lastImported, error } = this.state; return { enabled, browserName, username, accountVerified: this.accountVerified, checkingAccount: Boolean(this.accountTask), lastSuccessAt, lastImported, error: this.accountError || error, running: this.running, imported: this.currentImported || 0 }; }
  save() {
    fs.mkdirSync(path.dirname(this.filename), { recursive: true });
    const temporary = `${this.filename}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(temporary, JSON.stringify(this.state), { mode: 0o600, flag: "wx" }); fs.renameSync(temporary, this.filename); }
    finally { fs.rmSync(temporary, { force: true }); }
  }
  start() { this.timer = setInterval(() => { void this.sync(); }, 60000); this.timer.unref?.(); void this.sync(true); }
  async connect(signal) {
    const credentials = await this.client.login({ browser: this.state.browser, profile: this.state.profile }, signal);
    const account = await this.client.account(credentials, signal);
    signal.throwIfAborted();
    if (this.state.accountId !== account.id) Object.assign(this.state, { seen: [], pending: [], backfillCursor: "", hasBaseline: false, lastSuccessAt: 0, lastImported: 0, error: "" });
    Object.assign(this.state, { accountId: account.id, username: account.username, browser: credentials.browser, profile: credentials.profile, browserName: credentials.browserName });
    this.accountVerified = true; this.save(); this.onChange();
    return credentials;
  }
  refreshAccount() {
    if (this.running || this.accountTask) return this.accountTask || Promise.resolve(this.status());
    this.accountVerified = false;
    this.accountController = new AbortController();
    const signal = AbortSignal.any([this.accountController.signal, AbortSignal.timeout(70000)]);
    this.accountTask = this.connect(signal).then(() => { this.accountError = ""; }, error => {
      if (!this.accountController.signal.aborted) this.accountError = ["X_AUTH_REQUIRED", "X_RATE_LIMITED", "X_ACCOUNT_UNAVAILABLE"].includes(error.code) ? error.code : "X_NETWORK_ERROR";
    }).finally(() => { this.accountTask = null; this.save(); this.onChange(); });
    this.onChange(); return this.accountTask;
  }
  setEnabled(enabled) { this.state.enabled = enabled; if (!enabled) this.controller?.abort(); this.save(); this.onChange(); if (enabled) void this.sync(true); return this.status(); }
  sync(force = false) {
    if (!this.state.enabled || this.running || !force && this.state.lastAttemptAt && this.now() - this.state.lastAttemptAt < 30 * 60000) return Promise.resolve(this.status());
    this.task = this.run(); return this.task;
  }
  async run() {
    this.running = true; this.accountVerified = false; this.accountError = ""; this.currentImported = 0; this.state.lastAttemptAt = this.now(); this.state.error = ""; this.save(); this.onChange();
    this.controller = new AbortController();
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(8 * 60000)]);
    const seen = new Set(this.state.seen), imported = new Set(this.state.imported), pending = new Map(this.state.pending.map(item => [item.id, item]));
    const attempted = new Set();
    const checkpoint = () => { this.state.seen = [...seen].slice(-20000); this.state.imported = [...imported].slice(-20000); this.state.pending = [...pending.values()].slice(-2000); this.save(); };
    try {
      if (this.accountTask) { this.accountController.abort(); await this.accountTask; }
      signal.throwIfAborted();
      const previousAccountId = this.state.accountId;
      const credentials = await this.connect(signal);
      if (this.state.accountId !== previousAccountId) { seen.clear(); pending.clear(); }
      const importArticle = async item => {
        if (imported.has(item.id) || attempted.has(item.id)) return;
        attempted.add(item.id);
        pending.set(item.id, { id: item.id, tweetId: item.tweetId });
        try {
          signal.throwIfAborted();
          const full = await this.client.article(item, credentials, signal);
          const article = await this.extract(full, signal);
          while (this.library.busy) await delay(100, undefined, { signal });
          signal.throwIfAborted();
          const result = await this.library.add(full.url, article);
          if (!result.duplicate) this.currentImported += 1;
          imported.add(item.id); pending.delete(item.id); checkpoint(); this.onChange();
        } catch (error) {
          if (signal.aborted || ["X_AUTH_REQUIRED", "X_RATE_LIMITED", "X_API_CHANGED", "X_ACCOUNT_UNAVAILABLE"].includes(error.code)) throw error;
        }
      };
      for (const item of [...pending.values()]) await importArticle(item);
      let cursor = this.state.backfillCursor;
      for (let pageNumber = 0; pageNumber < this.maxPages; pageNumber++) {
        signal.throwIfAborted();
        const page = await this.client.page(cursor, credentials, signal);
        const pageIds = page.tweets.map(tweet => String(tweet.rest_id || tweet.legacy?.id_str || "")).filter(id => /^\d+$/.test(id));
        for (const item of [...page.articles].reverse()) await importArticle(item);
        pageIds.forEach(id => seen.add(id));
        const next = page.cursor && page.cursor !== cursor ? page.cursor : "";
        this.state.backfillCursor = next;
        checkpoint();
        if (!next) break;
        cursor = next;
        await delay(this.pause, undefined, { signal });
      }
      this.state.hasBaseline = true;
      this.state.lastSuccessAt = this.now();
      this.state.lastImported = this.currentImported;
      if (pending.size) this.state.error = "X_PARTIAL_IMPORT";
    } catch (error) { this.state.error = this.controller.signal.aborted ? "" : ["X_AUTH_REQUIRED", "X_RATE_LIMITED", "X_API_CHANGED", "X_ACCOUNT_UNAVAILABLE"].includes(error.code) ? error.code : "X_NETWORK_ERROR"; }
    finally { checkpoint(); this.running = false; this.onChange(); }
    return this.status();
  }
  close() { clearInterval(this.timer); this.controller?.abort(); this.accountController?.abort(); return Promise.all([this.task, this.accountTask]); }
}
module.exports = { XArticleSync };
