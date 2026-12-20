const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-x-login-cleanup-"));
const profile = path.join(directory, "profile");
const manifest = path.join(directory, "snapshot.json");
const bootstrap = path.join(directory, "main.cjs");
let temporary;
try {
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, "x-article-sync.json"), JSON.stringify({ enabled: true }));
  const workerSource = `
    const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
    const directory = path.join(os.tmpdir(), "ft-ff-cookies-synthetic");
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, "cookies.sqlite"), "Synthetic snapshot; no real credentials.", { mode: 0o600 });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  `;
  fs.writeFileSync(bootstrap, `
    const fs = require("node:fs"), path = require("node:path");
    const { app, session } = require("electron");
    const threads = require("node:worker_threads");
    const Worker = threads.Worker;
    app.setPath("userData", ${JSON.stringify(profile)});
    app.whenReady().then(() => {
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (_details, callback) => callback({ cancel: true }));
    });
    // Preserve the real login, sync and quit handlers; replace only cookie extraction.
    threads.Worker = class extends Worker {
      constructor(filename, options) {
        if (path.basename(filename) !== "x-cookie-worker.cjs") throw new Error("Unexpected Worker.");
        super(${JSON.stringify(workerSource)}, { eval: true, env: options.env });
        const temporary = options.env.TMPDIR;
        fs.writeFileSync(${JSON.stringify(manifest)}, JSON.stringify({ temporary }));
        const timer = setInterval(() => {
          if (!fs.existsSync(path.join(temporary, "ft-ff-cookies-synthetic", "cookies.sqlite"))) return;
          clearInterval(timer);
          fs.writeFileSync(${JSON.stringify(manifest)}, JSON.stringify({ temporary, snapshotCreated: true, mode: fs.statSync(temporary).mode & 0o777 }));
          app.quit();
        }, 5);
      }
      async terminate() {
        // Model a slow cookie subprocess so window shutdown cannot hide the race.
        await new Promise(resolve => setTimeout(resolve, 100));
        return super.terminate();
      }
    };
    require(${JSON.stringify(path.join(root, "src/main.cjs"))});
  `);
  const child = spawnSync(require("electron"), [bootstrap, `--user-data-dir=${profile}`], {
    env: { ...process.env, CLIP_READER_HEADLESS: "1" }, encoding: "utf8", timeout: 15000,
  });
  if (fs.existsSync(manifest)) temporary = JSON.parse(fs.readFileSync(manifest, "utf8")).temporary;
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const snapshot = JSON.parse(fs.readFileSync(manifest, "utf8"));
  assert.equal(snapshot.snapshotCreated, true, "quit must occur while a synthetic cookie snapshot exists");
  assert.equal(snapshot.mode, 0o700, "cookie snapshots must be in a private directory");
  assert.equal(fs.existsSync(temporary), false, "app.quit must wait for the login Worker and remove its cookie snapshot directory");
  console.log("Quitting during X login waits for Worker termination and removes the private synthetic cookie snapshot.");
} finally {
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
  fs.rmSync(directory, { recursive: true, force: true });
}
