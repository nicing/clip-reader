const { workspacePage } = require("./electron-ui.cjs");
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-window-activation-"));
  let application;
  try {
    application = await electron.launch({ args: [path.resolve(__dirname, ".."), `--user-data-dir=${profile}`], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await workspacePage(application);
    const restored = await application.evaluate(({ app, BrowserWindow }) => {
      // Exercise visibility without taking focus from the user's current app.
      BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;
      BrowserWindow.prototype.focus = () => {};
      const window = BrowserWindow.getAllWindows()[0];
      window.hide();
      app.emit("activate");
      return { visible: window.isVisible(), windows: BrowserWindow.getAllWindows().length };
    });
    assert.equal(restored.visible, true, "Dock activation must show the existing hidden window");
    assert.equal(restored.windows, 1, "Dock activation must reuse the existing window");
    console.log("Dock activation shows the existing hidden window without creating a duplicate.");
  } finally {
    await application?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
