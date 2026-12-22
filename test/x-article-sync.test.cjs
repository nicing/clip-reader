const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { XArticleSync } = require("../src/x-article-sync.cjs");
const { parsePage, articleFromTweet, XBookmarksClient } = require("../src/x-bookmarks.cjs");
const { ArticleLibrary } = require("../src/library.cjs");
const tweet = (id, articleId) => ({ rest_id: id, legacy: { full_text: "Post preview" }, ...(articleId ? { article: { article_results: { result: { rest_id: articleId, title: "Article", content_state: { blocks: [{ type: "unstyled", text: "Full article" }] } } } } } : {}) });
const page = (tweets, cursor = "") => ({ tweets, articles: tweets.map(articleFromTweet).filter(Boolean), cursor });

test("bookmark parser accepts only explicit Articles, including module timelines and visibility wrappers", () => {
  const ordinary = { ...tweet("1"), note_tweet: { note_tweet_results: { result: { text: "A very long ordinary post" } } } };
  const payload = { data: { bookmark_timeline: { timeline: { instructions: [{ entries: [{ content: { items: [{ item: { itemContent: { tweet_results: { result: ordinary } } } }, { item: { itemContent: { tweet_results: { result: { tweet: tweet("2", "20") } } } } }] } }, { content: { cursorType: "Bottom", value: "next" } }] }] } } } };
  const parsed = parsePage(payload);
  assert.equal(parsed.tweets.length, 2); assert.deepEqual(parsed.articles.map(item => item.id), ["20"]); assert.equal(parsed.cursor, "next");
  assert.throws(() => parsePage({ errors: [{ message: "invalid" }] }), /X_API_CHANGED/);
});

test("sync imports Articles only, persists dedup, resumes old pages and keeps failed imports pending", async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "clip-x-sync-")); t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let fail = true, now = 100000;
  const library = new ArticleLibrary(path.join(folder, "articles"), async () => { throw new Error("No public scraping for X sync"); });
  const calls = [];
  const client = { login: async () => ({ browser: "chrome", profile: "Default", browserName: "Chrome" }), account: async () => ({ id: "1", username: "reader_user" }), page: async cursor => { calls.push(cursor); return !cursor ? page([tweet("1"), tweet("2", "20")], "old") : page([tweet("3", "30")]); }, article: async item => { if (item.id === "30" && fail) throw new Error("Temporary failure"); return { ...item, url: `https://x.com/writer/status/${item.tweetId}` }; } };
  const options = { filename: path.join(folder, "sync.json"), library, client, now: () => now, pause: 0, maxPages: 1, extract: async item => ({ url: item.url, title: "Article " + item.id, text: "Full article text", blocks: [{ type: "html", html: "<p>Full article text</p>" }], xArticleId: item.id }) };
  const sync = new XArticleSync(options); t.after(() => sync.close());
  sync.state.enabled = true;
  await sync.sync(); assert.equal(library.list().length, 1); assert.equal(sync.state.backfillCursor, "old");
  now += 30 * 60000;
  const resumed = new XArticleSync({ ...options, maxPages: 3 }); t.after(() => resumed.close());
  await resumed.sync(); assert.equal(library.list().length, 1); assert.equal(resumed.state.pending.length, 1); assert.ok(calls.includes("old"));
  fail = false; await resumed.sync(true); assert.equal(library.list().length, 2); assert.equal(resumed.state.pending.length, 0);
  const id = library.list()[0].id; library.remove(id); await resumed.sync(true);
  assert.equal(library.list().length, 1, "locally deleted synchronized Articles must not be recreated");
  const text = fs.readFileSync(options.filename, "utf8"); assert.ok(!text.includes("cookie") && !text.includes("auth_token"));
});

test("sync cancellation stops imports and preserves existing articles", async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "clip-x-cancel-")); t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  const library = new ArticleLibrary(path.join(folder, "articles"), async () => {});
  const sync = new XArticleSync({ filename: path.join(folder, "sync.json"), library, pause: 0, client: { login: async () => ({}), account: async () => ({ id: "1", username: "reader_user" }), page: async (_cursor, _credentials, signal) => { started(); return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })); } }, extract: async () => {} });
  t.after(() => sync.close()); sync.state.enabled = true;
  const pending = sync.sync(); await waiting; sync.setEnabled(false); await pending;
  assert.equal(sync.running, false); assert.equal(library.list().length, 0); assert.equal(sync.status().enabled, false);
});

