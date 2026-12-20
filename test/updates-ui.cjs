const { _electron: electron } = require("playwright-core");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert/strict");
const { workspacePage } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-update-ui-"));
  fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ language: "zh-CN", appearance: "light" }));
  let app;
  try {
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    const shell = await workspacePage(app);
    await app.evaluate(({ app, session }) => {
      const require = process.getBuiltinModule("module").createRequire(`${app.getAppPath()}/src/main.cjs`);
      require("./x-bookmarks.cjs").XBookmarksClient.prototype.login = async () => { throw new Error("X_AUTH_REQUIRED"); };
      const updater = require("electron-updater").autoUpdater;
      globalThis.updateCalls = [];
      updater.checkForUpdates = async () => { updateCalls.push("check"); updater.emit("update-available", { version: "0.2.0" }); };
      updater.downloadUpdate = async () => { updateCalls.push("download"); updater.emit("download-progress", { percent: 42 }); await new Promise(resolve => { globalThis.finishUpdateDownload = resolve; }); updater.emit("update-downloaded", { version: "0.2.0" }); };
      updater.quitAndInstall = () => { updateCalls.push("install"); };
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_, callback) => callback({ cancel: true }));
    });
    const opened = app.waitForEvent("window"); await shell.locator("#settings").click();
    const panel = await opened; await panel.locator("#updates-version").waitFor();
    assert.match(await panel.locator("#updates-version").innerText(), /Clip Reader/);
    if (!process.env.CLIP_READER_EXECUTABLE) assert.equal(await panel.locator("#update-action").isDisabled(), true);
    await app.evaluate(({ app }) => process.getBuiltinModule("module").createRequire(`${app.getAppPath()}/src/main.cjs`)("electron-updater").autoUpdater.emit("update-not-available", {}));
    await panel.locator("#update-action").click();
    await panel.waitForFunction(() => document.getElementById("updates-status").textContent.includes("0.2.0"));
    assert.equal(await panel.locator("#update-action").innerText(), "下载更新");
    assert.deepEqual(await app.evaluate(() => globalThis.updateCalls), ["check"]);
    void panel.locator("#update-action").click();
    await panel.waitForFunction(() => document.getElementById("updates-status").textContent.includes("42%"));
    assert.equal(await panel.locator("#update-action").isDisabled(), true);
    await app.evaluate(() => globalThis.finishUpdateDownload());
    await panel.waitForFunction(() => document.getElementById("update-action").textContent === "重启并安装");
    await panel.locator("#update-action").click();
    assert.deepEqual(await app.evaluate(() => globalThis.updateCalls), ["check", "download", "install"]);
    assert.equal(await panel.locator("#update-action").isDisabled(), true);
    assert.ok(await panel.evaluate(() => { const card = document.getElementById("panel-content"); return getComputedStyle(card).overflowY === "auto" && card.scrollHeight > card.clientHeight; }), "every settings group remains reachable");
    const denied = await shell.evaluate(() => window.clipHost.update("setFeedURL")); assert.match(denied.error, /Unknown/);
    console.log("Settings check/download/progress/restart controls, explicit user actions, scroll reachability and IPC action boundaries pass.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
