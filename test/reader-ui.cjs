const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createFixtures } = require("./fixtures.cjs");
const { workspacePage, readerPage, captureReader } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
const results = path.join(root, "test-results");
fs.mkdirSync(results, { recursive: true });

async function ready(page) {
  page.setDefaultTimeout(15000);
  await page.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort());
  await page.locator(".title").waitFor({ timeout: 15000 });
  await page.evaluate(() => { localStorage.setItem("clip-font", "system"); });
  await page.reload();
  await page.locator("#viewerToolbar").waitFor();
  await page.evaluate(() => document.querySelectorAll('link[href*="fonts.googleapis.com"]').forEach((link) => link.remove()));
  await page.waitForFunction(() => document.fonts.status === "loaded");
}

async function geometry(page) {
  return page.evaluate(() => Object.fromEntries([".title", ".meta", ".content", ".highlight-content", "#viewerToolbar", "#typographyToggle", "h2", "blockquote", "table", "pre"].map((selector) => {
    const element = document.querySelector(selector);
    if (!element) return [selector, null];
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return [selector, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, font: style.font, color: style.color }];
  })));
}

async function matchArticleWidth(page, reference) {
  // Match the standalone workspace's width and top inset before checking the
  // unchanged article typography and Reader controls against the plugin.
  const width = await page.locator(".content").evaluate((element) => element.getBoundingClientRect().width);
  await reference.evaluate((width) => { document.documentElement.style.setProperty("--content-max-width", `${width}px`); document.querySelector(".header-container").style.paddingTop = "8px"; }, width);
}

async function capture(application, page, filename) {
  // Electron's native capture explicitly supports hidden windows. CDP's
  // screenshot can wait indefinitely for a compositor frame in this mode.
  await captureReader(application, page, path.join(results, filename));
}

async function silentMediaClock(page, selector) {
  // Keep real decoding/playback timing without depending on the host's audio
  // hardware or sending test sound to the user's speakers.
  await page.locator(selector).waitFor({ state: "attached" });
  await page.evaluate(async (selector) => {
    const element = document.querySelector(selector);
    element.crossOrigin = "anonymous";
    const context = new AudioContext({ sinkId: { type: "none" } });
    context.createMediaElementSource(element).connect(context.destination);
    await context.resume();
    window.testAudioContexts = [...(window.testAudioContexts || []), context];
  }, selector);
}

