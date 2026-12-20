const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");
const { workspacePage, readerPage } = require("./electron-ui.cjs");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-delete-loading-"));
  let application;
  try {
    const model = new ArticleLibrary(path.join(profile, "articles"), async (url) => ({ url, title: "Delete a loading article", text: "Readable article content. ".repeat(100), blocks: [{ type: "html", html: "<p>Readable article content.</p>".repeat(100) }] }));
    const { entry } = await model.add("https://example.com/loading");
    application = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [path.resolve(__dirname, "..")]), `--user-data-dir=${profile}`], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await application.evaluate(({ dialog, session }) => {
      globalThis.unexpectedDialogs = [];
      dialog.showMessageBox = async (...args) => {
        const options = args.at(-1);
        globalThis.unexpectedDialogs.push(options);
        return { response: 1 };
      };
      // Keep the Reader navigation pending while the shell remains usable.
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, () => {});
    });
    const shell = await workspacePage(application);
    const reader = await readerPage(application);
    assert.equal(await application.evaluate(({ webContents }) => webContents.getAllWebContents().find((contents) => contents.getURL().includes("/viewer/clip.html")).isLoading()), true);
    const result = await shell.evaluate((id) => window.clipHost.library.delete(id), entry.id);
    assert.deepEqual(result, { value: true });
    assert.deepEqual(model.list(), []);
    assert.equal(reader.url(), "about:blank");
    assert.equal(await reader.locator("audio,video").count(), 0);
    assert.deepEqual(await application.evaluate(() => globalThis.unexpectedDialogs), []);
    console.log("Deleting a still-loading article completes, unloads its Reader and shows no navigation error.");
  } finally {
    await application?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
