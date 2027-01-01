const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { workspacePage, readerPage } = require("./electron-ui.cjs");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-sidebar-zoom-"));
  const filename = path.join(profile, "article.clip");
  fs.writeFileSync(filename, JSON.stringify({ title: "Sidebar zoom", text: "The native Reader must align with its shell at every zoom level." }));
  let application;
  try {
    application = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [path.resolve(__dirname, "..")]), `--user-data-dir=${profile}`, filename], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await application.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_details, callback) => callback({ cancel: true })));
    const shell = await workspacePage(application);
    await shell.locator("#sidebar-toggle").waitFor();
    const reader = await readerPage(application);
    await reader.reload();
    await reader.locator(".title").waitFor();
    const layout = () => reader.evaluate(() => {
      const card = document.querySelector(".card").getBoundingClientRect();
      const content = document.querySelector(".content").getBoundingClientRect();
      return { viewport: innerWidth, width: content.width, left: content.left - card.left, right: card.right - content.right };
    });
    await reader.evaluate(() => { window.sidebarLayoutProof = true; });
    for (const width of [1060, 1440, 780]) {
      await application.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 744), width);
      await reader.waitForFunction((width) => Math.abs(innerWidth - width) < 2, Math.round(await shell.locator("#reader-area").evaluate((element) => element.getBoundingClientRect().width)));
      const before = await layout();
      await shell.locator("#sidebar-toggle").click();
      await reader.waitForFunction((width) => innerWidth > width, before.viewport);
      const after = await layout();
      for (const state of [before, after]) assert.ok(Math.abs(state.left - state.right) <= 1, "article gutters must stay symmetric");
      assert.ok(Math.abs(before.left - after.left) <= 1, `sidebar toggle must preserve gutters: ${JSON.stringify({ before, after })}`);
      assert.ok(Math.abs((after.width - before.width) - (after.viewport - before.viewport)) <= 1, "article must absorb the space released by the sidebar");
      assert.equal(await reader.evaluate(() => window.sidebarLayoutProof), true, "sidebar toggles must not reload the article");
      await reader.locator("#reader-sidebar-toggle").click();
      await reader.waitForFunction((width) => innerWidth === width, before.viewport);
      assert.deepEqual(await layout(), before);
    }
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 744));
    await reader.waitForFunction(() => innerWidth === 1200);
    await reader.locator("#typographyToggle").click();
    const gutterBeforeSteps = (await layout()).left;
    for (let step = 0; step < 4; step++) {
      await reader.locator('[data-step-control="width"][data-step-dir="-1"]').click();
      assert.equal((await layout()).left, gutterBeforeSteps + (step + 1) * 16, "the left button must increase both gutters by exactly one step and narrow the article");
    }
    await reader.keyboard.press("Escape");
    const narrow = await layout(); assert.equal(narrow.width, 1200 - 2 * (gutterBeforeSteps + 64));
    await shell.locator("#sidebar-toggle").click(); await reader.waitForFunction(() => innerWidth === 1424);
    const wide = await layout(); assert.equal(wide.width, narrow.width + 224); assert.equal(wide.left, narrow.left); assert.equal(wide.right, narrow.right);
    await reader.reload(); await reader.locator(".title").waitFor(); assert.deepEqual(await layout(), wide);
    await reader.locator("#reader-sidebar-toggle").click(); await reader.waitForFunction(() => innerWidth === 1200);
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(780, 744));
    await reader.waitForFunction(() => innerWidth === 540);
    const compact = await layout(); assert.ok(compact.width >= 320 && compact.left >= 24 && Math.abs(compact.left - compact.right) <= 1);
    await reader.locator("#typographyToggle").click();
    await reader.locator('[data-step-control="width"][data-step-dir="1"]').click();
    assert.equal((await layout()).left, compact.left - 16, "resizing must not reset the next step to the minimum gutter");
    await reader.keyboard.press("Escape");
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1060, 744));
    await reader.waitForFunction(() => innerWidth === 820);
    await reader.locator("#typographyToggle").click();
    const decrease = reader.locator('[data-step-control="width"][data-step-dir="1"]');
    const increase = reader.locator('[data-step-control="width"][data-step-dir="-1"]');
    assert.ok(await increase.evaluate(button => button.getBoundingClientRect().left < button.nextElementSibling.getBoundingClientRect().left), "increase-gutter button must be on the left");
    assert.match(await increase.getAttribute("aria-label"), /增大左右边距|Increase Side margins/);
    assert.match(await decrease.getAttribute("aria-label"), /减小左右边距|Decrease Side margins/);
    for (let step = 0; step < 40 && !await decrease.isDisabled(); step++) {
      const before = (await layout()).left;
      await decrease.click(); assert.equal((await layout()).left, Math.max(24, before - 16), "the right button must reduce both gutters and widen the article");
    }
    assert.equal((await layout()).left, 24); assert.ok(await decrease.isDisabled());
    await reader.keyboard.press("Escape");
    for (const zoom of [1.25, 0.8, 1]) {
      await application.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom), zoom);
      await shell.waitForFunction((zoom) => Math.abs(innerWidth - 1060 / zoom) < 2, zoom);
      await shell.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const expected = await shell.locator("#reader-viewport").evaluate((element, zoom) => {
        const b = element.getBoundingClientRect(); return { x: Math.round(b.x * zoom), y: Math.round(b.y * zoom), width: Math.round(b.width * zoom), height: Math.round(b.height * zoom) };
      }, zoom);
      const actual = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children[0].getBounds());
      for (const key of ["x", "y", "width", "height"]) assert.ok(Math.abs(actual[key] - expected[key]) <= 1, `${zoom}: ${key} expected ${expected[key]}, received ${actual[key]}`);
    }
    await reader.locator("#typographyToggle").click();
    for (let step = 0; step < 40 && !await increase.isDisabled(); step++) {
      const before = (await layout()).left;
      await increase.click(); assert.equal((await layout()).left, Math.min(250, before + 16));
    }
    assert.equal((await layout()).left, 250); assert.ok(await increase.isDisabled());
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(780, 744));
    await reader.waitForFunction(() => innerWidth === 540);
    assert.equal((await layout()).left, 110); await reader.waitForFunction(() => document.querySelector('[data-step-control="width"][data-step-dir="-1"]').disabled);
    await decrease.click(); assert.equal((await layout()).left, 94, "a clamped saved gutter must step from the visible margin, not jump to the minimum");
    await increase.click(); assert.equal((await layout()).left, 110); assert.ok(await increase.isDisabled());
    await reader.reload(); await reader.locator(".title").waitFor(); assert.equal((await layout()).left, 110);
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 744));
    await reader.waitForFunction(() => innerWidth === 1200);
    await reader.evaluate(() => { localStorage.removeItem("clip-reader-gutter"); localStorage.setItem("clip-width", "800px"); });
    await reader.reload(); await reader.locator(".title").waitFor(); assert.equal((await layout()).left, 200, "legacy width preferences must migrate without a reset");
    await reader.locator("#typographyToggle").click(); await decrease.click(); assert.equal((await layout()).left, 184);
    console.log("Fixed 16px gutter steps, symmetric layout, responsive limits, saved/clamped and legacy preferences, sidebar toggles, reload and native zoom bounds pass.");
  } finally {
    await application?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
