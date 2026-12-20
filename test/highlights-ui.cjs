const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");
const { workspacePage, readerPage, captureWorkspace } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-highlights-ui-"));
  const model = new ArticleLibrary(path.join(profile, "articles"), async url => ({ url, title: url.endsWith("/a") ? "Article A" : "Archived B", text: "Hello world. Keep reading every day.", blocks: [{ type: "html", html: '<p>Hello <strong>world</strong>.</p><p>Keep reading every day.</p>' }] }));
  const b = (await model.add("https://example.com/b")).entry, a = (await model.add("https://example.com/a")).entry;
  model.setState(b.id, "archived", true);
  fs.writeFileSync(path.join(path.dirname(model.filename(b.id)), "highlights.json"), JSON.stringify({ version: 1, texts: ["Saved archived selection", "<img src=x onerror=alert(1)> is plain text"] }));
  fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "en" }));
  const launch = async () => {
    const app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, model.filename(a.id)], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ net, session }) => {
      const fetch = net.fetch.bind(net);
      net.fetch = (input, options) => {
        const url = new URL(input);
        if (url.hostname !== "translate.googleapis.com") return fetch(input, options);
        const text = url.searchParams.get("q"), zh = { "Hello <strong>world</strong>.": "你好，<strong>世界</strong>。", "Keep reading every day.": "每天坚持阅读。" };
        return Promise.resolve(Response.json({ src: "en", sentences: [{ trans: url.searchParams.get("tl") === "zh-CN" ? zh[text] || text : text }] }));
      };
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_details, callback) => callback({ cancel: true }));
    });
    return app;
  };
  let app;
  try {
    app = await launch(); let shell = await workspacePage(app), reader = await readerPage(app);
    await reader.locator(".rich p").first().waitFor();
    await reader.waitForFunction(() => !document.getElementById("translateActionButton").disabled);
    await reader.evaluate(() => {
      const p = document.querySelector(".rich p"), range = document.createRange(); range.selectNodeContents(p);
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
      document.querySelector(".highlight-content").dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await reader.locator(".highlight-mark").first().waitFor();
    await reader.evaluate(() => { document.getElementById("translateTargetSelect").value = "zh-CN"; document.getElementById("translateActionButton").click(); });
    await reader.waitForFunction(() => document.querySelector(".rich p")?.textContent === "你好，世界。" && !document.getElementById("translateActionButton").disabled);
    await reader.evaluate(() => {
      const range = document.createRange(); range.selectNodeContents(document.querySelector(".rich p"));
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
      document.querySelector(".highlight-content").dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await reader.locator(".highlight-mark").first().waitFor();
    // Simulate existing records that predate storing their exact selected text.
    await shell.evaluate(() => { for (const key of Object.keys(localStorage).filter(key => key.startsWith("clip-highlights-v1:"))) { const payload = JSON.parse(localStorage.getItem(key)); for (const highlight of payload.highlights) delete highlight.text; localStorage.setItem(key, JSON.stringify(payload)); } });
    const readerIdentity = await reader.evaluate(() => window.highlightProof = "same-reader");
    await shell.locator("#highlights").click();
    await shell.waitForFunction(() => !document.getElementById("highlights-page").hasAttribute("aria-busy") && document.querySelectorAll(".highlight-item").length === 4);
    assert.deepEqual((await shell.locator(".highlight-quote").allTextContents()).sort(), ["Hello world.", "你好，世界。", "Saved archived selection", "<img src=x onerror=alert(1)> is plain text"].sort());
    assert.equal(await shell.locator("#highlight-items img").count(), 0);
    assert.equal(await shell.locator("#highlights-status").textContent(), "");
    assert.equal(await shell.locator("#highlights-label").textContent(), "Highlights");
    assert.ok((await shell.locator(".highlight-article").allTextContents()).every(title => title.startsWith("《") && title.endsWith("》")));
    assert.ok(await shell.locator(".highlight-item").nth(1).evaluate(e => parseFloat(getComputedStyle(e).borderTopWidth) > 0));
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children[0].getVisible()), false);
    assert.equal(await reader.evaluate(() => window.highlightProof), readerIdentity);
    assert.equal(await reader.evaluate(async () => (await window.clipHost.library.highlights()).error), "Untrusted library request.");
    await shell.locator("#sidebar-toggle").click(); await shell.locator("#sidebar-toggle").waitFor();
    assert.equal(await shell.locator("#highlights-page").isVisible(), true);
    await shell.locator("#sidebar-toggle").click(); await shell.locator("#highlights").waitFor();
    await captureWorkspace(app, shell, path.join(root, "test-results/highlights-light.png"));
    await shell.locator('.highlight-article').filter({ hasText: "Archived B" }).first().click();
    await reader.locator(".title").filter({ hasText: "Archived B" }).waitFor();
    assert.equal(await shell.locator("#highlights-page").isVisible(), false);
    assert.ok(await shell.locator('#article-filters input[value="archive"]').isChecked());
    await shell.locator("#highlights").click(); await shell.waitForFunction(() => !document.getElementById("highlights-page").hasAttribute("aria-busy"));
    const before = model.entry(b.id);
    await shell.locator("#highlights").focus(); await shell.keyboard.press("Backspace"); await shell.keyboard.press("s");
    assert.deepEqual(model.entry(b.id), before, "highlight browsing must not change the hidden selected article");
    await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = "dark"; });
    await shell.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await captureWorkspace(app, shell, path.join(root, "test-results/highlights-dark.png"));
    await shell.evaluate(async id => { await window.clipHost.library.delete(id); }, b.id);
    await shell.waitForFunction(() => document.querySelectorAll(".highlight-item").length === 2);
    await shell.evaluate(() => window.clipHost.library.undo());
    await shell.locator("#highlights").click(); await shell.waitForFunction(() => document.querySelectorAll(".highlight-item").length === 4);
    await app.close(); app = await launch(); shell = await workspacePage(app); reader = await readerPage(app);
    await shell.locator("#highlights").click(); await shell.waitForFunction(() => document.querySelectorAll(".highlight-item").length === 4);
    console.log("All highlights: original/translation legacy migration, whole-selection grouping, archived sources, separators, safe text, article navigation, hidden Reader, shortcuts, dark mode, delete/undo and restart pass.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
