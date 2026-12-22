const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { workspacePage, readerPage } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-x-article-url-"));
  const bootstrap = path.join(profile, "bootstrap.cjs");
  fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "en" }));
  fs.writeFileSync(path.join(profile, "x-article-sync.json"), JSON.stringify({ enabled: false, browser: "chrome", profile: "Profile 4" }));
  fs.writeFileSync(bootstrap, `
    const load = require("node:module").createRequire(${JSON.stringify(path.join(root, "src/main.cjs"))});
    const x = load("./x-bookmarks.cjs"), Original = x.XBookmarksClient;
    globalThis.articleLogins = [];
    x.XBookmarksClient = class extends Original {
      constructor(fetch) { super(fetch, async selection => {
        globalThis.articleLogins.push(selection);
        if (globalThis.articleAuthError) throw Object.assign(new Error("X_AUTH_REQUIRED"), { code: "X_AUTH_REQUIRED" });
        return { cookieHeader: "ct0=fixture; auth_token=fixture", csrfToken: "fixture" };
      }); }
    };
    load("./x-request.cjs").fetch = async (_net, input, options) => {
      const url = new URL(input);
      if (url.origin !== "https://x.com" || !url.pathname.endsWith("/TweetResultByRestId")) throw new Error("Unexpected authenticated URL");
      if (options.headers.cookie !== "ct0=fixture; auth_token=fixture") throw new Error("Missing fixture login");
      const tweetId = JSON.parse(url.searchParams.get("variables")).tweetId;
      const article = { __typename: "ArticleEntity", rest_id: "300", title: "Full Article", content_state: { blocks: [
        { type: "header-two", text: "A heading" },
        { type: "unstyled", text: "Complete article body. ".repeat(50), inline_style_ranges: [{ offset: 0, length: 8, style: "BOLD" }] },
        { type: "unstyled", text: "The final paragraph is preserved." }
      ], entity_map: [] } };
      if (tweetId === "201") delete article.content_state;
      return Response.json({ data: { tweetResult: { result: { __typename: "Tweet", rest_id: tweetId, legacy: { full_text: "Short preview" },
        core: { user_results: { result: { core: { name: "Writer", screen_name: "writer" } } } },
        ...(tweetId === "202" ? {} : { article: { article_results: { result: article } } })
      } } } });
    };
    require(${JSON.stringify(path.join(root, "src/main.cjs"))});
  `);
  let app;
  const launch = () => electron.launch({ args: [bootstrap, `--user-data-dir=${profile}`], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
  try {
    app = await launch();
    await app.evaluate(({ net, session }) => {
      const fetch = net.fetch.bind(net);
      net.fetch = async (input, options) => {
        const url = new URL(input);
        if (url.hostname === "translate.googleapis.com") return Response.json({ src: "en", sentences: [{ trans: url.searchParams.get("q") }] });
        return fetch(input, options);
      };
      session.fromPartition("clip-article-import").fetch = async (input, options) => {
        const assertNoCredentials = options.credentials === "omit" && !options.headers.cookie && !options.headers.authorization;
        const url = new URL(input);
        if (!assertNoCredentials || url.hostname !== "cdn.syndication.twimg.com" || url.searchParams.get("id") !== "202") throw new Error("Article shares must not fall back to a public preview");
        return Response.json({ text: "Ordinary X video", user: { name: "Writer" }, mediaDetails: [{ type: "video", video_info: { variants: [{ content_type: "video/mp4", url: "https://video.twimg.com/ext_tw_video/fixture/video.mp4" }] } }] });
      };
    });
    let shell = await workspacePage(app);
    const add = url => shell.evaluate(url => window.clipHost.library.add(url), url);
    const result = await add("https://x.com/writer/article/200");
    assert.equal(result.error, undefined, JSON.stringify(result));
    const entry = result.value.entry;
    const document = JSON.parse(fs.readFileSync(path.join(profile, "articles", entry.id, "article.clip")));
    assert.equal(document.title, "Full Article");
    assert.equal(document.author, "Writer");
    assert.equal(document.url, "https://x.com/writer/status/200");
    assert.equal(document.xArticleId, "300");
    assert.ok(document.text.length > 1000);
    assert.match(document.text, /The final paragraph is preserved\.$/);
    assert.doesNotMatch(document.text, /Short preview/);
    assert.equal((await add("https://x.com/writer/status/200")).value.duplicate, true);
    assert.equal((await add("https://x.com/writer/article/200")).value.entry.id, entry.id);
    assert.equal((await add("https://x.com/writer/article/201")).code, "X_ARTICLE_UNAVAILABLE");
    assert.equal((await add("https://x.com/writer/article/202")).code, "X_ARTICLE_UNAVAILABLE");
    const video = await add("https://x.com/writer/status/202");
    assert.equal(video.error, undefined, JSON.stringify(video));
    assert.equal(JSON.parse(fs.readFileSync(path.join(profile, "articles", video.value.entry.id, "article.clip"))).blocks[0].type, "video");
    await app.evaluate(() => { globalThis.articleAuthError = true; });
    await shell.locator("#new").click();
    await shell.locator("#article-url").fill("https://x.com/writer/article/203");
    await shell.locator("#article-url").press("Enter");
    await shell.waitForFunction(() => document.getElementById("status").textContent.includes("Reconnect your signed-in X account"));
    await shell.locator("#article-url").press("Escape");
    await shell.evaluate(id => window.clipHost.library.open(id), entry.id);
    const reader = await readerPage(app);
    await reader.waitForFunction(() => document.querySelector(".rich")?.textContent.includes("The final paragraph is preserved."));
    assert.equal(await reader.locator(".rich strong").textContent(), "Complete");
    assert.equal(await reader.locator(".rich h2").textContent(), "A heading");
    const selections = await app.evaluate(() => globalThis.articleLogins);
    assert.ok(selections.length >= 4);
    assert.ok(selections.every(selection => selection.browser === "chrome" && selection.profile === "Profile 4"));
    assert.equal(JSON.parse(fs.readFileSync(path.join(profile, "x-article-sync.json"))).enabled, false);
    assert.equal(fs.readdirSync(path.join(profile, "articles")).filter(name => /^[a-f\d-]{36}$/.test(name)).length, 2);
    await app.close(); app = await launch(); shell = await workspacePage(app);
    const saved = await shell.evaluate(async () => (await window.clipHost.library.list()).value);
    assert.equal(saved.length, 2); assert.equal(saved.find(item => item.id === entry.id).title, "Full Article");
    console.log("X Article share and status URLs save the full rich body, deduplicate, use the selected login, reject previews, show auth errors and survive restart without enabling bookmark sync.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
