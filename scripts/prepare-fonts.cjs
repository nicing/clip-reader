const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const manifest = require("../assets/font-manifest.json");
const input = process.argv[2] || "/Applications/Clip Reader.app";
const source = input.endsWith(".app") ? path.join(input, "Contents/Resources/app/assets/fonts") : input;
const destination = path.resolve(__dirname, "../assets/fonts");
fs.mkdirSync(destination, { recursive: true });
for (const [name, expected] of Object.entries(manifest)) {
  const data = fs.readFileSync(path.join(source, name));
  if (crypto.createHash("sha256").update(data).digest("hex") !== expected) throw new Error(`Unexpected font file: ${name}`);
  fs.writeFileSync(path.join(destination, name), data);
}
console.log("Verified font assets copied from the local app. Original font licenses apply.");
