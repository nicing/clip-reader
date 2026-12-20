const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");
const { workspacePage, readerPage } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-article-read-loading-"));
  const model = new ArticleLibrary(path.join(profile, "articles"), async () => {});
  const bootstrap = path.join(profile, "bootstrap.clip");
  fs.writeFileSync(bootstrap, JSON.stringify({ title: "Bootstrap Reader", text: "The current document remains separate from the unread article." }));
  const article = { url: "https://example.com/read-loading", title: "Unread article", text: "Opening an article must succeed before it is marked as read.", blocks: [{ type: "html", html: "<p>Opening an article must succeed before it is marked as read.</p>" }] };
  const { entry } = await model.add(article.url, article);
  let application;
  try {
    application = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, bootstrap], env: { ...process.env, CLIP_READER_HEADLESS: "1", CLIP_READER_LOCALE: "en" } });
    await application.evaluate(({ net, dialog, session }) => {
      const originalFetch = net.fetch.bind(net);
      net.fetch = (url, options) => new URL(url).hostname === "translate.googleapis.com"
        ? Promise.resolve(Response.json({ src: "en", sentences: [{ trans: new URL(url).searchParams.get("q") }] }))
        : originalFetch(url, options);
      globalThis.readTestDialogs = [];
      dialog.showMessageBox = async (...args) => { globalThis.readTestDialogs.push(args.at(-1)); return { response: 0 }; };
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_details, callback) => callback({ cancel: true }));
    });
    const shell = await workspacePage(application);
    const reader = await readerPage(application);
    await reader.locator(".title").filter({ hasText: "Bootstrap Reader" }).waitFor();
    assert.equal(model.entry(entry.id).read, false);

    await application.evaluate(({ session }) => {
      globalThis.readTestHeldCallbacks = [];
      globalThis.readTestFontHeld = new Promise(resolve => {
        session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_details, callback) => {
          globalThis.readTestHeldCallbacks.push(callback);
          resolve();
        });
      });
    });
    await shell.evaluate(id => {
      window.readTestSettled = [];
      window.readTestFirst = window.clipHost.library.open(id).then(result => { window.readTestSettled.push("first"); return result; });
    }, entry.id);
    await application.evaluate(() => Promise.race([globalThis.readTestFontHeld, new Promise((_, reject) => setTimeout(() => reject(new Error("Reader font request was not intercepted")), 5000))]));
    await shell.evaluate(id => {
      window.readTestSecond = window.clipHost.library.open(id).then(result => { window.readTestSettled.push("second"); return result; });
    }, entry.id);
    // Give an incorrectly resolved second open time to update metadata while
    // the first navigation is deliberately held by the pending stylesheet.
    await shell.waitForTimeout(100);
    assert.equal(await application.evaluate(({ webContents }) => webContents.getAllWebContents().find(contents => contents.getURL().includes("/viewer/clip.html")).isLoading()), true);
    assert.equal(model.entry(entry.id).read, false, "concurrent opens must not mark a pending navigation as read");
    assert.deepEqual(await shell.evaluate(() => window.readTestSettled), [], "both opens must await the same pending navigation");

    await application.evaluate(({ webContents }) => webContents.getAllWebContents().find(contents => contents.getURL().includes("/viewer/clip.html")).stop());
    await shell.waitForFunction(() => window.readTestSettled.length === 2, {}, { timeout: 5000 });
    assert.deepEqual(await shell.evaluate(() => Promise.all([window.readTestFirst, window.readTestSecond])), [{ value: { cancelled: true } }, { value: { cancelled: true } }]);
    assert.equal(model.entry(entry.id).read, false, "cancelled navigation must leave the article unread");

    await application.evaluate(({ session }) => {
      for (const callback of globalThis.readTestHeldCallbacks.splice(0)) { try { callback({ cancel: true }); } catch {} }
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_details, callback) => callback({ cancel: true }));
    });
    const reopened = await shell.evaluate(id => window.clipHost.library.open(id), entry.id);
    assert.equal(reopened.value.id, entry.id);
    await reader.locator(".title").filter({ hasText: article.title }).waitFor();
    assert.equal(model.entry(entry.id).read, true, "retrying the cancelled document must load it successfully before marking it read");
    assert.deepEqual(await application.evaluate(() => globalThis.readTestDialogs), []);
    console.log("Concurrent opens remain unread while loading; cancellation preserves unread state; a successful retry marks the article read.");
  } finally {
    if (application) {
      await application.evaluate(({ webContents }) => {
        for (const callback of globalThis.readTestHeldCallbacks || []) { try { callback({ cancel: true }); } catch {} }
        for (const contents of webContents.getAllWebContents()) if (contents.getURL().includes("/viewer/clip.html") && contents.isLoading()) contents.stop();
      }).catch(() => {});
      await application.close();
    }
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
