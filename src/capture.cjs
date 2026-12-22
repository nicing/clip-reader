const { BrowserWindow, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { articleURL } = require("./library.cjs");
const { youtubeVideoId, xPostId, captureYouTube, captureXVideo, captureXEmbed } = require("./video-capture.cjs");

const MAX_HTML_BYTES = 8 * 1024 * 1024;
const failure = (code, message) => Object.assign(new Error(message || code), { code });
let importSession;

async function captureArticle(input, signal, resolveXArticle) {
  const url = articleURL(input);
  const x = Boolean(xPostId(url));
  if (!importSession) {
    importSession = session.fromPartition("clip-article-import", { cache: false });
    importSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    importSession.setPermissionCheckHandler(() => false);
    importSession.on("will-download", (event) => event.preventDefault());
  }
  const isolated = importSession;
  const timeout = AbortSignal.timeout(x && resolveXArticle ? 70000 : 25000);
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let worker;
  const stop = () => { if (worker && !worker.isDestroyed()) worker.destroy(); };
  abort.addEventListener("abort", stop, { once: true });
  async function request(input, options = {}) {
    let url = articleURL(input), redirectError;
    let redirects = 0;
    const requestSignal = AbortSignal.any([abort, ...(options.signal ? [options.signal] : []), ...(options.timeout ? [AbortSignal.timeout(options.timeout)] : [])]);
    const checkURL = value => { const checked = articleURL(value); if (options.hosts && !options.hosts.includes(new URL(checked).hostname)) throw failure("REDIRECT"); return checked; };
    checkURL(url);
    // Chromium fetch cancels manual redirects and its Response.url is not the
    // final URL. Observe this isolated request to validate and retain each hop.
    isolated.webRequest.onBeforeRedirect((details) => {
      try {
        url = checkURL(details.redirectURL);
        if (++redirects > 5) redirectError = failure("REDIRECT");
      } catch (error) { redirectError = error; }
    });
    isolated.webRequest.onBeforeRequest((details, callback) => {
      if (/^https?:/.test(details.url)) try { checkURL(details.url); } catch (error) { redirectError = error; }
      callback({ cancel: Boolean(redirectError) });
    });
    let response;
    try { response = await isolated.fetch(url, { credentials: "omit", signal: requestSignal, headers: { Accept: "text/html,application/xhtml+xml,application/json" } }); }
    catch (error) { throw redirectError || error; }
    if (redirectError) { await response.body?.cancel(); throw redirectError; }
    if (!response.ok) { await response.body?.cancel(); throw failure("HTTP_ERROR", `HTTP ${response.status}`); }
    const contentType = response.headers.get("content-type") || "";
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > (options.maxBytes || MAX_HTML_BYTES)) { await reader.cancel(); throw failure("TOO_LARGE"); }
      chunks.push(Buffer.from(value));
    }
    const bytes = Buffer.concat(chunks);
    const charset = contentType.match(/charset\s*=\s*["']?([^;\s"']+)/i)?.[1] || bytes.subarray(0, 8192).toString("ascii").match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1] || "utf-8";
    let body;
    try { body = new TextDecoder(charset).decode(bytes); } catch { body = bytes.toString("utf8"); }
    return { body, contentType, url };
  }
  async function inspect(name, ...args) {
    if (!worker) {
      worker = new BrowserWindow({ show: false, webPreferences: { session: isolated, sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } });
      worker.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      worker.webContents.on("will-navigate", (event) => event.preventDefault());
      if (abort.aborted) throw failure("TIMEOUT");
      isolated.webRequest.onBeforeRedirect(null); isolated.webRequest.onBeforeRequest(null);
      await worker.loadURL('data:text/html,<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; img-src \'none\'; connect-src \'none\'">');
      const readability = fs.readFileSync(path.resolve(__dirname, "../generated/Readability.js"), "utf8");
      const platform = fs.readFileSync(path.resolve(__dirname, "../generated/platform-capture.cjs"), "utf8");
      const extract = fs.readFileSync(path.join(__dirname, "extract-article.js"), "utf8");
      const video = fs.readFileSync(path.join(__dirname, "extract-video.js"), "utf8");
      await worker.webContents.executeJavaScript(`${readability}\n${platform}\n${extract}\n${video}`);
    }
    abort.throwIfAborted();
    return worker.webContents.executeJavaScript(`${name}(...${JSON.stringify(args)})`);
  }
  try {
    let article;
    if (youtubeVideoId(url)) article = await captureYouTube(url, request, inspect);
    else {
      const articleShare = x && new URL(url).pathname.includes("/article/");
      if (x && resolveXArticle) article = await resolveXArticle(xPostId(url), abort, articleShare);
      if (!article && articleShare) throw failure("X_ARTICLE_UNAVAILABLE");
      if (!article && x) article = await captureXVideo(url, request);
      if (!article) {
        let page;
        try { page = await request(url, x ? { timeout: 8000 } : {}); }
        catch (error) { if (!x) throw error; }
        if (page) {
          if (page.contentType && !/text\/html|application\/xhtml\+xml/i.test(page.contentType)) throw failure("NOT_HTML");
          article = await inspect("extractArticle", page.body, page.url);
        }
        if (!article && x) {
          if (await inspect("isXArticlePreview", page?.body || "", url)) throw failure("X_ARTICLE_UNAVAILABLE");
          article = await captureXEmbed(url, request, inspect);
        }
      }
    }
    abort.throwIfAborted();
    if (!article) throw failure("NO_ARTICLE");
    return article;
  } catch (error) {
    if (abort.aborted) throw failure("TIMEOUT");
    if (error.code && !String(error.code).startsWith("net::")) throw error;
    throw failure("NETWORK_ERROR", error.message);
  } finally {
    abort.removeEventListener("abort", stop);
    if (worker && !worker.isDestroyed()) worker.destroy();
    isolated.webRequest.onBeforeRedirect(null);
    isolated.webRequest.onBeforeRequest(null);
    await isolated.closeAllConnections();
    await isolated.clearStorageData();
  }
}

module.exports = { captureArticle };
