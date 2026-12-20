const fs = require("node:fs");
const path = require("node:path");

async function workspacePage(application) {
  // Packaged Electron does not load Playwright's source-app bootstrap flags.
  // Disable hidden-renderer throttling explicitly for background UI tests.
  for (let attempt = 0; attempt < 100; attempt++) {
    const page = application.windows().find((page) => !page.isClosed() && page.url() === "clip-reader://app/welcome.html");
    if (page) {
      await application.evaluate(({ webContents }) => {
        for (const contents of webContents.getAllWebContents()) contents.setBackgroundThrottling(false);
      });
      return page;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Library workspace was not loaded.");
}

async function readerPage(application) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const page = application.windows().find((page) => page.url().startsWith("clip-reader://app/viewer/clip.html"));
    if (page) return page;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Reader WebContentsView was not loaded.");
}

async function captureReader(application, page, filename) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const png = await application.evaluate(async ({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
    return (await contents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString("base64");
  }, page.url());
  fs.writeFileSync(filename, Buffer.from(png, "base64"));
}

async function captureWorkspace(application, shell, filename) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  // Chromium captures each native WebContentsView separately. Combine the real
  // captures at their native window bounds to show the complete workspace.
  const surfaces = await application.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL() === "clip-reader://app/welcome.html");
    const capture = async (contents) => {
      for (let attempt = 0; ; attempt++) {
        try { return (await contents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString("base64"); }
        catch (error) {
          if (attempt >= 2 || !error.message.includes("UnknownVizError")) throw error;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
    };
    const parts = [];
    for (const view of window.contentView.children) if (view.webContents && view.getVisible()) parts.push({ bounds: view.getBounds(), png: await capture(view.webContents) });
    return { png: await capture(window.webContents), width: window.getContentSize()[0], parts };
  });
  const png = await shell.evaluate(async (surfaces) => {
    async function decode(png) { const image = new Image(); image.src = `data:image/png;base64,${png}`; await image.decode(); return image; }
    const base = await decode(surfaces.png);
    const canvas = document.createElement("canvas"); canvas.width = base.width; canvas.height = base.height;
    const context = canvas.getContext("2d"); context.drawImage(base, 0, 0);
    const scale = base.width / surfaces.width;
    for (const part of surfaces.parts) { const image = await decode(part.png); const b = part.bounds; context.drawImage(image, b.x * scale, b.y * scale, b.width * scale, b.height * scale); }
    return canvas.toDataURL("image/png").split(",")[1];
  }, surfaces);
  fs.writeFileSync(filename, Buffer.from(png, "base64"));
}

module.exports = { workspacePage, readerPage, captureReader, captureWorkspace };
