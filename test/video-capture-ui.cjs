const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { workspacePage, readerPage, captureWorkspace } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-video-import-ui-"));
  const bootstrap = path.join(profile, "bootstrap.clip"); fs.writeFileSync(bootstrap, JSON.stringify({ title: "Bootstrap", text: "Local bootstrap." }));
  fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "en" }));
  let app;
  try {
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, bootstrap], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ session, net }) => {
      const isolated = session.fromPartition("clip-article-import");
      globalThis.videoRequests = [];
      isolated.fetch = async input => {
        const url = new URL(input); globalThis.videoRequests.push(url.href);
        const html = (body, status = 200) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });
        if (url.hostname === "www.youtube.com" && url.pathname === "/watch") {
          if (url.searchParams.get("v") === "M7lc1UVf-VE") return html("Unavailable watch HTML", 403);
          return html(`<script>window.captureCodeRan = true;var ytInitialPlayerResponse=${JSON.stringify({ videoDetails: { videoId: "VZLZCx-bZBo", title: "YouTube fixture", author: "Creator", shortDescription: "A short video description." }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: "en", baseUrl: "https://www.youtube.com/api/timedtext?v=VZLZCx-bZBo" }] } } })};</script>`);
        }
        if (url.hostname === "www.youtube.com" && url.pathname === "/api/timedtext") return url.searchParams.get("fmt") === "json3" ? Response.json({ events: [{ segs: [{ utf8: "First caption." }] }, { segs: [{ utf8: "First caption." }] }, { segs: [{ utf8: "Second caption." }] }] }) : html("<html>No caption data</html>");
        if (url.hostname === "www.youtube.com" && url.pathname === "/oembed") return Response.json({ title: "Metadata-only video", author_name: "Creator", thumbnail_url: "https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg" });
        if (url.hostname === "cdn.syndication.twimg.com") {
          if (url.searchParams.get("id") === "2134160684900602063") return new Response("Forbidden", { status: 403 });
          return Response.json({ text: "A short X video.", user: { name: "Video author" }, mediaDetails: [{ type: "video", video_info: { variants: [{ content_type: "video/mp4", bitrate: 100, url: "https://video.twimg.com/ext_tw_video/test/low.mp4" }, { content_type: "video/mp4", bitrate: 900, url: "https://video.twimg.com/ext_tw_video/test/high.mp4" }] } }] });
        }
        if (url.hostname === "x.com") return html('<script>var sharedLabel="twitterArticleRichTextView";</script><main>Login shell</main>');
        if (url.hostname === "publish.twitter.com") return Response.json({ author_name: "Andrew", html: '<blockquote><p>Public X video.<br>Full description.</p></blockquote><script>window.captureCodeRan=true</script>' });
        throw new Error("Unexpected importer URL: " + url.href);
      };
      const fetch = net.fetch.bind(net);
      net.fetch = (input, options) => new URL(input).hostname === "translate.googleapis.com" ? Promise.resolve(Response.json({ src: "en", sentences: [{ trans: new URL(input).searchParams.get("q") }] })) : fetch(input, options);
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://*/*"] }, (_, callback) => callback({ cancel: true }));
    });
    const shell = await workspacePage(app);
    const add = async url => { const result = await shell.evaluate(url => window.clipHost.library.add(url), url); assert.equal(result.error, undefined, JSON.stringify(result)); return result.value.entry; };
    const document = entry => JSON.parse(fs.readFileSync(path.join(profile, "articles", entry.id, "article.clip"), "utf8"));
    const yt = await add("https://www.youtube.com/watch?v=VZLZCx-bZBo&pp=tracking");
    assert.equal(document(yt).source, "youtube"); assert.match(document(yt).text, /First caption\.\nSecond caption\./); assert.equal(document(yt).blocks[0].provider, "youtube");
    const duplicate = await shell.evaluate(() => window.clipHost.library.add("https://youtu.be/VZLZCx-bZBo?si=shared")); assert.equal(duplicate.value.duplicate, true); assert.equal(duplicate.value.entry.id, yt.id);
    const metadataOnly = await add("https://youtu.be/M7lc1UVf-VE"); assert.equal(document(metadataOnly).text, "Metadata-only video");
    await shell.evaluate(id => window.clipHost.library.open(id), yt.id);
    const reader = await readerPage(app); await reader.locator(".youtube-frame").waitFor();
    const embed = new URL(await reader.locator(".youtube-frame").getAttribute("src"));
    assert.equal(embed.hostname, "www.youtube.com"); assert.equal(embed.pathname, "/embed/VZLZCx-bZBo");
    assert.equal(await reader.locator(".youtube-frame").getAttribute("loading"), "eager");
    assert.equal(await reader.locator(".youtube-frame").getAttribute("referrerpolicy"), "strict-origin-when-cross-origin");
    const native = await add("https://x.com/writer/status/123456"); assert.equal(document(native).source, "x"); assert.match(document(native).blocks[0].url, /high\.mp4$/);
    await shell.evaluate(id => window.clipHost.library.open(id), native.id); await reader.locator("video.video").waitFor();
    assert.match(await reader.locator("video.video").getAttribute("src"), /high\.mp4$/);
    const fallback = await add("https://x.com/bndrw88/status/2134160684900602063"); assert.equal(document(fallback).blocks[0].type, "quote"); assert.match(document(fallback).text, /Full description\./);
    await shell.evaluate(id => window.clipHost.library.open(id), fallback.id); await reader.locator("iframe.quote-frame").waitFor();
    assert.match(new URL(await reader.locator("iframe.quote-frame").getAttribute("src")).searchParams.get("target"), /platform\.twitter\.com\/embed\/Tweet\.html/);
    assert.equal(await reader.evaluate(() => window.captureCodeRan), undefined);
    await captureWorkspace(app, shell, path.join(root, "test-results/video-import.png"));
    console.log("YouTube URL normalization, metadata-only videos, captions, deduplication, saved provider, direct official iframe, eager loading, X MP4 selection and official embed fallback pass.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