test("GraphQL errors do not advance bookmarks; rate limits/auth failures remain explicit; previews are rejected", async () => {
  const credentials = { cookieHeader: "ct0=test; auth_token=test", csrfToken: "test" }, signal = new AbortController().signal;
  for (const [status, code] of [[401, "X_AUTH_REQUIRED"], [429, "X_RATE_LIMITED"]]) {
    const client = new XBookmarksClient(async () => new Response("", { status }));
    await assert.rejects(client.page("", credentials, signal), { code });
  }
  const client = new XBookmarksClient(async () => Response.json({ data: { tweetResult: { result: tweet("2", "20") } } }));
  client.fetch = async () => { const value = tweet("2", "20"); delete value.article.article_results.result.content_state; return Response.json({ data: { tweetResult: { result: value } } }); };
  await assert.rejects(client.article({ id: "20", tweetId: "2" }, credentials, signal), { code: "X_ARTICLE_UNAVAILABLE" });
});

test("manual X Article imports resolve unknown Article IDs and reject previews and mismatched posts", async () => {
  const signal = new AbortController().signal, credentials = {};
  let value = tweet("2", "20");
  const client = new XBookmarksClient(async url => {
    const parsed = new URL(url);
    assert.equal(JSON.parse(parsed.searchParams.get("variables")).tweetId, "2");
    assert.equal(JSON.parse(parsed.searchParams.get("fieldToggles")).withArticleRichContentState, true);
    return Response.json({ data: { tweetResult: { result: value } } });
  });
  assert.equal((await client.article({ tweetId: "2" }, credentials, signal)).id, "20");
  value = { tweet: tweet("2", "20") };
  assert.equal((await client.article({ tweetId: "2" }, credentials, signal)).id, "20");
  value = tweet("3", "20");
  await assert.rejects(client.article({ tweetId: "2" }, credentials, signal), { code: "X_ARTICLE_UNAVAILABLE" });
  value = tweet("2", "20"); delete value.article.article_results.result.content_state;
  await assert.rejects(client.article({ tweetId: "2" }, credentials, signal), { code: "X_ARTICLE_UNAVAILABLE" });
  value = tweet("2");
  assert.equal(await client.article({ tweetId: "2" }, credentials, signal), null);
  await assert.rejects(client.article({ id: "20", tweetId: "2" }, credentials, signal), { code: "X_ARTICLE_UNAVAILABLE" });
  value = { __typename: "TweetUnavailable" };
  await assert.rejects(client.article({ tweetId: "2" }, credentials, signal), { code: "X_ARTICLE_UNAVAILABLE" });
});

test("an interrupted incremental scan resumes its cursor instead of skipping known head pages", async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "clip-x-resume-")); t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const library = new ArticleLibrary(path.join(folder, "articles"), async () => {});
  let fail = true;
  const calls = [];
  const sync = new XArticleSync({ filename: path.join(folder, "sync.json"), library, pause: 0, client: { login: async () => ({}), account: async () => ({ id: "1", username: "reader_user" }), page: async cursor => { calls.push(cursor); if (cursor && fail) throw new Error("offline"); return cursor ? page([tweet("2", "20")]) : page([tweet("3", "30")], "older"); }, article: async item => ({ ...item, url: `https://x.com/w/status/${item.tweetId}` }) }, extract: async item => ({ url: item.url, title: "Article", text: "Full article", blocks: [{ type: "html", html: "<p>Full article</p>" }], xArticleId: item.id }) });
  t.after(() => sync.close()); sync.state.enabled = true; sync.state.hasBaseline = true; sync.state.seen = ["1"];
  await sync.sync(true); assert.equal(sync.state.backfillCursor, "older"); assert.equal(library.list().length, 1);
  fail = false; await sync.sync(true); assert.equal(library.list().length, 2); assert.deepEqual(calls, ["", "older", "older"]);
});

test("sync deduplicates an Article already saved through its direct article URL", async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "clip-x-existing-")); t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const content = { title: "Article", text: "Full article", blocks: [{ type: "html", html: "<p>Full article</p>" }] };
  const library = new ArticleLibrary(folder, async url => ({ ...content, url }));
  const original = await library.add("https://x.com/i/article/900001");
  const imported = await library.add("https://x.com/writer/status/800001", { ...content, url: "https://x.com/writer/status/800001", xArticleId: "900001" });
  assert.equal(imported.duplicate, true); assert.equal(imported.entry.id, original.entry.id); assert.equal(library.list().length, 1);
});
