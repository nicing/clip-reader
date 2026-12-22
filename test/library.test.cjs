const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ArticleLibrary, articleURL } = require("../src/library.cjs");

test("library saves complete documents, deduplicates URLs, and survives restart and damaged entries", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-library-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let calls = 0;
  const extract = async () => { calls++; return { url: "https://example.com/article", title: "A saved article", author: "Reader", text: "The complete article.", blocks: [{ type: "html", html: "<p>The complete article.</p>" }] }; };
  const library = new ArticleLibrary(directory, extract);
  const added = await library.add("example.com/article#section");
  assert.equal(added.duplicate, false);
  assert.equal(JSON.parse(fs.readFileSync(library.filename(added.entry.id))).text, "The complete article.");
  assert.equal((await library.add("https://example.com/article")).duplicate, true);
  assert.equal(calls, 1);
  assert.equal((await library.add("https://example.com/redirect")).duplicate, true);
  const reopened = new ArticleLibrary(directory, extract);
  fs.mkdirSync(path.join(directory, "00000000-0000-0000-0000-000000000000"));
  fs.writeFileSync(path.join(directory, "00000000-0000-0000-0000-000000000000", "metadata.json"), "broken");
  assert.deepEqual(reopened.list(), [added.entry]);
  assert.throws(() => library.filename("../../elsewhere"), /Unknown/);
  await assert.rejects(library.add("file:///etc/passwd"), { code: "INVALID_URL" });
  assert.throws(() => articleURL("https://user:secret@example.com/"), { code: "INVALID_URL" });
});

test("failed and concurrent additions leave no incomplete library entries", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-library-failure-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let reject;
  const library = new ArticleLibrary(directory, () => new Promise((_resolve, fail) => { reject = fail; }));
  const pending = library.add("https://example.com/first");
  await assert.rejects(library.add("https://example.com/second"), { code: "BUSY" });
  reject(new Error("Offline"));
  await assert.rejects(pending, /Offline/);
  assert.equal(library.busy, false);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test("a resolved X Article replaces a saved post preview in place and keeps highlights", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-x-preview-refresh-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const url = "https://x.com/writer/status/200";
  let full = false;
  const library = new ArticleLibrary(directory, async () => ({ url, title: full ? "Full Article" : "Preview", text: full ? "The entire article." : "Short preview", blocks: [{ type: "text", text: "Saved text" }], ...(full ? { xArticleId: "300" } : {}) }));
  const original = (await library.add(url)).entry;
  const highlights = path.join(path.dirname(library.filename(original.id)), "highlights.json");
  fs.writeFileSync(highlights, "saved highlights");
  full = true;
  const updated = await library.add("https://x.com/writer/article/200");
  assert.equal(updated.duplicate, false);
  assert.equal(updated.entry.id, original.id);
  assert.equal(updated.entry.savedAt, original.savedAt);
  assert.equal(updated.entry.xArticleId, "300");
  assert.equal(JSON.parse(fs.readFileSync(library.filename(original.id))).text, "The entire article.");
  assert.equal(fs.readFileSync(highlights, "utf8"), "saved highlights");
  assert.equal(library.list().length, 1);
  assert.equal((await library.add("https://x.com/writer/article/200")).duplicate, true);
});

test("re-adding a legacy platform article refreshes it in place and retains highlights", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-library-refresh-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let calls = 0;
  let offline = false;
  const url = "https://x.com/writer/status/123456";
  const library = new ArticleLibrary(directory, async () => {
    if (offline) throw new Error("Offline");
    const text = ++calls === 1 ? "Old truncated preview" : "The full article and its final paragraph.";
    return { url, title: "An X article", text, blocks: [{ type: "html", html: `<p>${text}</p>` }] };
  });
  const original = (await library.add(url)).entry;
  const filename = library.filename(original.id);
  const metadata = path.join(path.dirname(filename), "metadata.json");
  const legacy = JSON.parse(fs.readFileSync(metadata));
  delete legacy.extractionVersion;
  fs.writeFileSync(metadata, JSON.stringify(legacy));
  const highlightPath = path.join(path.dirname(filename), "highlights.json");
  const highlights = JSON.stringify({ version: 1, texts: ["A saved highlight"] });
  fs.writeFileSync(highlightPath, highlights);
  offline = true;
  await assert.rejects(library.add(url), /Offline/);
  assert.equal(JSON.parse(fs.readFileSync(filename)).text, "Old truncated preview");
  offline = false;
  const refreshed = await library.add(url);
  assert.equal(refreshed.duplicate, false);
  assert.equal(refreshed.entry.id, original.id);
  assert.equal(refreshed.entry.savedAt, original.savedAt);
  assert.equal(JSON.parse(fs.readFileSync(filename)).text, "The full article and its final paragraph.");
  assert.equal(fs.readFileSync(highlightPath, "utf8"), highlights);
  assert.equal(library.list().length, 1);
  assert.equal((await library.add(url)).duplicate, true);
  assert.equal(calls, 2);
});

