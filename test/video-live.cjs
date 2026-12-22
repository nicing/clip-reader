const { _electron: electron } = require("playwright-core");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert/strict");
const { workspacePage, readerPage, captureWorkspace } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-video-live-"));
  const bootstrap = path.join(profile, "bootstrap.clip"); fs.writeFileSync(bootstrap, JSON.stringify({ title: "Video live check", text: "Local launch fixture." }));
  fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "en" }));
  let app;
  const report = [];
  try {
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, bootstrap], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ net, session, webContents, app }) => {
      for (const contents of webContents.getAllWebContents()) contents.setAudioMuted(true);
      app.on("web-contents-created", (_, contents) => contents.setAudioMuted(true));
      const fetch = net.fetch.bind(net);
      net.fetch = (input, options) => new URL(input).hostname === "translate.googleapis.com" ? Promise.resolve(Response.json({ src: "en", sentences: [{ trans: new URL(input).searchParams.get("q") }] })) : fetch(input, options);
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_, callback) => callback({ cancel: true }));
      globalThis.videoPlayerRequests = [];
      session.defaultSession.webRequest.onSendHeaders({ urls: ["https://www.youtube.com/embed/*"] }, details => {
        globalThis.videoPlayerRequests.push({ url: details.url, referer: Object.entries(details.requestHeaders).find(([key]) => key.toLowerCase() === "referer")?.[1] });
      });
      const isolated = session.fromPartition("clip-article-import"), original = isolated.fetch.bind(isolated);
      globalThis.videoImportRequests = [];
      const beforeRequest = isolated.webRequest.onBeforeRequest.bind(isolated.webRequest);
      isolated.webRequest.onBeforeRequest = listener => beforeRequest(listener && ((details, callback) => listener(details, result => {
        if (result.cancel) { const url = new URL(details.url); globalThis.videoImportRequests.push({ blocked: url.origin + url.pathname }); }
        callback(result);
      })));
      isolated.fetch = async (...args) => {
        const url = new URL(args[0]), request = { url: url.origin + url.pathname };
        globalThis.videoImportRequests.push(request);
        try { const response = await original(...args); request.status = response.status; return response; }
        catch (error) { request.error = error.message; throw error; }
      };
    });
    const shell = await workspacePage(app);
    if (process.env.CLIP_VIDEO_VISIBLE) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
    for (const [provider, url] of [["youtube", process.env.CLIP_YOUTUBE_URL || "https://www.youtube.com/watch?v=VZLZCx-bZBo&pp=ugUEEgJlbg%3D%3D"], ["x", "https://x.com/bndrw88/status/2134160684900602063"]]) {
      if (process.env.CLIP_VIDEO_PROVIDER && process.env.CLIP_VIDEO_PROVIDER !== provider) continue;
      const started = Date.now();
      const saved = await shell.evaluate(url => window.clipHost.library.add(url), url);
      if (saved.error) { report.push({ provider, importError: saved.error, requests: await app.evaluate(() => globalThis.videoImportRequests) }); console.log(JSON.stringify(report.at(-1))); continue; }
      const data = JSON.parse(fs.readFileSync(path.join(profile, "articles", saved.value.entry.id, "article.clip"), "utf8"));
      const item = { provider, title: data.title, source: data.source, textCharacters: data.text.length, blocks: data.blocks.map(block => ({ type: block.type, provider: block.provider })), importMs: Date.now() - started };
      console.log(JSON.stringify({ phase: "saved", ...item }));
      await shell.evaluate(id => window.clipHost.library.open(id), saved.value.entry.id);
      console.log(JSON.stringify({ phase: "opened", provider }));
      const reader = await readerPage(app);
      await reader.locator(provider === "youtube" ? ".youtube-frame" : "iframe.quote-frame,video.video").first().waitFor();
      try {
        let videoFrame;
        for (let attempt = 0; attempt < 100 && !videoFrame; attempt++) {
          for (const frame of reader.frames()) {
            if (frame !== reader.mainFrame() && !/^https?:/.test(frame.url())) continue;
            if (await Promise.race([frame.locator("video").count().catch(() => 0), new Promise(resolve => setTimeout(() => resolve(0), 500))])) { videoFrame = frame; break; }
          }
          if (!videoFrame) await new Promise(resolve => setTimeout(resolve, 200));
        }
        if (!videoFrame) throw new Error("Player did not create a video element.");
        await videoFrame.evaluate(() => { document.querySelector("video").muted = true; });
        if (provider === "youtube") await reader.locator("#playAudioButton").click({ timeout: 10000 });
        else {
          const playButton = videoFrame.locator('[data-testid="playButton"],button[aria-label*="Play"],button[aria-label*="播放"]');
          if (await playButton.first().waitFor({ state: "visible", timeout: 5000 }).then(() => true).catch(() => false)) await playButton.first().click({ timeout: 10000 });
          else await videoFrame.evaluate(() => { void document.querySelector("video").play().catch(() => {}); });
        }
        await videoFrame.waitForFunction(() => { const video = document.querySelector("video"); return video.currentTime > .2 && video.readyState >= 2; }, null, { timeout: 15000 });
        item.playback = await videoFrame.evaluate(() => { const video = document.querySelector("video"); video.pause(); return { currentTime: video.currentTime, readyState: video.readyState, videoWidth: video.videoWidth }; });
        if (provider === "youtube") {
          item.playerRequests = await app.evaluate(() => globalThis.videoPlayerRequests);
          assert.ok(item.playerRequests.some(request => request.referer === "https://com.nicing.clip-reader/"));
        }
      } catch (error) {
        item.playbackError = error.message.split("\n")[0];
        item.frames = [];
        for (const frame of reader.frames()) if (/youtube\.com\/embed|platform\.twitter\.com/.test(frame.url())) item.frames.push({ url: frame.url(), text: await frame.locator("body").innerText({ timeout: 2000 }).then(text => text.slice(0, 350)).catch(() => "unavailable") });
      }
      report.push(item); console.log(JSON.stringify(item));
      await Promise.race([captureWorkspace(app, shell, path.join(root, `test-results/${provider}-video-live.png`)), new Promise((_, reject) => setTimeout(() => reject(new Error("Video screenshot timed out.")), 10000))]).catch(error => console.log(error.message));
    }
    fs.writeFileSync(path.join(root, "test-results/video-live-report.json"), JSON.stringify(report, null, 2));
    if (report.some(item => item.importError || item.playbackError)) process.exitCode = 1;
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
