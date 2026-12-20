const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");
const { workspacePage, readerPage, captureWorkspace } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-highlight-navigation-"));
  const model = new ArticleLibrary(path.join(profile, "articles"), async url => ({ url, title: url.endsWith("/a") ? "Article A" : "Archived B", text: "A long article.", blocks: [{ type: "html", html: Array.from({ length: 70 }, (_, index) => `<p>${url.endsWith("/a") && [20, 55].includes(index) ? "Repeat this <strong>sentence.</strong>" : url.endsWith("/b") && index === 55 ? "Legacy target sentence." : `Paragraph ${index}. ${"Long article text. ".repeat(12)}`}</p>`).join("") }] }));
  const b = (await model.add("https://example.com/b")).entry, a = (await model.add("https://example.com/a")).entry;
  model.setState(b.id, "archived", true);
  fs.writeFileSync(path.join(path.dirname(model.filename(b.id)), "highlights.json"), JSON.stringify({ version: 1, texts: ["Legacy target sentence."] }));
  fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "zh-CN" }));
  let app;
  try {
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, model.filename(a.id)], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ net, session }) => {
      const fetch = net.fetch.bind(net);
      net.fetch = (input, options) => {
        const url = new URL(input);
        if (url.hostname !== "translate.googleapis.com") return fetch(input, options);
        const text = url.searchParams.get("q");
        return Promise.resolve(Response.json({ src: "en", sentences: [{ trans: url.searchParams.get("tl") === "zh-CN" ? text.replace("Repeat this <strong>sentence.</strong>", "这是<strong>重复句子。</strong>").replace("Legacy target sentence.", "旧高亮句子。") : text }] }));
      };
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_, callback) => callback({ cancel: true }));
    });
    const shell = await workspacePage(app), reader = await readerPage(app);
    await reader.reload();
    await reader.waitForFunction(() => document.querySelectorAll(".rich p")[55]?.textContent === "这是重复句子。" && !document.getElementById("translateActionButton").disabled);
    const select = async index => {
      await reader.evaluate(index => {
        const range = document.createRange(); range.selectNodeContents(document.querySelectorAll(".rich p")[index]);
        const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
        document.querySelector(".highlight-content").dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      }, index);
      return reader.locator(".rich p").nth(index).locator(".highlight-mark").first().getAttribute("data-highlight-id");
    };
    const translatedId = await select(55);
    await reader.evaluate(() => { document.getElementById("translateTargetSelect").value = "en"; document.getElementById("translateActionButton").click(); });
    await reader.waitForFunction(() => document.querySelectorAll(".rich p")[55]?.textContent === "Repeat this sentence." && !document.getElementById("translateActionButton").disabled);
    const firstId = await select(20), secondId = await select(55);
    await reader.evaluate(() => { document.getElementById("translateTargetSelect").value = "zh-CN"; document.getElementById("translateActionButton").click(); });
    await reader.waitForFunction(() => document.querySelectorAll(".rich p")[55]?.textContent === "这是重复句子。" && !document.getElementById("translateActionButton").disabled);
    const show = async () => { await shell.locator("#highlights").click(); await shell.waitForFunction(() => !document.getElementById("highlights-page").hasAttribute("aria-busy") && document.querySelectorAll(".highlight-item").length === 4); };
    const located = id => reader.waitForFunction(id => {
      const mark = [...document.querySelectorAll(".highlight-mark")].find(mark => mark.dataset.highlightId === id);
      return mark && Math.abs(mark.getBoundingClientRect().top - document.querySelector(".wrap").getBoundingClientRect().top - 96) < 2 && document.querySelector(".wrap").scrollTop > 1000;
    }, id);
    await show(); assert.equal(await shell.locator("#highlights-label").textContent(), "高亮");
    assert.ok((await shell.locator(".highlight-article").allTextContents()).every(title => title.startsWith("《") && title.endsWith("》")));
    const originals = shell.locator(".highlight-item").filter({ has: shell.locator(".highlight-quote", { hasText: /^Repeat this sentence\.$/ }) });
    await originals.nth(1).locator(".highlight-article").click(); await located(secondId);
    // Content loading above the highlight must not shift the selected passage away.
    await reader.evaluate(() => { document.querySelectorAll(".rich p")[2].style.height = "600px"; }); await located(secondId);
    const identity = await reader.evaluate(() => window.navigationProof = "same-reader");
    await show(); await originals.first().locator(".highlight-article").click(); await located(firstId);
    assert.equal(await reader.evaluate(() => window.navigationProof), identity);
    await show();
    await shell.locator(".highlight-item").filter({ has: shell.locator(".highlight-quote", { hasText: "这是重复句子。" }) }).locator(".highlight-article").click();
    await located(translatedId);
    assert.equal(await reader.locator(".rich p").nth(55).textContent(), "这是重复句子。");
    await captureWorkspace(app, shell, path.join(root, "test-results/highlight-navigation.png"));
    await show(); await shell.locator(".highlight-article").filter({ hasText: "Archived B" }).click();
    await reader.waitForFunction(() => {
      const paragraph = [...document.querySelectorAll(".rich p")].find(p => p.textContent === "Legacy target sentence.");
      return paragraph && Math.abs(paragraph.getBoundingClientRect().top - document.querySelector(".wrap").getBoundingClientRect().top - 96) < 2;
    });
    assert.ok(await shell.locator('#article-filters input[value="archive"]').isChecked());
    assert.equal(await reader.evaluate(async id => (await window.clipHost.library.openHighlight({ id, target: { context: "", text: "text" } })).error, a.id), "Untrusted library request.");
    assert.equal(await shell.evaluate(async id => (await window.clipHost.library.openHighlight({ id, target: { context: "invalid", text: "text" } })).error, a.id), "Unknown highlight.");
    console.log("Highlight labels and book-title punctuation, exact repeated selections, same-article and translated navigation, late reflow, archived legacy text fallback and IPC validation pass.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
