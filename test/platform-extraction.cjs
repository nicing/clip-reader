const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { workspacePage, readerPage } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-platform-extraction-"));
  const filename = path.join(profile, "same-path.clip");
  fs.writeFileSync(filename, JSON.stringify({ title: "Launch fixture", text: "A local launch fixture." }));
  let application;
  try {
    application = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [filename] : [root]), `--user-data-dir=${profile}`], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await application.evaluate(({ dialog }) => {
      globalThis.platformDialogs = [];
      dialog.showMessageBox = async (options) => { globalThis.platformDialogs.push(options); return { response: 0 }; };
    });
    const shell = await workspacePage(application);
    const appRoot = await application.evaluate(({ app }) => app.getAppPath());
    const source = ["generated/Readability.js", "generated/platform-capture.cjs", "src/extract-article.js"].map(filename => fs.readFileSync(path.join(appRoot, filename), "utf8")).join("\n");
    const extract = (html, url) => shell.evaluate(({ source, html, url }) => new Function(`${source};return extractArticle(arguments[0], arguments[1]);`)(html, url), { source, html, url });
    const paragraphs = Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 段，正文必须完整保留。${"这是文章内容，不能被页面的隐藏样式或通用正文评分丢弃。".repeat(4)}`);
    const wechat = `<title>Full WeChat article</title><meta name="author" content="Writer"><h1 id="activity-name">Full WeChat article</h1><span id="js_name">公众号作者</span><div id="js_content" style="visibility:hidden;opacity:0">${paragraphs.map((p, i) => `<section><p>${p}</p>${i === 2 ? '<img data-src="https://example.com/full-image.jpg"><script>window.articleCodeRan=true</script>' : ""}</section>`).join("")}</div><footer>${"投诉 分享 微信扫一扫。".repeat(50)}</footer>`;
    const wx = await extract(wechat, "https://mp.weixin.qq.com/s/test");
    assert.ok(wx, "hidden WeChat content must remain readable");
    for (const paragraph of paragraphs) assert.ok(wx.text.includes(paragraph), "every WeChat paragraph must be preserved");
    assert.doesNotMatch(wx.text, /微信扫一扫/);
    assert.match(wx.blocks[0].html, /https:\/\/example.com\/full-image.jpg/);
    assert.doesNotMatch(wx.blocks[0].html, /<script|visibility|opacity/);

    const tweet = { __typename: "Tweet", rest_id: "123456", core: { user_results: { result: { core: { name: "Article author" } } } }, article: { article_results: { result: { __typename: "ArticleEntity", id: "matching-article", title: "A full X article", preview_text: paragraphs[0] } } } };
    const full = { __typename: "ArticleEntity", id: "matching-article", title: "A full X article", content_state: {
      blocks: [{ type: "header-two", text: "Chapter one" }, ...paragraphs.map((text) => ({ type: "unstyled", text })),
        { type: "unstyled", text: "safe link", entity_ranges: [{ key: 0, offset: 0, length: 9 }], inline_style_ranges: [{ style: "Bold", offset: 0, length: 4 }] },
        { type: "atomic", text: " ", entity_ranges: [{ key: 1, offset: 0, length: 1 }] }, { type: "unstyled", text: "Last paragraph: <script>bad()</script>" }],
      entity_map: [{ key: "0", value: { type: "LINK", data: { url: "https://example.com/source" } } }, { key: "1", value: { type: "MEDIA", data: { caption: "Inline image caption", media_items: [{ media_id: "image-1" }] } } }],
    }, media_entities: [{ media_id: "image-1", media_info: { original_img_url: "https://example.com/inline.jpg" } }] };
    const unrelated = { ...full, id: "unrelated-article", title: "Wrong article", content_state: { blocks: [{ type: "unstyled", text: "Unrelated recommendation. ".repeat(300) }] } };
    const hydration = (data) => `<script>window.articleCodeRan=true;router={value:${JSON.stringify(JSON.stringify({ data })).replace(/</g, "\\u003c")}};</script>`;
    const xHTML = `<title>X navigation</title><main>${"Sign in. Related users. ".repeat(20)}</main>${hydration({ tweet, article: full, unrelated })}`;
    const x = await extract(xHTML, "https://x.com/writer/status/123456");
    assert.equal(x?.title, full.title);
    assert.equal(x.author, "Article author");
    for (const paragraph of paragraphs) assert.ok(x.text.includes(paragraph), "every X article paragraph must be preserved");
    assert.match(x.text, /Last paragraph:/);
    assert.match(x.text, /Inline image caption/);
    assert.doesNotMatch(x.text, /Sign in|Unrelated recommendation/);
    assert.match(x.blocks[0].html, /<h2>Chapter one<\/h2>/);
    assert.match(x.blocks[0].html, /<strong>safe<\/strong>/);
    assert.match(x.blocks[0].html, /href="https:\/\/example.com\/source"/);
    assert.match(x.blocks[0].html, /src="https:\/\/example.com\/inline.jpg"/);
    assert.doesNotMatch(x.blocks[0].html, /<script/);
    assert.equal(await shell.evaluate(() => window.articleCodeRan), undefined);
    assert.equal(await extract(`<title>Preview</title><main>${paragraphs[0]}</main>${hydration({ tweet })}`, "https://x.com/writer/status/123456"), null, "an article preview must not be saved as the complete article");
    const videoArticle = { ...full, content_state: {
      blocks: [{ type: "atomic", text: " ", entity_ranges: [{ key: 1, offset: 0, length: 1 }] }],
      entity_map: [{ key: "1", value: { type: "MEDIA", data: { media_items: [{ media_id: "video-1" }] } } }],
    }, media_entities: [{ media_id: "video-1", media_info: { variants: [
      { content_type: "video/mp4", bitrate: 100, url: "https://video.twimg.com/video/low.mp4" },
      { content_type: "video/mp4", bitrate: 900, url: "https://video.twimg.com/video/high.mp4" },
    ] } }] };
    const withVideo = await extract(hydration({ tweet, article: videoArticle }), "https://x.com/writer/status/123456");
    assert.equal(withVideo?.text, full.title, "a video-only article must retain a searchable title");
    assert.deepEqual(withVideo.blocks[0], { type: "video", url: "https://video.twimg.com/video/high.mp4" });
    console.log("WeChat hidden paragraphs and X structured articles preserve all text, headings, links and images without executing page scripts.");

    await application.evaluate(({ session, BrowserWindow }) => {
      globalThis.platformPendingResources = [];
      globalThis.platformLoadErrors = [];
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*", "https://example.com/*"] }, (details, callback) => {
        if (details.url.startsWith("https://fonts.googleapis.com/")) callback({ cancel: true });
        else globalThis.platformPendingResources.push(callback);
      });
      const contents = BrowserWindow.getAllWindows()[0].contentView.children.find((view) => view.webContents).webContents;
      const load = contents.loadURL;
      contents.loadURL = async function (...args) {
        try { return await load.apply(this, args); }
        catch (error) { globalThis.platformLoadErrors.push({ code: error.code, errno: error.errno }); throw error; }
      };
    });
    try {
      for (const article of [wx, x]) {
        fs.writeFileSync(filename, JSON.stringify(article));
        await application.evaluate(({ app }, filename) => app.emit("open-file", { preventDefault() {} }, filename), filename);
        const reader = await readerPage(application);
        await reader.waitForFunction((title) => document.querySelector(".title")?.textContent === title, article.title);
      }
    } finally {
      await application.evaluate(({ session }) => {
        session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_details, callback) => callback({ cancel: true }));
        for (const callback of globalThis.platformPendingResources) callback({ cancel: true });
      });
    }
    const navigation = await application.evaluate(() => ({ dialogs: globalThis.platformDialogs, errors: globalThis.platformLoadErrors }));
    console.log("Repeated Reader navigation:", JSON.stringify(navigation));
    assert.deepEqual(navigation.dialogs, [], "replacing a loading article at the same URL must not show an error dialog");
    console.log("Replacing a document at the same path refreshes the currently displayed Reader.");

    if (process.env.CLIP_PLATFORM_LIVE) {
      const report = [];
      for (const [name, url] of [["wechat", "https://mp.weixin.qq.com/s/Cx4glqRTxpIbUv6MiAA-9w"], ["x", "https://x.com/yanhua1010/status/2126477345058107606"]]) {
        const saved = await shell.evaluate(async (url) => window.clipHost.library.add(url), url);
        assert.ok(!saved.error, `${name}: ${saved.error}`);
        const entry = saved.value.entry;
        const data = JSON.parse(fs.readFileSync(path.join(profile, "articles", entry.id, "article.clip"), "utf8"));
        assert.ok(data.text.length > 8500, `${name} must preserve the full article`);
        assert.match(data.text, /每个人自由发展的时代，必将到来/);
        assert.match(data.text, /歌曲创意来自公众号/);
        assert.equal((data.blocks[0].html.match(/<img\b/g) || []).length, 9);
        const opened = await shell.evaluate((id) => window.clipHost.library.open(id), entry.id);
        assert.ok(!opened.error);
        const reader = await readerPage(application);
        await reader.locator(".rich").first().waitFor();
        await reader.waitForFunction(() => document.querySelector(".rich")?.textContent.includes("歌曲创意来自公众号"));
        report.push({ name, title: entry.title, characters: data.text.length, images: 9 });
        fs.writeFileSync(path.join(root, `test-results/${name}-after.json`), JSON.stringify(data, null, 2));
      }
      console.log(JSON.stringify(report, null, 2));
    }
  } finally {
    await application?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
