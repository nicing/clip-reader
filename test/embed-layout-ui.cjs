const { _electron: electron } = require("playwright-core");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert/strict");
const { workspacePage, readerPage } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-embed-layout-"));
  const filename = path.join(profile, "embed.clip");
  fs.writeFileSync(filename, JSON.stringify({ title: "Long title ".repeat(50), source: "youtube", text: "Video", blocks: [{ type: "embed", provider: "youtube", url: "https://www.youtube.com/embed/CMGAydfwqWs" }] }));
  let app;
  try {
    app = await electron.launch({ args: [root, `--user-data-dir=${profile}`], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await workspacePage(app);
    await app.evaluate(({ session }) => {
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*", "https://www.youtube.com/iframe_api"] }, (_, callback) => callback({ cancel: true }));
      session.defaultSession.protocol.handle("https", request => {
        const url = new URL(request.url);
        if (url.hostname === "www.youtube.com" && url.pathname.startsWith("/embed/")) return new Response('<title>Official player fixture</title><body><button>Play</button>', { headers: { "Content-Type": "text/html" } });
        if (url.hostname === "platform.twitter.com") return new Response('<body><p>X post fixture</p></body>', { headers: { "Content-Type": "text/html" } });
        return new Response("", { status: 404 });
      });
    });
    await app.evaluate(({ app }, filename) => app.emit("open-file", { preventDefault() {} }, filename), filename);
    const reader = await readerPage(app);
    await reader.locator(".youtube-frame").waitFor();
    assert.equal(await reader.locator(".youtube-frame").getAttribute("loading"), "eager");
    assert.match(await reader.locator(".youtube-frame").getAttribute("src"), /^https:\/\/www.youtube.com\/embed\/CMGAydfwqWs/);
    await reader.waitForFunction(() => document.querySelector("iframe").contentWindow !== null);
    await reader.locator(".youtube-frame").contentFrame().locator("button").waitFor();
    const youtube = reader.frames().find(frame => frame.url().includes("youtube.com/embed"));
    assert.match(await youtube.locator("title").textContent(), /fixture/);

    fs.writeFileSync(filename, JSON.stringify({ title: "X post", source: "x", text: "Video", blocks: [{ type: "quote", url: "https://x.com/benyuls/status/2135018283367858422" }] }));
    await app.evaluate(({ app }, filename) => app.emit("open-file", { preventDefault() {} }, filename), filename);
    await reader.locator(".quote-frame").waitFor();
    const resize = async ({ origin = "https://platform.twitter.com", source = "frame", width = 550, height = 900, method = "twttr.private.resize" } = {}) => reader.evaluate(options => {
      const frame = document.querySelector(".quote-frame");
      window.dispatchEvent(new MessageEvent("message", { origin: options.origin, source: options.source === "frame" ? frame.contentWindow : window, data: { "twttr.embed": { method: options.method, params: [{ width: options.width, height: options.height }] } } }));
      return frame.closest(".quote-frame-wrap").getBoundingClientRect().height;
    }, { origin, source, width, height, method });
    assert.equal(await resize(), 900);
    assert.equal(await resize({ height: 1200.4 }), 1201, "late media layout can increase the post height");
    assert.equal(await resize({ origin: "https://example.com", height: 999 }), 1201);
    assert.equal(await resize({ source: "parent", height: 999 }), 1201);
    assert.equal(await resize({ height: 999, method: "twttr.private.click" }), 1201);
    for (const height of [0, -1, Infinity, 20001, "500"]) assert.equal(await resize({ height }), 1201);
    assert.equal(await resize({ height: 696 }), 696, "height can shrink after media or width changes");
    await reader.evaluate(() => { document.querySelector(".content").style.maxWidth = "320px"; });
    assert.ok(await reader.locator(".quote-frame").evaluate(frame => frame.clientWidth <= 320), "post width stays inside narrow Reader content");
    await resize({ width: 320, height: 900 });
    await reader.evaluate(() => { document.querySelector(".content").style.maxWidth = ""; });
    assert.equal(await reader.locator(".quote-frame").evaluate(frame => frame.clientWidth), 550, "expanding the Reader restores the post width");
    console.log("YouTube loads eagerly even under a long title, and X resize messages fit content while rejecting wrong origins, senders and invalid sizes.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
