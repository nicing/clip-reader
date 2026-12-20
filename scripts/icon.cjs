const fs = require("node:fs"), path = require("node:path"), { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, ".."), iconset = path.join(root, "generated/ClipReader.iconset");
fs.mkdirSync(iconset, { recursive: true });
for (const size of [16, 32, 128, 256, 512]) for (const scale of [1, 2]) {
  execFileSync("sips", ["-z", String(size * scale), String(size * scale), path.join(root, "generated/logo.png"), "--out", path.join(iconset, `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`)], { stdio: "ignore" });
}
execFileSync("iconutil", ["-c", "icns", iconset, "-o", path.join(root, "generated/ClipReader.icns")]);
