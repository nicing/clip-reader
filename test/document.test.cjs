const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { openDocument } = require("../src/document.cjs");

test("opens a Clip, resolves sibling Eagle media, and bounds reads/writes", (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clip-document-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const documentDir = path.join(root, "Library.library/images/article.info");
  const mediaDir = path.join(root, "Library.library/images/picture.info");
  fs.mkdirSync(documentDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  const filename = path.join(documentDir, "article.clip");
  fs.writeFileSync(filename, JSON.stringify({ title: "A Clip", text: "Article text." }));
  fs.writeFileSync(path.join(mediaDir, "metadata.json"), JSON.stringify({ name: "photo", ext: "png" }));
  fs.writeFileSync(path.join(mediaDir, "photo.png"), "image");
  const document = openDocument(filename);
  assert.equal(document.data.title, "A Clip");
  assert.equal(document.getItem("picture").filePath, path.join(mediaDir, "photo.png"));
  assert.equal(document.getItem("../../outside"), null);
  const outside = path.join(root, "outside.png");
  fs.writeFileSync(outside, "outside");
  assert.equal(document.allowedMedia(outside), null);
  fs.symlinkSync(outside, path.join(documentDir, "escape.png"));
  assert.equal(document.allowedMedia(path.join(documentDir, "escape.png")), null);
  const highlights = JSON.stringify({ version: 1, texts: ["Article text."] });
  document.writeHighlights(document.highlightPath, highlights);
  assert.equal(fs.readFileSync(document.highlightPath, "utf8"), highlights);
  assert.throws(() => document.writeHighlights(filename, highlights));
  fs.unlinkSync(document.highlightPath);
  fs.symlinkSync(outside, document.highlightPath);
  assert.throws(() => document.writeHighlights(document.highlightPath, highlights), /symbolic link/);
  assert.equal(fs.readFileSync(outside, "utf8"), "outside");
});

test("accepts legacy pack directories and reports malformed documents", (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clip-legacy-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const filename = path.join(root, "post.json");
  fs.writeFileSync(filename, JSON.stringify({ blocks: [{ type: "text", text: "Legacy" }] }));
  assert.equal(openDocument(root).filename, filename);
  fs.writeFileSync(filename, "{}");
  assert.throws(() => openDocument(root), /does not contain/);
  fs.writeFileSync(filename, "{invalid");
  assert.throws(() => openDocument(root), SyntaxError);
});
