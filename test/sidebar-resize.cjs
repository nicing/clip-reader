const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");
const { workspacePage, readerPage, captureWorkspace } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-sidebar-resize-"));
  const model = new ArticleLibrary(path.join(profile, "articles"), async (url) => ({ url, title: "How to become dangerously good at selling (use these 3 strategies)", author: "Reader", text: "Reader resize content. ".repeat(500), blocks: [{ type: "html", html: "<p>Resize the sidebar while preserving centered article text and Reader controls.</p>".repeat(100) }] }));
  const { entry } = await model.add("https://example.com/resize");
  const launch = () => electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, model.filename(entry.id)], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
  let app;
  try {
    app = await launch();
    await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_details, callback) => callback({ cancel: true })));
    let shell = await workspacePage(app); let reader = await readerPage(app);
    await reader.reload(); await reader.locator(".title").waitFor();
    const separator = shell.locator("#sidebar-resizer");
    assert.equal(await separator.count(), 1, "Reader's left edge must expose a resize handle");
    await separator.waitFor();
    await reader.evaluate(() => {
      localStorage.setItem("clip-reader-gutter", "80");
      document.documentElement.style.setProperty("--reader-gutter", "80px");
      window.sidebarResizeIdentity = "same-reader";
      document.querySelector(".wrap").scrollTop = 600;
    });
    const readingPosition = () => reader.evaluate(() => {
      const top = document.querySelector(".wrap").getBoundingClientRect().top;
      const paragraphs = [...document.querySelectorAll(".rich p")];
      const index = paragraphs.findIndex(e => e.getBoundingClientRect().bottom > top);
      return { index, top: paragraphs[index].getBoundingClientRect().top };
    });
    const position = await readingPosition();
    const geometry = () => reader.evaluate(() => {
      const article = document.querySelector(".content").getBoundingClientRect();
      const tools = document.querySelector(".viewer-toolbar").getBoundingClientRect();
      return { viewport: innerWidth, left: article.left, right: innerWidth - article.right, toolbar: tools.left };
    });
    const baseline = await geometry();
    const dragTo = async (width) => {
      const box = await separator.boundingBox();
      const start = Number(await separator.getAttribute("aria-valuenow"));
      await shell.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await shell.mouse.down();
      await shell.mouse.move(box.x + box.width / 2 + width - start, box.y + box.height / 2, { steps: 8 });
    };
    await dragTo(360);
    await reader.waitForFunction(() => innerWidth === 692);
    assert.equal(await shell.locator("body").evaluate(e => e.classList.contains("resizing-sidebar")), true);
    const during = await geometry();
    assert.equal(during.left, baseline.left); assert.equal(during.right, baseline.right); assert.equal(during.toolbar, baseline.toolbar);
    const after = await readingPosition();
    assert.equal(after.index, position.index); assert.ok(Math.abs(after.top - position.top) <= 1, "reflow must keep the current paragraph in place");
    assert.equal(await reader.evaluate(() => window.sidebarResizeIdentity), "same-reader");
    await shell.mouse.up();
    await shell.waitForFunction(() => localStorage.getItem("clip-sidebar-width") === "360" && !document.body.classList.contains("resizing-sidebar"));
    const title = await shell.locator(".article-title").evaluate(e => ({ height: e.clientHeight, scroll: e.scrollHeight }));
    assert.equal(title.height, 44); assert.equal(title.scroll, 44, "wider sidebar must reveal the complete title");
    await dragTo(180); await shell.mouse.up(); await reader.waitForFunction(() => innerWidth === 872);
    assert.ok(await shell.locator(".article-title").evaluate(e => e.scrollHeight > e.clientHeight), "narrow title must truncate after two lines");
    assert.equal((await geometry()).toolbar, baseline.toolbar);
    await separator.focus(); await shell.keyboard.press("ArrowRight");
    await shell.waitForFunction(() => localStorage.getItem("clip-sidebar-width") === "188");
    await dragTo(360); await shell.mouse.up();
    await shell.locator("#sidebar-toggle").click(); assert.equal(await separator.isVisible(), false);
    await reader.locator("#reader-sidebar-toggle").click();
    await separator.waitFor(); await reader.waitForFunction(() => innerWidth === 692);
    for (const zoom of [1.25, 0.8, 1]) {
      await app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom), zoom);
      await shell.waitForFunction(zoom => Math.abs(innerWidth - 1060 / zoom) < 2, zoom);
      await dragTo(300); await shell.mouse.up();
      const expected = await separator.evaluate(() => { const b = document.getElementById("reader-viewport").getBoundingClientRect(); return { x: b.x, width: b.width }; });
      const readerZoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children[0].webContents.getZoomFactor());
      await reader.waitForFunction(width => Math.abs(innerWidth - width) <= 1, Math.round(expected.width * zoom / readerZoom));
      const bounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children[0].getBounds());
      assert.ok(Math.abs(bounds.x - expected.x * zoom) <= 1);
      const measured = await geometry(); assert.ok(Math.abs(measured.left - measured.right) <= 1); assert.equal(measured.toolbar, baseline.toolbar);
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(780, 500));
    await shell.waitForFunction(() => innerWidth === 780);
    await dragTo(600); await shell.mouse.up();
    assert.equal(Number(await separator.getAttribute("aria-valuenow")), 292, "dragging must leave room for the existing article gutters");
    await reader.waitForFunction(() => innerWidth === 480);
    assert.deepEqual(await geometry(), { viewport: 480, left: 80, right: 80, toolbar: baseline.toolbar });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1060, 744));
    await shell.waitForFunction(() => innerWidth === 1060);
    await dragTo(360); await shell.mouse.up();
    await captureWorkspace(app, shell, path.join(root, "test-results/sidebar-resize.png"));
    await app.close(); app = await launch(); shell = await workspacePage(app); reader = await readerPage(app);
    await reader.locator(".title").waitFor();
    await shell.waitForFunction(() => document.getElementById("sidebar").getBoundingClientRect().width === 360);
    await reader.waitForFunction(() => innerWidth === 692);
    assert.equal(await shell.locator("#sidebar-resizer").getAttribute("aria-valuenow"), "360");
    console.log("Pointer dragging reflows titles and native Reader bounds live; article gutters, toolbar inset, scroll and Reader identity persist. Limits, keyboard resizing, sidebar toggles, zoom and restart pass.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
