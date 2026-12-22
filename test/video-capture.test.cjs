const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const acorn = require("acorn");
const { youtubeVideoId, xPostId, xVideoArticle, captureYouTube } = require("../src/video-capture.cjs");
const { ArticleLibrary } = require("../src/library.cjs");

test("video import reuses Clip helpers and recognizes YouTube URL forms without accepting lookalike hosts", () => {
  const id = "VZLZCx-bZBo";
  for (const url of [`https://youtu.be/${id}?si=shared`, `https://www.youtube.com/watch?v=${id}&pp=tracking`, `https://m.youtube.com/shorts/${id}`, `https://www.youtube.com/live/${id}`, `https://www.youtube-nocookie.com/embed/${id}`]) assert.equal(youtubeVideoId(url), id);
  assert.equal(youtubeVideoId(`https://youtube.com.evil.example/watch?v=${id}`), "");
  assert.equal(youtubeVideoId("https://www.youtube.com/watch?v=invalid"), "");
  const generated = fs.readFileSync(path.resolve(__dirname, "../generated/platform-capture.cjs"), "utf8");
  const extension = fs.readFileSync(path.resolve(__dirname, "../vendor/clip/browser-extension/content.js"), "utf8");
  const ast = acorn.parse(extension, { ecmaVersion: "latest" });
  for (const name of ["getBestVideoUrlsFromVariants", "parseYouTubeCaptionFromJson3", "findYouTubeInitialPlayerResponseInScripts"]) {
    const node = ast.body.find(node => node.type === "FunctionDeclaration" && node.id.name === name);
    assert.ok(generated.includes(extension.slice(node.start, node.end)), name);
  }
});
test("X video variants select MP4 first, fall back to HLS and reject unsafe media URLs", () => {
  const payload = { text: "A short video", user: { name: "Writer" }, mediaDetails: [{ type: "video", video_info: { variants: [{ content_type: "video/mp4", bitrate: 200, url: "https://video.twimg.com/ext_tw_video/test/low.mp4" }, { content_type: "video/mp4", bitrate: 900, url: "https://video.twimg.com/ext_tw_video/test/high.mp4" }, { content_type: "application/x-mpegURL", url: "https://video.twimg.com/ext_tw_video/test/playlist.m3u8" }] } }] };
  assert.equal(xVideoArticle(payload, "https://x.com/writer/status/123").blocks[0].url, "https://video.twimg.com/ext_tw_video/test/high.mp4");
  payload.mediaDetails[0].video_info.variants = payload.mediaDetails[0].video_info.variants.slice(2);
  assert.equal(xVideoArticle(payload, "https://x.com/writer/status/123").blocks[0].type, "hls");
  payload.mediaDetails[0].video_info.variants[0].url = "https://evil.example/movie.m3u8";
  assert.equal(xVideoArticle(payload, "https://x.com/writer/status/123"), null);
});
test("X Article share URLs contain a tweet ID, while direct /i/article URLs contain an Article ID", () => {
  for (const host of ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"]) {
    assert.equal(xPostId(`https://${host}/jeiting/article/2135076783011815555?share=1`), "2135076783011815555");
    assert.equal(xPostId(`https://${host}/jeiting/status/2135076783011815555`), "2135076783011815555");
  }
  assert.equal(xPostId("https://x.com/i/article/2135022690750623744"), "");
  assert.equal(xPostId("https://x.com.evil.example/jeiting/article/2135076783011815555"), "");
});
test("YouTube metadata-only videos save and optional caption URLs stay on the expected endpoint", async t => {
  const requests = [];
  const article = await captureYouTube("https://youtu.be/VZLZCx-bZBo", async url => { requests.push(url); return { body: "fixture" }; }, async () => ({ title: "Short video", author: "Writer", description: "", captionURLs: ["http://127.0.0.1/private", "https://evil.example/api/timedtext"] }));
  assert.equal(requests.length, 1); assert.equal(article.text, "Short video"); assert.equal(article.blocks[0].provider, "youtube");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-video-save-")); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const library = new ArticleLibrary(directory, async () => article);
  const { entry } = await library.add("https://youtu.be/VZLZCx-bZBo");
  assert.equal(JSON.parse(fs.readFileSync(library.filename(entry.id))).source, "youtube");
});
