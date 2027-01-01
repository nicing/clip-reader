const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const acorn = require("acorn");
const root = path.resolve(__dirname, "..");

test("Reader CSS, markup and interaction functions stay identical to the plugin", () => {
  const original = fs.readFileSync(path.resolve(root, "vendor/clip/Eagle-extension/viewer/clip.html"), "utf8");
  const generated = fs.readFileSync(path.join(root, "generated/viewer/clip.html"), "utf8");
  assert.equal(generated.match(/<style>[\s\S]*?<\/style>/)[0], original.match(/<style>[\s\S]*?<\/style>/)[0]);
  assert.equal(generated.replace('<script src="./clip.js"></script>', "").replace('<link rel="stylesheet" href="/reader-fonts.css">\n', "").replace('<link rel="stylesheet" href="/reader.css">\n', ""), original.replace(/<script>[\s\S]*?<\/script>/, ""));
  const script = fs.readFileSync(path.join(root, "generated/viewer/clip.js"), "utf8");
  const originalScript = original.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
  const parse = (source) => acorn.parse(source, { ecmaVersion: "latest" }).body;
  const adapters = new Set(["getViewerHtmlPath", "discoverBridge", "bridgeBaseUrl", "ensureLocalProxyServer", "toLocalProxyEmbedUrl", "copyTextToClipboard", "isToolbarInteractionActive", "applyContentWidth", "updateReaderWidthButtons", "initHighlights", "saveHighlights", "startTranslation", "applyTranslationRender", "monitorTranslationSession"]);
  function withoutAdapters(source) {
    source = source.replace(".concat(window.clipHost.readerFonts)", "");
    source = source.replace(/\/\* clip-reader-auto-translation \*\/[\s\S]*?\/\* clip-reader-auto-translation:end \*\//, "");
    source = source.replace("new ResizeObserver(updateReaderWidthButtons).observe(card);", "");
    const ranges = [];
    function walk(node) {
      if (node.type === "FunctionDeclaration" && adapters.has(node.id?.name)) { ranges.push([node.start, node.end]); return; }
      if (node.type === "CallExpression" && node.callee.name === "applyContentWidth") { ranges.push([node.start, node.end]); return; }
      if (node.type === "VariableDeclaration" && node.declarations.some((declaration) => ["http", "fs", "path"].includes(declaration.id.name) || declaration.id.type === "ObjectPattern" && declaration.id.properties.some((property) => property.key.name === "fileURLToPath"))) { ranges.push([node.start, node.end]); return; }
      for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === "string") walk(child);
    }
    walk(acorn.parse(source, { ecmaVersion: "latest" }));
    for (const [start, end] of ranges.sort((a, b) => b[0] - a[0])) source = source.slice(0, start) + source.slice(end);
    return source.replace(/^\s*\n/gm, "");
  }
  assert.equal(withoutAdapters(originalScript), withoutAdapters(script));
  const before = parse(originalScript).filter((node) => node.type === "FunctionDeclaration" && !adapters.has(node.id.name));
  const after = parse(script).filter((node) => node.type === "FunctionDeclaration" && !adapters.has(node.id.name));
  assert.equal(before.length, after.length);
  before.forEach((node, index) => assert.equal(withoutAdapters(originalScript.slice(node.start, node.end)), withoutAdapters(script.slice(after[index].start, after[index].end)), node.id.name));
});
