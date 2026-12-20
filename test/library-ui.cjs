const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { workspacePage, readerPage, captureWorkspace } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
const results = path.join(root, "test-results");
fs.mkdirSync(results, { recursive: true });

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-library-ui-"));
  let application;
  let executions = 0;
  let deferredResponse;
  let deferredReady;
  const deferredRequest = new Promise((resolve) => { deferredReady = resolve; });
  const paragraph = "An article should feel at home in your reading list. We keep the words, the headings and the images together, with enough room to pause and think. 阅读可以慢一点，把值得记住的想法留下。";
  const article = `<!doctype html><html><head><meta charset="utf-8"><title>A quieter place to read</title><meta name="author" content="Clip Reader"><meta property="og:site_name" content="The Reading Room"><meta property="og:image" content="/cover.svg"></head><body><nav>Navigation is not article content</nav><article><h1>A quieter place to read</h1><p class="byline">By Clip Reader</p><h2>Make room for the page</h2>${Array.from({ length: 10 }, () => `<p>${paragraph}</p>`).join("")}<figure><img src="/cover.svg" onerror="window.clipHost.library.add('https://evil.example')"><figcaption>A little room to read.</figcaption></figure><p><a href="/related">A related story</a> <a href="javascript:alert(1)">unsafe link</a></p><table><tr><th>Feature</th><th>Result</th></tr><tr><td>Save</td><td>Read later</td></tr></table><script>fetch('/executed')</script><div id="viewerToolbar" onclick="alert(1)">Safe text remains.</div><iframe src="/executed"></iframe><svg onload="fetch('/executed')"></svg><form><input autofocus onfocus="alert(1)"></form></article><footer>Unrelated footer</footer></body></html>`;
  const server = http.createServer((request, response) => {
    if (request.url === "/deferred") { deferredResponse = response; deferredReady(); }
    else if (request.url === "/executed") { executions++; response.end("executed"); }
    else if (request.url === "/redirect" || request.url === "/loop") { response.writeHead(302, { Location: request.url === "/loop" ? "/loop" : "/article" }); response.end(); }
    else if (request.url === "/forbidden") { response.writeHead(403); response.end("Forbidden"); }
    else if (request.url === "/pdf") { response.writeHead(200, { "Content-Type": "application/pdf" }); response.end("PDF"); }
    else if (request.url === "/login") { response.writeHead(200, { "Content-Type": "text/html" }); response.end("<title>Sign in</title><main>Please sign in.</main>"); }
    else if (request.url === "/large") { response.writeHead(200, { "Content-Type": "text/html" }); response.end("x".repeat(8 * 1024 * 1024 + 1)); }
    else if (request.url === "/slow") { response.writeHead(200, { "Content-Type": "text/html" }); response.write("<html>"); }
    else if (request.url === "/cover.svg") { response.writeHead(200, { "Content-Type": "image/svg+xml" }); response.end('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#cbd6cc"/><path d="M160 70h140v240H160z" fill="#f6f4ea"/><path d="M300 70h140v240H300z" fill="#e6e5da"/><path d="M300 70v240" stroke="#929e90" stroke-width="3"/></svg>'); }
    else { response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); response.end(article); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const env = { ...process.env, CLIP_READER_HEADLESS: "1", CLIP_READER_LOCALE: "zh-CN" };
  const report = { checks: [] };
  const launch = () => electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`], env });
  async function screenshot(page, filename) {
    await captureWorkspace(application, page, path.join(results, filename));
  }
  try {
    application = await launch();
    await application.evaluate(({ session, net }) => {
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_details, callback) => callback({ cancel: true }));
      const fetch = net.fetch.bind(net);
      net.fetch = (input, options) => new URL(input).hostname === "translate.googleapis.com" ? Promise.resolve(Response.json({ src: "en", sentences: [{ trans: new URL(input).searchParams.get("q") }] })) : fetch(input, options);
    });
    const page = await workspacePage(application);
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.locator("#empty:not([hidden])").waitFor();
    console.log("Library workspace rendered.");
    await screenshot(page, "library-empty.png");
    await page.locator("#new").click();
    await page.locator("dialog#add-panel[open]").waitFor();
    assert.ok((await page.locator("#article-url").boundingBox()).width >= 400);
    assert.equal(await page.evaluate(() => document.activeElement.id), "article-url");
    await screenshot(page, "add-article-dialog-light.png");
    await page.locator("#article-url").fill(`${base}/article`);
    await page.locator("#article-url").press("Enter");
    await page.locator(".article-button").waitFor({ timeout: 30000 });
    assert.match(await page.locator(".article-title").textContent(), /A quieter place/);
    const initialEntries = await page.evaluate(async () => (await window.clipHost.library.list()).value);
    assert.match(initialEntries[0].siteName, /The Reading Room/);
    assert.match(await page.locator("#status").textContent(), /已添加/);
    assert.match(initialEntries[0].thumbnailUrl, /cover.svg/);
    await screenshot(page, "library-app.png");
    report.checks.push("URL form parses title, byline, excerpt, image and saves an article");
    const userData = await application.evaluate(({ app }) => app.getPath("userData"));
    const directory = path.join(userData, "articles");
    const id = fs.readdirSync(directory).find((name) => !name.startsWith("."));
    const saved = JSON.parse(fs.readFileSync(path.join(directory, id, "article.clip")));
    assert.match(saved.text, /阅读可以慢一点/);
    assert.match(saved.blocks[0].html, new RegExp(`${base}/related`));
    assert.doesNotMatch(saved.blocks[0].html, /<script|<iframe|<svg|<form|onerror=|onclick=|javascript:|id="viewerToolbar"/i);
    assert.equal(executions, 0);
    report.checks.push("inert extraction, safe HTML, relative URLs and UTF-8 body are preserved");
    for (const url of [`${base}/article#anchor`, `${base}/redirect`]) {
      if (!(await page.locator("#add-panel").isVisible())) await page.locator("#new").click();
      await page.locator("#article-url").fill(url);
      await page.locator("#add").click();
      await page.waitForFunction(() => !document.getElementById("add").disabled);
      await page.waitForFunction(() => document.getElementById("status").textContent.includes("已在列表"));
      assert.equal(await page.locator(".article-button").count(), 1);
    }
    report.checks.push("duplicates and redirects resolve to the existing article");
    for (const [url, expected] of [["file:///etc/passwd", "有效"], [`${base}/forbidden`, "HTTP 403"], [`${base}/pdf`, "不是网页"], [`${base}/login`, "没有找到"], [`${base}/large`, "8 MB"], [`${base}/loop`, "重定向"]]) {
      if (!(await page.locator("#add-panel").isVisible())) await page.locator("#new").click();
      await page.locator("#article-url").fill(url);
      await page.locator("#add").click();
      await page.locator("#status.error").filter({ hasText: expected }).waitFor();
      assert.equal(await page.locator(".article-button").count(), 1);
    }
    const timedOut = await application.evaluate(async ({ app }, base) => {
      const load = process.getBuiltinModule("module").createRequire(`${app.getAppPath()}/src/main.cjs`);
      const { captureArticle } = load("./capture.cjs");
      try { await captureArticle(`${base}/slow`, AbortSignal.timeout(200)); return false; } catch (error) { return error.code; }
    }, base);
    assert.equal(timedOut, "TIMEOUT");
    report.checks.push("invalid URLs, HTTP errors, unsupported files, login pages, size limits, redirect loops and timeout recover");
    await page.keyboard.press("Escape");
    await page.locator("#add-panel:not([open])").waitFor({ state: "attached" });
    const reader = await readerPage(application);
    reader.on("pageerror", (error) => errors.push(error.message));
    await reader.locator("#viewerToolbar").waitFor();
    assert.match(await reader.locator(".title").textContent(), /A quieter place/);
    assert.equal(await page.locator("#sidebar").isVisible(), true);
    assert.equal(await page.locator(".article-button[aria-current=true]").count(), 1);
    assert.equal(await reader.evaluate(() => typeof require), "undefined");
    const denied = await reader.evaluate(async () => Boolean((await window.clipHost.library.add("https://example.com")).error));
    assert.equal(denied, true);
    assert.equal(await reader.locator(".rich script,.rich iframe,.rich svg,.rich form").count(), 0);
    report.checks.push("left list stays visible while the sandboxed Reader displays the selected article on the right");
    await screenshot(page, "library-reader.png");

    await reader.evaluate(() => { window.sidebarProof = "same Reader"; document.querySelector(".wrap").scrollTop = 300; });
    const scroll = await reader.locator(".wrap").evaluate((element) => element.scrollTop);
    await page.locator("#sidebar-toggle").click();
    await page.waitForFunction(() => document.getElementById("sidebar-toggle").getAttribute("aria-expanded") === "false");
    await reader.waitForFunction(() => innerWidth === 1044);
    assert.equal(await reader.evaluate(() => window.sidebarProof), "same Reader");
    assert.equal(await reader.locator(".wrap").evaluate((element) => element.scrollTop), scroll);
    await screenshot(page, "library-collapsed.png");
    await reader.locator("#reader-sidebar-toggle").click();
    await reader.waitForFunction(() => innerWidth === 820);
    assert.equal(await reader.evaluate(() => window.sidebarProof), "same Reader");
    report.checks.push("collapse/expand resizes the same Reader, preserves article and reading position");

    for (const width of [780, 1060, 1440]) {
      const window = await application.browserWindow(page);
      await window.evaluate((window, width) => window.setSize(width, 744), width);
      await page.waitForFunction((width) => innerWidth === width, width);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.locator("#sidebar").evaluate((element) => element.getBoundingClientRect().width), 232);
      await page.locator("#new").click();
      const modal = await page.locator("#add-panel").boundingBox();
      assert.equal(modal.width, 520);
      assert.ok(Math.abs(modal.x + modal.width / 2 - width / 2) < 1);
      assert.ok((await page.locator("#article-url").boundingBox()).width >= 400);
      await page.locator("#cancel-add").click();
      assert.equal(await reader.evaluate(() => window.sidebarProof), "same Reader");
      assert.equal(await reader.locator(".wrap").evaluate((element) => element.scrollTop), scroll);
    }
    report.checks.push("the fixed sidebar and adaptive Reader remain usable from 780 to 1440 points");
    await page.locator("#new").click();
    await page.locator("#article-url").fill(`${base}/deferred`);
    await page.locator("#add").click();
    await deferredRequest;
    await page.keyboard.press("Escape");
    assert.match(await reader.locator(".title").textContent(), /A quieter place/);
    deferredResponse.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    deferredResponse.end(article.replaceAll("A quieter place to read", "A second good read"));
    await page.waitForFunction(() => document.querySelectorAll(".article-button").length === 2);
    await page.waitForFunction(() => !document.getElementById("add").disabled);
    await reader.waitForFunction(() => document.querySelector(".title")?.textContent === "A second good read");
    await page.locator(".article-button").nth(1).click();
    await reader.waitForFunction(() => document.querySelector(".title")?.textContent === "A quieter place to read");
    assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
    await page.locator(".article-button").first().click();
    await reader.waitForFunction(() => document.querySelector(".title")?.textContent === "A second good read");
    report.checks.push("imports can finish while reading; selecting another row only changes the existing right Reader");
    await application.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = "dark"; });
    await page.reload();
    assert.equal(await page.locator("body").evaluate((element) => getComputedStyle(element).color), "rgb(255, 255, 255)");
    await screenshot(page, "library-dark.png");
    await page.locator("#new").click();
    await screenshot(page, "add-article-dialog-dark.png");
    await page.locator("#cancel-add").click();
    await application.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = "light"; });
    await page.locator("#sidebar-toggle").click();
    assert.deepEqual(errors, []);
    await application.close(); application = null;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    application = await launch();
    const reopened = await workspacePage(application);
    await reopened.locator("#sidebar-toggle[aria-expanded=false]").waitFor({ state: "attached" });
    const restored = await readerPage(application);
    await restored.locator(".title").waitFor();
    assert.equal(await restored.locator(".title").textContent(), "A second good read");
    assert.match(await restored.locator(".rich").first().textContent(), /阅读可以慢一点/);
    report.checks.push("restart retains collapsed sidebar, selected article and full offline text");
    fs.writeFileSync(path.join(results, "library-report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await application?.close();
    server.closeAllConnections(); server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
