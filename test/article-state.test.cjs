const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");

test("read, archive and favorite states persist independently and survive platform article refresh", async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "clip-article-states-")); t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const extract = async url => ({ url, title: "Article", text: "Full saved article", blocks: [{ type: "html", html: "<p>Full saved article</p>" }] });
  const library = new ArticleLibrary(folder, extract);
  const { entry } = await library.add("https://x.com/writer/status/1234");
  assert.equal(entry.read, false); assert.equal(entry.archived, false); assert.equal(entry.favorite, false);
  const document = fs.readFileSync(library.filename(entry.id), "utf8");
  for (const field of ["read", "archived", "favorite"]) library.setState(entry.id, field, true);
  assert.equal(fs.readFileSync(library.filename(entry.id), "utf8"), document, "state changes must not modify saved article content");
  const reopened = new ArticleLibrary(folder, extract);
  for (const field of ["read", "archived", "favorite"]) assert.equal(reopened.entry(entry.id)[field], true);
  reopened.setState(entry.id, "read", false);
  assert.equal(reopened.entry(entry.id).archived, true); assert.equal(reopened.entry(entry.id).favorite, true);
  const old = reopened.entry(entry.id); delete old.extractionVersion; reopened.saveEntry(old);
  await reopened.add(entry.url);
  assert.equal(reopened.entry(entry.id).read, false); assert.equal(reopened.entry(entry.id).archived, true); assert.equal(reopened.entry(entry.id).favorite, true);
  assert.throws(() => reopened.setState(entry.id, "title", true), /Unknown article state/);
  assert.throws(() => reopened.setState(entry.id, "read", "true"), /Unknown article state/);
  assert.throws(() => reopened.setState("../../outside", "read", true), /Unknown article/);
});

test("state changes made while an old platform article is refreshing survive its commit", async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "clip-article-state-race-")); t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let release, started;
  const waiting = new Promise(resolve => { release = resolve; }), extracting = new Promise(resolve => { started = resolve; });
  const url = "https://mp.weixin.qq.com/s/state-refresh";
  const content = { url, title: "Article", text: "Saved article", blocks: [{ type: "html", html: "<p>Saved article</p>" }] };
  const library = new ArticleLibrary(folder, async () => { started(); await waiting; return content; });
  const { entry } = await library.add(url, content); delete entry.extractionVersion; library.saveEntry(entry);
  const refresh = library.add(url); await extracting;
  for (const field of ["read", "archived", "favorite"]) library.setState(entry.id, field, true);
  release(); await refresh;
  for (const field of ["read", "archived", "favorite"]) assert.equal(library.entry(entry.id)[field], true);
});
