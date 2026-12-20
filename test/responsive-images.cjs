const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { workspacePage, readerPage, captureReader } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
const image = (width, height) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#edf3ff"/><path d="M0 ${height} L${width / 2} ${height / 4} L${width} 0" stroke="#3874cb" stroke-width="8"/><text x="24" y="48" font-size="28">${width} × ${height}</text></svg>`).toString("base64")}`;
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-responsive-images-"));
  const filename = path.join(profile, "article.clip");
  const large = image(2400, 1200);
  fs.writeFileSync(filename, JSON.stringify({ title: "图片跟随正文宽度", blocks: [{ type: "html", html: `<p>正文图片应完整显示并保持比例。</p><p><img alt="natural" src="${large}"></p><figure><picture><img alt="sized" width="2400" height="1200" src="${large}"></picture></figure><p><img alt="small" src="${image(120, 60)}"></p>` }] }));
  let app;
  try {
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, filename], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_details, callback) => callback({ cancel: true })));
    const shell = await workspacePage(app);
    const reader = await readerPage(app); await reader.reload(); await reader.locator(".title").waitFor();
    await reader.evaluate(() => Promise.all([...document.querySelectorAll(".rich img")].map((image) => image.decode())));
    const report = [];
    for (const [width, collapsed] of [[1060, false], [780, false], [780, true], [1440, true], [1440, false]]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith("/welcome.html")).setSize(width, 744), width);
      const isCollapsed = await shell.locator("#sidebar-toggle").getAttribute("aria-expanded") === "false";
      if (isCollapsed !== collapsed) await (isCollapsed ? reader.locator("#reader-sidebar-toggle") : shell.locator("#sidebar-toggle")).click();
      await shell.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await reader.waitForFunction((width) => Math.abs(innerWidth - width) < 2, Math.round(await shell.locator("#reader-area").evaluate((element) => element.getBoundingClientRect().width)));
      const layout = await reader.evaluate(() => {
        const content = document.querySelector(".content").getBoundingClientRect();
        return { viewport: innerWidth, content: { left: content.left, right: content.right, width: content.width }, images: [...document.querySelectorAll(".rich img")].map((image) => { const bounds = image.getBoundingClientRect(); const style = getComputedStyle(image); return { name: image.alt, left: bounds.left, right: bounds.right, width: bounds.width, height: bounds.height, paddingTop: parseFloat(style.paddingTop), paddingBottom: parseFloat(style.paddingBottom), naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, containerWidth: image.parentElement.closest("figure, p").clientWidth }; }) };
      });
      assert.equal(layout.images.length, 3);
      for (const image of layout.images) {
        assert.ok(image.left >= layout.content.left - 1 && image.right <= layout.content.right + 1, `${width}/${collapsed}: ${image.name} must fit the content: ${JSON.stringify(layout)}`);
        assert.ok(Math.abs(image.left - layout.content.left) <= 1, `${image.name} must align with the text's left edge`);
        assert.equal(image.paddingTop, 12);
        assert.equal(image.paddingBottom, 12);
        assert.ok(Math.abs(image.width / (image.height - image.paddingTop - image.paddingBottom) - image.naturalWidth / image.naturalHeight) < 0.01, `${image.name} must preserve its aspect ratio`);
        assert.ok(Math.abs(image.width - Math.min(image.naturalWidth, image.containerWidth)) <= 1, `${image.name} must follow its available width without enlarging small images`);
      }
      report.push({ width, collapsed, ...layout });
    }
    await captureReader(app, reader, path.join(root, "test-results/responsive-images.png"));
    console.log(JSON.stringify({ responsiveImages: report }, null, 2));
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
