const { test } = require("node:test"), assert = require("node:assert/strict"), { EventEmitter } = require("node:events");
const { UpdateController } = require("../src/updates.cjs");
function fixture(enabled = true) {
  const updater = new EventEmitter(), calls = [];
  updater.checkForUpdates = async () => { calls.push("check"); updater.emit("update-available", { version: "0.2.0" }); };
  updater.downloadUpdate = async () => { calls.push("download"); updater.emit("download-progress", { percent: 42 }); updater.emit("update-downloaded", { version: "0.2.0" }); };
  updater.quitAndInstall = () => calls.push("install");
  const controller = new UpdateController({ updater, version: "0.1.0", enabled, prepareInstall: async () => { calls.push("flush"); } });
  return { updater, controller, calls };
}
test("updates require an explicit download and install, with pending article writes flushed first", async () => {
  const { updater, controller, calls } = fixture();
  assert.equal(updater.autoDownload, false); assert.equal(updater.autoInstallOnAppQuit, false); assert.equal(updater.allowDowngrade, false);
  await controller.download(); await controller.install(); assert.deepEqual(calls, []);
  await controller.check(); assert.equal(controller.status().status, "available"); assert.deepEqual(calls, ["check"]);
  await controller.check(); assert.deepEqual(calls, ["check"], "checking cannot discard an available update");
  await controller.download(); assert.equal(controller.status().status, "downloaded");
  await controller.install(); await controller.install(); assert.deepEqual(calls, ["check", "download", "flush", "install"]);
});
test("network and invalid update errors cannot install and can be retried", async () => {
  const { updater, controller, calls } = fixture();
  updater.checkForUpdates = async () => { throw new Error("offline"); };
  await controller.check(); assert.equal(controller.status().error, "UPDATE_FAILED");
  updater.checkForUpdates = async () => updater.emit("update-available", { version: "0.2.0" });
  await controller.check();
  updater.downloadUpdate = async () => { throw new Error("sha512 checksum mismatch"); };
  await controller.download(); assert.equal(controller.status().error, "UPDATE_INVALID");
  await controller.install(); assert.equal(calls.includes("install"), false);
  updater.checkForUpdates = async () => updater.emit("update-not-available", {});
  await controller.check(); assert.equal(controller.status().status, "current");
});
test("development mode and overlapping checks never start a download", async () => {
  const disabled = fixture(false); await disabled.controller.check(); disabled.controller.start(); disabled.controller.stop(); assert.deepEqual(disabled.calls, []);
  const { updater, controller, calls } = fixture();
  let finish; updater.checkForUpdates = () => { calls.push("check"); return new Promise(resolve => { finish = resolve; }); };
  const first = controller.check(); await controller.check(); assert.deepEqual(calls, ["check"]); finish(); await first;
});