test("a failed metadata replacement rolls back the article body during refresh", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-library-rollback-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let text = "Old article";
  const url = "https://mp.weixin.qq.com/s/test";
  const library = new ArticleLibrary(directory, async () => ({ url, title: "Article", text, blocks: [{ type: "html", html: `<p>${text}</p>` }] }));
  const original = (await library.add(url)).entry;
  const filename = library.filename(original.id);
  const metadata = path.join(path.dirname(filename), "metadata.json");
  delete original.extractionVersion;
  fs.writeFileSync(metadata, JSON.stringify(original));
  text = "Full updated article";
  const rename = fs.renameSync;
  fs.renameSync = (source, target) => {
    if (target === metadata) throw Object.assign(new Error("Metadata replacement failed"), { code: "EIO" });
    return rename(source, target);
  };
  try { await assert.rejects(library.add(url), { code: "EIO" }); }
  finally { fs.renameSync = rename; }
  assert.equal(JSON.parse(fs.readFileSync(filename)).text, "Old article");
  assert.deepEqual(JSON.parse(fs.readFileSync(metadata)), original);
  assert.equal(fs.readdirSync(directory).length, 1);
  assert.equal(library.busy, false);
  await library.add(url);
  assert.equal(JSON.parse(fs.readFileSync(filename)).text, text);
});

test("pinning, group sorting, editing and independent copies persist without losing highlights", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-library-actions-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const extract = async (url) => ({ url, title: new URL(url).pathname.slice(1), text: "Saved body", blocks: [{ type: "html", html: "<p>Saved body</p>" }] });
  const library = new ArticleLibrary(directory, extract);
  const a = (await library.add("https://example.com/one")).entry;
  const b = (await library.add("https://example.com/two")).entry;
  const c = (await library.add("https://example.com/three")).entry;
  const ids = () => library.list().map((entry) => entry.id);
  assert.deepEqual(ids(), [c.id, b.id, a.id]);
  library.pin(a.id); library.pin(b.id);
  assert.deepEqual(ids(), [b.id, a.id, c.id]);
  library.move(a.id, b.id);
  assert.deepEqual(ids(), [a.id, b.id, c.id]);
  library.move(c.id, a.id);
  assert.deepEqual(ids(), [a.id, b.id, c.id]);
  assert.equal(library.entry(c.id).pinned, undefined);
  library.pin(a.id);
  assert.deepEqual(ids(), [b.id, a.id, c.id]);
  const highlights = path.join(path.dirname(library.filename(a.id)), "highlights.json");
  fs.writeFileSync(highlights, JSON.stringify({ version: 1, texts: ["Saved body"] }));
  const copy = library.duplicate(a.id);
  assert.equal(copy.pinned, false);
  assert.deepEqual(ids(), [b.id, copy.id, a.id, c.id]);
  library.rename(copy.id, "A new title");
  assert.equal(JSON.parse(fs.readFileSync(library.filename(copy.id))).title, "A new title");
  assert.equal(library.entry(a.id).title, "one");
  assert.equal(fs.readFileSync(path.join(path.dirname(library.filename(copy.id)), "highlights.json"), "utf8"), fs.readFileSync(highlights, "utf8"));
  library.remove(copy.id);
  assert.ok(fs.existsSync(highlights));
  assert.deepEqual(new ArticleLibrary(directory, extract).list(), library.list());
  assert.throws(() => library.rename(a.id, " "), /title/);
  assert.throws(() => library.remove("../../outside"), /Unknown/);
  const other = path.join(directory, "00000000-0000-0000-0000-000000000000");
  fs.symlinkSync(path.dirname(library.filename(a.id)), other);
  assert.throws(() => library.filename(path.basename(other)), /Unknown/);
  assert.equal((await library.add("https://example.com/one")).entry.id, a.id);
});
