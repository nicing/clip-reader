const fs = require("node:fs"), path = require("node:path"), { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, ".."), version = require("../package.json").version, tag = `v${version}`;
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: root, stdio: "inherit", ...options });
const output = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: "utf8" }).trim();
if (output("git", ["status", "--porcelain"])) throw new Error("Commit source changes before publishing.");
if (output("git", ["rev-list", "-n", "1", tag]) !== output("git", ["rev-parse", "HEAD"])) throw new Error("The version tag must point to HEAD.");
const release = path.join(root, "release"), notarization = JSON.parse(fs.readFileSync(path.join(release, "notarization.json")));
if (notarization.status !== "Accepted") throw new Error("DMG notarization is not accepted.");
const packaged = JSON.parse(fs.readFileSync(path.join(release, "mac-universal/Clip Reader.app/Contents/Resources/app/package.json")));
if (packaged.version !== version) throw new Error("Packaged app version does not match the source version.");
const files = fs.readdirSync(release).filter(name => name.startsWith(`Clip-Reader-${version}-`) && /\.(dmg|zip|blockmap)$/.test(name) || name === "latest-mac.yml" || name === "SHA256SUMS").map(name => path.join(release, name));
if (!files.some(name => name.endsWith(".dmg")) || !files.some(name => name.endsWith(".zip")) || !files.some(name => name.endsWith("latest-mac.yml"))) throw new Error("DMG, ZIP and update metadata are required.");
for (const file of files.filter(name => name.endsWith(".dmg"))) { run("xcrun", ["stapler", "validate", file]); run("codesign", ["--verify", file]); }
run("shasum", ["-a", "256", "-c", "SHA256SUMS"], { cwd: release });
run("git", ["push", "origin", "main", tag]);
run("gh", ["release", "create", tag, ...files, "--repo", "nicing/clip-reader", "--verify-tag", "--title", `Clip Reader ${version}`, "--notes-file", `docs/releases/${tag}.md`, "--latest"]);
