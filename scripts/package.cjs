const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

(async () => {
  const { packager } = await import("@electron/packager");
  const root = path.resolve(__dirname, "..");
  const iconset = path.join(root, "generated/ClipReader.iconset");
  fs.mkdirSync(iconset, { recursive: true });
  const logo = path.join(root, "generated/logo.png");
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      execFileSync("sips", ["-z", String(size * scale), String(size * scale), logo, "--out", path.join(iconset, `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`)], { stdio: "ignore" });
    }
  }
  const icon = path.join(root, "generated/ClipReader.icns");
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", icon]);
  const apps = await packager({
    dir: root, out: path.join(root, "dist"), name: "Clip Reader", platform: "darwin", arch: process.arch,
    appBundleId: "com.nicing.clip-reader", appCategoryType: "public.app-category.productivity",
    icon, overwrite: true, prune: true, asar: false,
    ignore: [/^\/(test|test-results|scripts|dist)(\/|$)/, /^\/(README\.md|package-lock\.json|\.gitignore)$/, /^\/generated\/ClipReader\.(iconset|icns)(\/|$)/],
    extendInfo: {
      CFBundleDocumentTypes: [{ CFBundleTypeName: "Clip document", CFBundleTypeRole: "Viewer", LSHandlerRank: "Alternate", CFBundleTypeExtensions: ["clip"] }],
      NSHighResolutionCapable: true,
    },
  });
  for (const directory of apps) {
    const app = path.join(directory, "Clip Reader.app");
    const notices = path.join(app, "Contents/Resources/app/licenses");
    for (const name of ["LICENSE", "LICENSES.chromium.html"]) {
      fs.copyFileSync(path.join(directory, name), path.join(notices, `Electron-${name}`));
    }
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
    execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
    console.log(`Built and verified: ${app}`);
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
