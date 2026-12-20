const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const endpoint = "https://translate.googleapis.com/translate_a/single";
const normalizeText = (text) => String(text || "").replace(/\u200B/g, "").replace(/\r\n/g, "\n").trim();
function translationLanguage(locale) {
  const language = String(locale || "en").replaceAll("_", "-");
  if (/^zh/i.test(language)) return /(?:TW|HK|MO|Hant)/i.test(language) ? "zh-TW" : "zh-CN";
  return language.split("-")[0].toLowerCase() || "en";
}
function translationURL(content, targetLang) {
  return `${endpoint}?${new URLSearchParams({ client: "gtx", sl: "auto", tl: targetLang, dt: "t", dj: "1", q: normalizeText(content) })}`;
}
function translatedText(payload) {
  if (!Array.isArray(payload?.sentences) || !payload.sentences.length || payload.sentences.some((item) => typeof item?.trans !== "string")) return "";
  return payload.sentences.map((item) => item.trans).join("");
}

class TranslationCache {
  constructor(directory, fetch) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (fs.lstatSync(directory).isSymbolicLink()) throw new Error("Translation storage must not be a symbolic link.");
    this.directory = fs.realpathSync(directory);
    this.upstream = fetch;
    this.controller = new AbortController();
    this.memory = new Map();
    this.fetch = this.fetch.bind(this);
  }
  filename(input) {
    const url = new URL(input);
    if (`${url.origin}${url.pathname}` !== endpoint) return null;
    const source = url.searchParams.get("sl") || "auto";
    const target = url.searchParams.get("tl");
    const content = normalizeText(url.searchParams.get("q"));
    if (!target || !content) return null;
    const hash = crypto.createHash("sha256").update(JSON.stringify([source, target, content])).digest("hex");
    return path.join(this.directory, `${hash}.json`);
  }
  read(filename) {
    if (!filename) return null;
    if (this.memory.has(filename)) return this.memory.get(filename);
    let fd;
    try {
      fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const info = fs.fstatSync(fd);
      if (!info.isFile() || info.size > 4 * 1024 * 1024) return null;
      const payload = JSON.parse(fs.readFileSync(fd, "utf8"));
      return translatedText(payload) ? payload : null;
    } catch { return null; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  cachedTitle(title, language) { return translatedText(this.read(this.filename(translationURL(title, language)))); }
  async translateTitle(title, language) {
    const response = await this.fetch(translationURL(title, language), { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`Translation failed: HTTP ${response.status}`);
    const result = translatedText(await response.json());
    if (!result) throw new Error("Translation returned no text.");
    return result;
  }
  async fetch(input, options = {}) {
    const signal = AbortSignal.any([this.controller.signal, ...(options.signal ? [options.signal] : [])]);
    signal.throwIfAborted();
    const filename = this.filename(input);
    const cached = this.read(filename);
    if (cached) return Response.json(cached);
    const response = await this.upstream(input, { ...options, signal });
    if (!filename || !response.ok) return response;
    const payload = await response.clone().json();
    if (!translatedText(payload)) throw new Error("Translation returned no text.");
    signal.throwIfAborted();
    this.memory.set(filename, payload);
    const temporary = path.join(this.directory, `.translation-${crypto.randomUUID()}`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(payload), { mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, filename);
    } catch { /* A disk failure must not discard a usable online translation. */ }
    finally { try { fs.rmSync(temporary, { force: true }); } catch {} }
    return response;
  }
  close() { this.controller.abort(); }
}

module.exports = { TranslationCache, translationLanguage };
