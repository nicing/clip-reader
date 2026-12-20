const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, ".."), release = path.join(root, "release");
const profile = process.env.APPLE_KEYCHAIN_PROFILE;
const key = process.env.APPLE_API_KEY, keyId = process.env.APPLE_API_KEY_ID, issuer = process.env.APPLE_API_ISSUER;
const credentials = profile ? ["--keychain-profile", profile] : key && keyId && issuer ? ["--key", key, "--key-id", keyId, "--issuer", issuer] : null;
if (!credentials) throw new Error("Set APPLE_KEYCHAIN_PROFILE or the three APPLE_API_* variables. Credentials must stay outside the repository.");
fs.rmSync(release, { recursive: true, force: true });
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, stdio: "inherit", ...options });
run(process.execPath, ["scripts/prepare-reader.cjs"]);
run(process.execPath, ["scripts/icon.cjs"]);
run(process.execPath, ["node_modules/electron-builder/out/cli/cli.js", "--config", "electron-builder.cjs", "--mac", "--universal", "--publish", "never"], { env: { ...process.env, CLIP_READER_NOTARIZE: "1" } });
const app = path.join(release, "mac-universal/Clip Reader.app");
run("codesign", ["--verify", "--deep", "--strict", app]);
run("xcrun", ["stapler", "validate", app]);
for (const name of fs.readdirSync(release).filter(name => name.endsWith(".dmg"))) {
  const dmg = path.join(release, name);
  const result = JSON.parse(execFileSync("xcrun", ["notarytool", "submit", dmg, ...credentials, "--wait", "--output-format", "json"], { cwd: root, encoding: "utf8", timeout: 30 * 60 * 1000 }));
  fs.writeFileSync(path.join(release, "notarization.json"), JSON.stringify(result, null, 2) + "\n");
  if (result.status !== "Accepted") throw new Error(`DMG notarization was ${result.status}; inspect release/notarization.json.`);
  run("xcrun", ["stapler", "staple", dmg]);
  run("xcrun", ["stapler", "validate", dmg]);
  run("codesign", ["--verify", "--verbose=2", dmg]);
  run("spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", "--verbose=2", dmg]);
}
const files = fs.readdirSync(release).filter(name => /\.(dmg|zip|blockmap)$/.test(name) || name === "latest-mac.yml");
fs.writeFileSync(path.join(release, "SHA256SUMS"), files.sort().map(name => `${crypto.createHash("sha256").update(fs.readFileSync(path.join(release, name))).digest("hex")}  ${name}`).join("\n") + "\n");
console.log("Signed, notarized and stapled release artifacts are ready in release/.");