(async () => {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clip-reader-ui-")));
  const fixtures = createFixtures(path.join(temp, "fixtures"));
  const env = { ...process.env, CLIP_READER_HEADLESS: "1", CLIP_READER_LOCALE: "en", CLIP_TEST_FILE: fixtures.article };
  let standalone, reference;
  const report = { checks: [] };
  try {
    standalone = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${path.join(temp, "app-profile")}`, fixtures.article], env });
    console.log("Standalone Electron launched.");
    const workspace = await workspacePage(standalone);
    await workspace.locator("#sidebar-toggle").waitFor();
    if (await workspace.locator("#sidebar-toggle").getAttribute("aria-expanded") === "true") await workspace.locator("#sidebar-toggle").click();
    await standalone.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setMinimumSize(0,0); window.setContentSize(1116,848); });
    const page = await readerPage(standalone);
    await page.waitForFunction(() => innerWidth === 1100 && innerHeight === 792);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await ready(page);
    console.log("Reader rendered.");
    assert.equal(await page.locator(".title").textContent(), "A quieter place to read");
    assert.equal(await page.evaluate(() => typeof require), "undefined");
    const denied = await page.evaluate(() => { try { window.clipHost.files.readFileSync("/etc/passwd"); return false; } catch { return true; } });
    assert.equal(denied, true);
    report.checks.push("document loading, sandbox and file boundary");

    reference = await electron.launch({ args: [path.join(__dirname, "reference.cjs"), `--user-data-dir=${path.join(temp, "reference-profile")}`], env });
    const baseline = await reference.firstWindow();
    await ready(baseline);
    const viewport = await baseline.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    await standalone.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size.width+16,size.height+56), viewport);
    await page.waitForFunction((size) => innerWidth === size.width && innerHeight === size.height, viewport);
    console.log("Comparison locales:", await page.locator("html").getAttribute("lang"), await baseline.locator("html").getAttribute("lang"));
    console.log("Comparison metadata:", await page.locator(".meta").first().innerText(), await baseline.locator(".meta").first().innerText());
    await matchArticleWidth(page, baseline);
    assert.deepEqual(await geometry(page), await geometry(baseline));
    for (const current of [page, baseline]) {
      await current.waitForFunction(() => document.getElementById("viewerToolbar").classList.contains("is-idle"));
      await current.locator("#viewerToolbar").evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
    }
    await capture(standalone, page, "reader-app.png");
    await capture(reference, baseline, "reader-plugin-reference.png");
    report.checks.push("plugin/app geometry and computed type match at 1100 × 820 window size");

    for (const [id, mode] of [["typographyToggle", "typography"], ["translateToggle", "translate"], ["exportToggle", "export"]]) {
      await page.locator(`#${id}`).click();
      await baseline.locator(`#${id}`).click();
      for (const current of [page, baseline]) await current.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.locator(`[data-panel-view="${mode}"]`).isVisible(), true);
      const bounds = await page.locator("#toolbarPanel").boundingBox();
      assert.deepEqual(bounds, await baseline.locator("#toolbarPanel").boundingBox());
      await capture(standalone, page, `${mode}-app.png`);
      await page.keyboard.press("Escape");
      await baseline.keyboard.press("Escape");
    }
    report.checks.push("toolbar panels match plugin geometry and dismiss with Escape");

    for (const size of [[680,760], [1440,980], [480,680], [1100,820]]) {
      await reference.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), size);
      await baseline.waitForFunction((width) => innerWidth === width, size[0]);
      const viewport = await baseline.evaluate(() => ({ width: innerWidth, height: innerHeight }));
      await standalone.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size.width+16,size.height+56), viewport);
      await page.waitForFunction((size) => innerWidth === size.width && innerHeight === size.height, viewport);
      for (const current of [page, baseline]) {
        await current.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await current.locator("#viewerToolbar").evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
      }
      await matchArticleWidth(page, baseline);
      assert.deepEqual(await geometry(page), await geometry(baseline));
      await capture(standalone, page, `reader-${size[0]}.png`);
    }
    report.checks.push("plugin/app typography and UI match at equal article widths across 480, 680, 1100 and 1440 window widths");

    await page.locator("#typographyToggle").click();
    await page.locator('.bg-btn').first().click();
    await page.locator('[data-step-control="font-size"][data-step-dir="1"]').click();
    const preferences = await page.evaluate(() => [localStorage.getItem("clip-bg"), localStorage.getItem("clip-font-scale")]);
    await page.reload();
    await page.locator("#viewerToolbar").waitFor();
    assert.deepEqual(await page.evaluate(() => [localStorage.getItem("clip-bg"), localStorage.getItem("clip-font-scale")]), preferences);
    await page.locator("#typographyToggle").click();
    await page.locator('.bg-btn').nth(1).click();
    await page.locator('[data-step-control="font-size"][data-step-dir="-1"]').click();
    await page.keyboard.press("Escape");
    report.checks.push("theme and type size controls persist across reload");

    const paragraph = page.locator(".rich p").first();
    const box = await paragraph.boundingBox();
    await page.mouse.move(box.x + 2, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 240, box.y + 10, { steps: 15 });
    await page.mouse.up();
    await page.locator(".highlight-mark").first().waitFor();
    assert.ok(JSON.parse(fs.readFileSync(path.join(path.dirname(fixtures.article), "highlights.json"), "utf8")).texts[0]);
    await page.reload();
    await page.locator(".highlight-mark").first().waitFor();
    report.checks.push("mouse text selection, highlight sidecar and reload restoration");
    await page.locator(".highlight-mark").first().click();
    await page.locator('.highlight-color-btn[data-color="#A7E3FF"]').click();
    assert.equal(await page.locator(".highlight-mark").first().getAttribute("data-highlight-color"), "#A7E3FF");
    await page.keyboard.press("Escape");
    report.checks.push("highlight palette color changes through pointer input");

    await page.locator("#exportToggle").click();
    await page.locator("#copyLinkButton").click();
    assert.equal(await standalone.evaluate(({ clipboard }) => clipboard.readText()), "https://example.com/reader");
    await page.keyboard.press("Escape");
    report.checks.push("copy source link to native clipboard");

    // Exercise the real online translation service through the Reader UI.
    await page.locator("#translateToggle").click();
    await page.locator("#translateTargetSelect").selectOption("zh-CN");
    await page.locator("#translateActionButton").click();
    await page.locator(".translation-block, .translation-text, .immersive-translation").first().waitFor({ timeout: 45000 });
    report.checks.push("online translation through Reader controls");

    await standalone.evaluate(({ app }, filename) => app.emit("open-file", { preventDefault() {} }, filename), fixtures.speechClip);
    const speechPage = page;
    await speechPage.locator(".title").filter({ hasText: "Listen and read" }).waitFor();
    await silentMediaClock(speechPage, "#ttsPlayerDock audio");
    await speechPage.locator("#playAudioButton").click();
    await speechPage.waitForFunction(() => document.querySelector("#ttsPlayerDock audio")?.currentTime > 0.2, {}, { timeout: 30000 });
    await speechPage.locator(".narration-cue.is-narration-active").first().waitFor();
    const audioTime = await speechPage.locator("#ttsPlayerDock audio").evaluate((audio) => audio.currentTime);
    await speechPage.locator("#reader-sidebar-toggle").click();
    await workspace.locator("#sidebar-toggle").click();
    await speechPage.waitForFunction((time) => document.querySelector("#ttsPlayerDock audio")?.currentTime > time + 0.1, audioTime);
    assert.equal(await speechPage.locator("#ttsPlayerDock audio").evaluate((audio) => audio.paused), false);
    await capture(standalone, speechPage, "narration-app.png");
    await speechPage.locator("#playAudioButton").click();
    report.checks.push("live Edge narration, cue highlighting, pause, and uninterrupted playback across sidebar toggles");

    await standalone.evaluate(({ app }, filename) => app.emit("open-file", { preventDefault() {} }, filename), fixtures.mediaClip);
    const mediaPage = page;
    await mediaPage.locator(".title").filter({ hasText: "Media playback" }).waitFor();
    await mediaPage.locator("video").waitFor();
    await silentMediaClock(mediaPage, "video");
    await mediaPage.locator('[data-video-action="toggle"]').first().click();
    await mediaPage.waitForFunction(() => document.querySelector("video").currentTime > 0.3);
    await capture(standalone, mediaPage, "media-app.png");
    report.checks.push("offline video resolves and plays through custom media protocol");

    for (const [filename, selector, action, label] of [
      [fixtures.hlsClip, "video.hls-player", '[data-video-action="toggle"]', "local HLS playlist and relative segments"],
      [fixtures.audiobookClip, "audio.audio", '[data-audio-action="toggle"]', "local M4B audiobook"],
    ]) {
      await standalone.evaluate(({ app }, filename) => app.emit("open-file", { preventDefault() {} }, filename), filename);
      const media = page;
      await media.waitForURL((url) => url.searchParams.get("path") === filename);
      await media.locator(selector).waitFor({ state: "attached" });
      await silentMediaClock(media, selector);
      await media.locator(action).first().click();
      await media.waitForFunction((selector) => document.querySelector(selector)?.currentTime > 0.3, selector, { timeout: 20000 });
      report.checks.push(label + " plays");
      await capture(standalone, media, label.includes("HLS") ? "hls-app.png" : "audiobook-app.png");
    }
    await standalone.evaluate(({ app }, filename) => app.emit("open-file", { preventDefault() {} }, filename), fixtures.article);
    await page.waitForURL((url) => url.searchParams.get("path") === fixtures.article);
    const changed = JSON.parse(fs.readFileSync(fixtures.article, "utf8"));
    changed.title = "Updated while Reader is open";
    fs.writeFileSync(fixtures.article, JSON.stringify(changed));
    await page.reload();
    await page.waitForFunction(() => document.querySelector(".title")?.textContent === "Updated while Reader is open");
    report.checks.push("reload reads updated document from disk");
    assert.deepEqual(errors, []);
    report.checks.push("no Reader JavaScript errors");
    fs.writeFileSync(path.join(results, "ui-report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (reference) await reference.close();
    if (standalone) await standalone.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
