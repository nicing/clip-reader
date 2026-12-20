const { EventEmitter } = require("node:events");

class UpdateController extends EventEmitter {
  constructor({ updater, version, enabled, prepareInstall = async () => {} }) {
    super();
    this.updater = updater;
    this.prepareInstall = prepareInstall;
    this.state = { status: enabled ? "idle" : "disabled", currentVersion: version, version: "", percent: 0 };
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.on("checking-for-update", () => this.set({ status: "checking" }));
    updater.on("update-available", info => this.set({ status: "available", version: info.version, percent: 0 }));
    updater.on("update-not-available", () => this.set({ status: "current", version: "", percent: 0 }));
    updater.on("download-progress", progress => this.set({ status: "downloading", percent: Math.max(0, Math.min(100, Number(progress.percent) || 0)) }));
    updater.on("update-downloaded", info => this.set({ status: "downloaded", version: info.version, percent: 100 }));
    updater.on("error", error => this.fail(error));
  }
  status() { return { ...this.state }; }
  set(value) { Object.assign(this.state, value); this.emit("changed", this.status()); }
  fail(error) {
    this.set({ status: "error", error: /signature|code.?sign|checksum|sha512/i.test(error?.message || "") ? "UPDATE_INVALID" : "UPDATE_FAILED" });
  }
  async check() {
    if (!["idle", "current", "error"].includes(this.state.status)) return this.status();
    this.set({ status: "checking", error: "" });
    try { await this.updater.checkForUpdates(); } catch (error) { this.fail(error); }
    return this.status();
  }
  async download() {
    if (this.state.status !== "available") return this.status();
    this.set({ status: "downloading", percent: 0, error: "" });
    try { await this.updater.downloadUpdate(); } catch (error) { this.fail(error); }
    return this.status();
  }
  async install() {
    if (this.state.status !== "downloaded") return this.status();
    this.set({ status: "installing" });
    try { await this.prepareInstall(); this.updater.quitAndInstall(); } catch (error) { this.fail(error); }
    return this.status();
  }
  start() {
    if (this.state.status === "disabled") return;
    this.initial = setTimeout(() => void this.check(), 15000);
    this.interval = setInterval(() => void this.check(), 4 * 60 * 60 * 1000);
    this.initial.unref(); this.interval.unref();
  }
  stop() { clearTimeout(this.initial); clearInterval(this.interval); }
}
module.exports = { UpdateController };
