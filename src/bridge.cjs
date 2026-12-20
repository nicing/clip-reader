const http = require("node:http");
const crypto = require("node:crypto");
const createReaderService = require("../generated/reader-service.cjs");
const { TranslationCache } = require("./translation-cache.cjs");

async function startBridge({ locale, fetch, edgeTtsModule = require("../generated/lib/edge-tts.cjs") }) {
  const token = crypto.randomBytes(24).toString("hex");
  const prefix = `/${token}`;
  const service = createReaderService({ edgeTtsModule, fetch, basePath: prefix });
  const documents = new Map();
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/proxy") return createReaderService.serveProxy(req, res);
      if (!url.pathname.startsWith(`${prefix}/`)) {
        res.writeHead(404); res.end(); return;
      }
      let pathname = url.pathname.slice(prefix.length);
      let activeService = service;
      if (pathname.startsWith("/documents/")) {
        const id = pathname.split("/")[2];
        const context = documents.get(id);
        if (!context) { res.writeHead(404); res.end(); return; }
        activeService = context.service;
        pathname = pathname.slice(`/documents/${id}`.length);
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
        res.end(); return;
      }
      if (pathname === "/bridge/health" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
        res.end(JSON.stringify({ ok: true, locale, plugin: "clip-reader" })); return;
      }
      await activeService.handle(req, res, pathname, async () => {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 2 * 1024 * 1024) throw new Error("Reader request exceeds 2 MB.");
          chunks.push(chunk);
        }
        return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      });
    } catch (error) {
      if (!res.headersSent) res.writeHead(400, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify({ ok: false, error: error.message }));
    }
  });
  server.requestTimeout = 120_000;
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = server.address().port;
  return {
    port, origin: `http://127.0.0.1:${port}${prefix}`,
    document(filename, directory) {
      const id = crypto.createHash("sha256").update(filename).digest("hex");
      if (!documents.has(id)) {
        const cache = new TranslationCache(directory, fetch);
        const basePath = `${prefix}/documents/${id}`;
        documents.set(id, { cache, origin: `http://127.0.0.1:${port}${basePath}`, service: createReaderService({ edgeTtsModule, fetch: cache.fetch, basePath }) });
      }
      return documents.get(id);
    },
    forgetDocument(filename) {
      const id = crypto.createHash("sha256").update(filename).digest("hex");
      const context = documents.get(id);
      context?.cache.close(); context?.service.close(); documents.delete(id);
    },
    close() { for (const context of documents.values()) { context.cache.close(); context.service.close(); } documents.clear(); service.close(); server.closeAllConnections(); server.close(); },
  };
}

module.exports = { startBridge };
