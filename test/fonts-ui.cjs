const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fonts = require("../src/fonts.json");
const { workspacePage, readerPage, captureReader } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-fonts-ui-"));
  const filename = path.join(profile, "article.clip");
  const sample = "在文字里慢慢阅读，让值得记住的想法留下来。";
  fs.writeFileSync(filename, JSON.stringify({ title: "中文阅读字体", text: sample.repeat(80), blocks: [{ type: "html", html: `<p>${sample.repeat(8)}</p>` }] }));
  let app;
  try {
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, filename], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_details, callback) => callback({ cancel: true })));
    await workspacePage(app); let reader = await readerPage(app); await reader.reload(); await reader.locator(".title").waitFor();
    const cdp = await reader.context().newCDPSession(reader); await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
    const report = [];
    for (const font of fonts) {
      await reader.locator("#typographyToggle").click();
      await reader.locator("#fontSelect").selectOption(font.family);
      for (const weight of [400, 700]) assert.ok(await reader.evaluate(async ({ family, sample, weight }) => (await document.fonts.load(`${weight} 20px "${family}"`, sample)).length > 0, { family: font.family, sample, weight }));
      await reader.keyboard.press("Escape");
      const { root: document } = await cdp.send("DOM.getDocument");
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: document.nodeId, selector: ".rich p" });
      const rendered = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      const expected = font.family === "OPPO Sans" ? "OPPOSans R" : font.family;
      assert.ok(rendered.fonts.some((face) => face.isCustomFont && face.familyName === expected && face.glyphCount > 20), `${font.family} must render Chinese glyphs from the selected bundled font`);
      await reader.reload(); await reader.locator(".title").waitFor();
      assert.equal(await reader.locator("#fontSelect").inputValue(), font.family);
      report.push({ font: font.label, actualFonts: rendered.fonts.filter((font) => font.isCustomFont).map((font) => font.familyName) });
    }
    await app.close(); app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, filename], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_details, callback) => callback({ cancel: true })));
    await workspacePage(app); reader = await readerPage(app); await reader.reload(); await reader.locator(".title").waitFor();
    assert.equal(await reader.locator("#fontSelect").inputValue(), fonts.at(-1).family);
    await reader.evaluate(async ({ fonts, sample }) => {
      await Promise.all(fonts.map((font) => document.fonts.load(`400 24px "${font.family}"`, sample)));
      document.body.replaceChildren();
      const container = document.createElement("div"); container.style.cssText = "height:100%;box-sizing:border-box;padding:24px 32px;background:#fff;color:#222;overflow:hidden";
      fonts.forEach((font) => { const row = document.createElement("div"); row.style.cssText = "padding:10px 0 16px;border-bottom:1px solid #eee"; const label = document.createElement("div"); label.textContent = font.label; label.style.cssText = "font:12px -apple-system;color:#777;margin-bottom:8px"; const line = document.createElement("div"); line.textContent = sample; line.style.cssText = `font:24px "${font.family}"`; row.append(label, line); container.append(row); });
      document.body.append(container);
    }, { fonts, sample });
    await captureReader(app, reader, path.join(root, "test-results/chinese-fonts-preview.png"));
    console.log(JSON.stringify({ offlineFonts: report, restoration: "All six fonts restore after reload; the last selection survives a full app restart, with all HTTP(S) requests blocked." }, null, 2));
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
