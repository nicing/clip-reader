const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { workspacePage, readerPage, captureReader } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-sidebar-idle-"));
  const filename = path.join(profile, "article.clip");
  fs.writeFileSync(filename, JSON.stringify({ title: "Shared idle controls", text: "The sidebar button and Reader toolbar should fade together. ".repeat(60) }));
  let app;
  try {
    app = await electron.launch({ args: [root, `--user-data-dir=${profile}`, filename], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    const shell = await workspacePage(app);
    const reader = await readerPage(app);
    await reader.locator("#viewerToolbar").waitFor();
    if (await shell.locator("#sidebar-toggle").getAttribute("aria-expanded") === "true") await shell.locator("#sidebar-toggle").click();
    const toggle = reader.locator("#reader-sidebar-toggle");
    await toggle.waitFor({ state: "visible" });
    const toolbar = reader.locator("#viewerToolbar");
    const idle = () => reader.waitForFunction(() => {
      const toolbar = document.getElementById("viewerToolbar"), toggle = document.getElementById("reader-sidebar-toggle");
      return toolbar.classList.contains("is-idle") && getComputedStyle(toolbar).opacity === "0.5" && getComputedStyle(toggle).opacity === "0.5";
    });
    const awake = () => reader.waitForFunction(() => {
      const toolbar = document.getElementById("viewerToolbar"), toggle = document.getElementById("reader-sidebar-toggle");
      return !toolbar.classList.contains("is-idle") && getComputedStyle(toolbar).opacity === "1" && getComputedStyle(toggle).opacity === "1";
    });
    await idle();
    assert.equal(await toggle.evaluate(element => getComputedStyle(element).transitionDuration), await toolbar.evaluate(element => getComputedStyle(element).transitionDuration.split(", ").at(-1)));
    await captureReader(app, reader, path.join(root, "test-results/sidebar-idle.png"));
    await toggle.hover(); await awake();
    await captureReader(app, reader, path.join(root, "test-results/sidebar-awake.png"));
    await reader.mouse.move(300, 120); await idle();
    await toolbar.hover(); await awake();
    await reader.mouse.move(300, 120); await idle();
    await reader.keyboard.press("Tab");
    for (let attempt = 0; attempt < 15 && !await toggle.evaluate(element => element === document.activeElement); attempt++) await reader.keyboard.press("Tab");
    assert.equal(await toggle.evaluate(element => element === document.activeElement && element.matches(":focus-visible")), true);
    await awake();
    await reader.waitForTimeout(2300); await awake();
    await reader.keyboard.press("Tab");
    await reader.locator(".title").click(); await idle();
    await toggle.click();
    await shell.waitForFunction(() => document.getElementById("sidebar-toggle").getAttribute("aria-expanded") === "true");
    assert.equal(await toggle.isVisible(), false);
    await shell.locator("#sidebar-toggle").click(); await toggle.waitFor({ state: "visible" }); await idle();
    await reader.reload(); await reader.locator("#viewerToolbar").waitFor(); await toggle.waitFor({ state: "visible" }); await idle();
    await toggle.hover(); await awake();
    console.log("Sidebar toggle and Reader toolbar share 50% idle opacity, 0.2s transitions, pointer wake, keyboard focus, sidebar clicks and reload behavior.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
