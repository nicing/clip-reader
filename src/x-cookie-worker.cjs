const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

(async () => {
  const base = path.resolve(__dirname, "../generated/x-cookies");
  const { getBrowser, browserUserDataDir } = await import(pathToFileURL(path.join(base, "browsers.js")));
  const { extractChromeXCookies } = await import(pathToFileURL(path.join(base, "chrome-cookies.js")));
  const { extractFirefoxXCookies } = await import(pathToFileURL(path.join(base, "firefox-cookies.js")));
  const choices = workerData?.browser ? [workerData.browser] : ["arc", "chrome", "edge", "firefox", "brave"];
  for (const id of choices) {
    try {
      const browser = getBrowser(id);
      if (browser.cookieBackend === "firefox") {
        const cookies = extractFirefoxXCookies();
        if (cookies.cookieHeader?.includes("auth_token=")) { parentPort.postMessage({ ...cookies, browser: id, profile: "", browserName: browser.displayName }); return; }
        continue;
      }
      const directory = browserUserDataDir(browser);
      if (!directory || !fs.existsSync(directory)) continue;
      const profiles = workerData?.profile ? [workerData.profile] : fs.readdirSync(directory).filter(name => name === "Default" || /^Profile \d+$/.test(name)).sort();
      for (const profile of profiles) {
        try {
          const cookies = extractChromeXCookies(directory, profile, browser);
          if (cookies.cookieHeader?.includes("auth_token=")) { parentPort.postMessage({ ...cookies, browser: id, profile, browserName: browser.displayName }); return; }
        } catch {}
      }
    } catch {}
  }
  parentPort.postMessage({ error: "X_AUTH_REQUIRED" });
})().catch(() => parentPort.postMessage({ error: "X_AUTH_REQUIRED" }));
