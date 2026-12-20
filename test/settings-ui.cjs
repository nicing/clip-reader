const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { workspacePage, readerPage, captureReader } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-settings-ui-"));
  let app;
  try {
    fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "zh-CN" }));
    const fixture = path.join(profile, "article.clip");
    fs.writeFileSync(fixture, JSON.stringify({ title: "Settings window", text: "A readable article for the settings test." }));
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, fixture], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    const shell = await workspacePage(app);
    await readerPage(app);
    await app.evaluate(({ app }) => {
      const { XBookmarksClient } = process.getBuiltinModule("module").createRequire(`${app.getAppPath()}/src/main.cjs`)("./x-bookmarks.cjs");
      XBookmarksClient.prototype.login = async () => ({});
      XBookmarksClient.prototype.account = async () => ({ id: "1", username: "reader_test_123" });
    });
    const opened = app.waitForEvent("window"); await shell.locator("#settings").click();
    const panel = await opened; await panel.locator("#language").waitFor();
    await panel.waitForFunction(() => document.getElementById("x-sync-account").textContent.includes("@reader_test_123"));
    await app.evaluate(({ webContents }) => webContents.getAllWebContents().forEach((contents) => contents.setBackgroundThrottling(false)));
    const window = await app.browserWindow(panel);
    assert.equal(await window.evaluate((window) => window.getTitle()), "设置");
    const windowId = await window.evaluate((window) => window.id);
    assert.deepEqual(await window.evaluate((window) => ({ size: window.getContentSize(), resizable: window.isResizable(), minimizable: window.isMinimizable() })), { size: [650, 600], resizable: false, minimizable: true });
    const geometry = await panel.evaluate(() => {
      const b = document.getElementById("panel-content").getBoundingClientRect();
      return { card: { x: b.x, y: b.y, width: b.width, height: b.height }, radius: getComputedStyle(document.getElementById("panel-content")).borderRadius, tiles: [...document.querySelectorAll(".setting-tile")].map((node) => { const b = node.getBoundingClientRect(); return { x: b.x, width: b.width, height: b.height }; }), language: document.getElementById("language").getBoundingClientRect().width, segments: document.getElementById("appearance").getBoundingClientRect().width };
    });
    assert.deepEqual(geometry, { card: { x: 8, y: 8, width: 634, height: 584 }, radius: "14px", tiles: Array.from({ length: 5 }, () => ({ x: 36, width: 578, height: 72 })), language: 144, segments: 273 });
    const checkCopy = async () => assert.equal(await panel.evaluate(() => [...document.querySelectorAll(".setting-tile")].every((tile) => {
      const copy = tile.querySelector(".setting-copy").getBoundingClientRect();
      const control = tile.lastElementChild.getBoundingClientRect();
      const description = tile.querySelector("p");
      return copy.right + 12 <= control.left && description.scrollWidth <= description.clientWidth;
    })), true, "descriptions must fit without overlapping their controls");
    await checkCopy();
    await captureReader(app, panel, path.join(root, "test-results/settings-reference-light.png"));
    await panel.locator('#appearance input[value="dark"]').check();
    await panel.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    assert.equal(await panel.locator('#appearance input:checked').count(), 1);
    await panel.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await captureReader(app, panel, path.join(root, "test-results/settings-reference-dark.png"));
    await panel.locator("#language").selectOption("en"); await shell.waitForFunction(() => document.getElementById("heading").textContent === "Articles");
    await checkCopy();
    assert.equal(await window.evaluate((window) => window.getTitle()), "Settings");
    await panel.locator('#appearance input[value="light"]').focus(); await panel.keyboard.press("ArrowRight");
    assert.equal(await panel.locator('#appearance input[value="dark"]').isChecked(), true);
    await panel.locator("#open-shortcuts").click(); await panel.locator("#settings-shortcuts[open]").waitFor();
    await panel.keyboard.press("Escape"); await panel.locator("#settings-shortcuts:not([open])").waitFor({ state: "attached" });
    await panel.evaluate(() => window.clipHost.panelAction("close"));
    await shell.waitForFunction(() => document.getElementById("settings").getAttribute("aria-pressed") === "false");
    assert.equal(panel.isClosed(), false, "closing settings must retain its window");
    await shell.locator("#settings").click();
    await shell.waitForFunction(() => document.getElementById("settings").getAttribute("aria-pressed") === "true");
    assert.equal(await window.evaluate((window) => window.id), windowId);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2);
    const spacing = await shell.evaluate(() => { const card = document.getElementById("reader-area").getBoundingClientRect(); return { top: card.top, bottom: innerHeight - card.bottom, right: innerWidth - card.right }; });
    assert.deepEqual(spacing, { top: 8, bottom: 8, right: 8 });
    console.log("Settings: exact 650 × 600 content, card/row/control geometry, light/dark, Chinese/English, keyboard segments, shortcut overlay and reusable window; workspace margins match.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
