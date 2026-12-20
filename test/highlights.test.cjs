const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");

test("highlight collection preserves selections, includes archived articles and handles legacy sidecars safely", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-highlights-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const library = new ArticleLibrary(directory, async url => ({ url, title: url, text: "Saved article", blocks: [{ type: "html", html: "<p>Saved article</p>" }] }));
  const a = (await library.add("https://example.com/a")).entry, b = (await library.add("https://example.com/b")).entry;
  library.setState(b.id, "archived", true);
  fs.writeFileSync(path.join(path.dirname(library.filename(b.id)), "highlights.json"), JSON.stringify({ version: 1, texts: ["Archived paragraph", "Another selection"] }));
  const key = `clip-highlights-v1:${library.filename(a.id)}`;
  const records = { [key]: JSON.stringify({ version: 1, highlights: [{ id: "one", start: 0, end: 10, text: "One selection\nacross paragraphs" }, { id: "two", start: 11, end: 20, text: "Second selection" }] }) };
  assert.deepEqual(library.highlights(records).items.map(item => item.text), ["Archived paragraph", "Another selection", "One selection\nacross paragraphs", "Second selection"]);
  assert.deepEqual(library.highlights(records).items.at(-1).target, { context: "", id: "two", start: 11, end: 20, text: "Second selection" });
  records[key + ":translation:context"] = JSON.stringify({ version: 1, highlights: [{ start: 0, end: 2, text: "译文" }] });
  assert.equal(library.highlights(records).items.at(-1).text, "译文");
  records[key] = JSON.stringify({ version: 1, highlights: [{ start: 0, end: 3 }] });
  assert.deepEqual(library.highlights(records).missing, [{ articleId: a.id, key }]);
  library.delete(b.id); assert.ok(library.highlights(records).items.every(item => item.articleId !== b.id));
  library.undo(); assert.ok(library.highlights(records).items.some(item => item.articleId === b.id));
  const sidecar = path.join(path.dirname(library.filename(b.id)), "highlights.json"); fs.unlinkSync(sidecar);
  const outside = path.join(directory, "outside.json"); fs.writeFileSync(outside, JSON.stringify({ version: 1, texts: ["Must not read"] })); fs.symlinkSync(outside, sidecar);
  assert.ok(library.highlights(records).items.every(item => item.text !== "Must not read"));
});
