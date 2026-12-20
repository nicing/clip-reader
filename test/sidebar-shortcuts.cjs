const { workspacePage } = require("./electron-ui.cjs");
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-sidebar-shortcuts-"));
  let application;
  try {
    application = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [path.resolve(__dirname, "..")]), `--user-data-dir=${profile}`], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    const shell = await workspacePage(application);
    await shell.locator("#sidebar-toggle").waitFor();
    await application.evaluate(({ Menu, BrowserWindow }) => {
      const toggle = Menu.getApplicationMenu().items.flatMap((item) => item.submenu?.items || []).find((item) => item.accelerator === "CmdOrCtrl+B");
      if (!toggle) throw new Error("Sidebar shortcut is missing");
      toggle.click(toggle, BrowserWindow.getAllWindows()[0]);
    });
    await shell.locator('#sidebar-toggle[aria-expanded="false"]').waitFor({ state: "attached" });
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await application.evaluate(({ Menu }) => {
      const addURL = Menu.getApplicationMenu().items.flatMap((item) => item.submenu?.items || []).find((item) => item.accelerator === "CmdOrCtrl+L");
      addURL.click(addURL);
    });
    let reopened;
    for (let attempt = 0; attempt < 60 && !reopened; attempt++) {
      reopened = application.windows().find((page) => page !== shell && !page.isClosed() && page.url() === "clip-reader://app/welcome.html");
      if (!reopened) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(reopened, "Cmd+L must create a library window");
    await reopened.locator("#article-url").waitFor({ timeout: 3000 });
    assert.equal(await reopened.locator("#sidebar-toggle").getAttribute("aria-expanded"), "true");
    await reopened.waitForFunction(() => document.activeElement?.id === "article-url", {}, { timeout: 3000 });
    console.log("Sidebar menu shortcut toggles the list; Cmd+L reopens a closed window, expands the list and focuses the URL input.");
  } finally {
    await application?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
