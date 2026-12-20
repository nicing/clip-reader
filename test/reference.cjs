// Runs the unmodified plugin viewer against trusted test fixtures for comparison.
const { app, BrowserWindow } = require("electron");
const path = require("node:path");
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1100, height: 820, show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, preload: path.join(__dirname, "reference-preload.cjs") } });
  await window.loadFile(path.resolve(__dirname, "../vendor/clip/Eagle-extension/viewer/clip.html"), { query: { path: process.env.CLIP_TEST_FILE, locale: "en" } });
});
app.on("window-all-closed", () => app.quit());
