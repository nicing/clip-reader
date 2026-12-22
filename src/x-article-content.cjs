const { BrowserWindow, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

async function extractXArticle(item, signal) {
  const article = structuredClone(item.article);
  article.id ||= Buffer.from(`ArticleEntity:${item.id}`).toString("base64");
  if (!article.content_state?.blocks?.length && typeof article.plain_text === "string") article.content_state = { blocks: article.plain_text.split(/\n\s*\n/).map(text => ({ type: "unstyled", text })), entity_map: [] };
  if (!article.content_state?.blocks?.length) throw Object.assign(new Error("X_ARTICLE_UNAVAILABLE"), { code: "X_ARTICLE_UNAVAILABLE" });
  const tweet = { ...item.tweet, __typename: "Tweet", rest_id: item.tweetId, article: { article_results: { result: article } } };
  const serialized = JSON.stringify({ tweet, article: { ...article, __typename: "ArticleEntity" } }).replace(/</g, "\\u003c");
  if (Buffer.byteLength(serialized) > 16 * 1024 * 1024) throw Object.assign(new Error("X_ARTICLE_UNAVAILABLE"), { code: "X_ARTICLE_UNAVAILABLE" });
  const isolated = session.fromPartition(`x-article-parse-${item.tweetId}`, { cache: false });
  const window = new BrowserWindow({ show: false, webPreferences: { session: isolated, sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } });
  const abort = () => { if (!window.isDestroyed()) window.destroy(); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    await window.loadURL('data:text/html,<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'">');
    const extractor = fs.readFileSync(path.join(__dirname, "extract-article.js"), "utf8");
    const platform = fs.readFileSync(path.resolve(__dirname, "../generated/platform-capture.cjs"), "utf8");
    const result = await window.webContents.executeJavaScript(`${platform}\n${extractor}\nextractArticle(${JSON.stringify(`<script type="application/json">${serialized}</script>`)}, ${JSON.stringify(item.url)});`);
    if (!result) throw Object.assign(new Error("X_ARTICLE_UNAVAILABLE"), { code: "X_ARTICLE_UNAVAILABLE" });
    return { ...result, xArticleId: item.id };
  } finally { signal.removeEventListener("abort", abort); abort(); await isolated.closeAllConnections(); }
}
module.exports = { extractXArticle };
