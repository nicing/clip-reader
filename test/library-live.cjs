const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { workspacePage, captureWorkspace } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-library-live-"));
  let application;
  try {
    application = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`], env: { ...process.env, CLIP_READER_HEADLESS: "1", CLIP_READER_LOCALE: "zh-CN" } });
    const page = await workspacePage(application);
    const report = [];
    for (const url of ["https://paulgraham.com/greatwork.html", "https://www.ruanyifeng.com/blog/2016/07/yaml.html"]) {
      await page.locator("#article-url").fill(url);
      await page.locator("#add").click();
      await page.waitForFunction(() => !document.getElementById("add").disabled, {}, { timeout: 40000 });
      const status = await page.locator("#status").textContent();
      assert.match(status, /已添加/, `${url}: ${status}`);
      const entries = await page.evaluate(async () => (await window.clipHost.library.list()).value);
      const entry = entries.find((entry) => entry.inputURL === url);
      const userData = await application.evaluate(({ app }) => app.getPath("userData"));
      const data = JSON.parse(fs.readFileSync(path.join(userData, "articles", entry.id, "article.clip")));
      assert.ok(data.text.length > 1000);
      report.push({ url, title: entry.title, author: entry.author, characters: data.text.length, htmlBytes: Buffer.byteLength(data.blocks[0].html) });
    }
    await captureWorkspace(application, page, path.join(root, "test-results/library-live.png"));
    fs.writeFileSync(path.join(root, "test-results/library-live-report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await application?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
