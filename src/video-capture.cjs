const { extractYouTubeVideoId, extractVideoUrlsFromSyndication } = require("../generated/platform-capture.cjs");

function youtubeVideoId(input) {
  const url = new URL(input);
  if (["youtube-nocookie.com", "www.youtube-nocookie.com"].includes(url.hostname)) url.hostname = "www.youtube.com";
  const id = extractYouTubeVideoId(url.href);
  return /^[\w-]{11}$/.test(id) ? id : "";
}
function xPostId(input) {
  const url = new URL(input);
  if (!["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"].includes(url.hostname)) return "";
  return url.pathname.match(/\/status\/(\d+)/)?.[1] || url.pathname.match(/^\/(?!i\/)[A-Za-z0-9_]{1,15}\/article\/(\d+)\/?$/)?.[1] || "";
}
function safeVideoURL(value) {
  try { const url = new URL(value); return url.protocol === "https:" && url.hostname === "video.twimg.com" && !url.username && !url.password && /\.(mp4|m3u8)$/i.test(url.pathname) ? url.href : ""; } catch { return ""; }
}
function xVideoArticle(payload, url) {
  const videos = extractVideoUrlsFromSyndication(payload).map(pair => safeVideoURL(pair.mp4) || safeVideoURL(pair.hls)).filter(Boolean);
  if (!videos.length || payload.article) return null;
  const text = String(payload.text || payload.full_text || "").trim();
  const author = String(payload.user?.name || payload.user?.screen_name || "X");
  const title = text.split("\n")[0].slice(0, 160) || `${author} · X`;
  const thumbnailUrl = payload.mediaDetails?.find(media => media.type === "video" || media.type === "animated_gif")?.media_url_https || "";
  return { title, author, url, sourceSite: "x", siteName: "X", postId: xPostId(url), text: text || title, excerpt: text || title, thumbnailUrl, blocks: [...videos.map(url => ({ type: new URL(url).pathname.endsWith(".m3u8") ? "hls" : "video", url })), ...(text ? [{ type: "text", text }] : [])] };
}
async function captureYouTube(url, request, inspect) {
  const id = youtubeVideoId(url), canonical = `https://www.youtube.com/watch?v=${id}`;
  let details = {}, oembed = {};
  try { const page = await request(canonical, { timeout: 8000 }); details = await inspect("extractYouTubeVideo", page.body, id); } catch {}
  if (!details.title || !details.author) try { oembed = JSON.parse((await request(`https://www.youtube.com/oembed?${new URLSearchParams({ url: canonical, format: "json" })}`, { timeout: 6000, hosts: ["www.youtube.com"], maxBytes: 1024 * 1024 })).body); } catch {}
  const title = details.title || oembed.title;
  if (!title) throw Object.assign(new Error("YouTube video metadata is unavailable."), { code: "NO_ARTICLE" });
  let transcript = "";
  const captionDeadline = AbortSignal.timeout(5000);
  for (const captionURL of details.captionURLs || []) {
    try {
      const target = new URL(captionURL);
      if (target.protocol !== "https:" || !["www.youtube.com", "youtube.com"].includes(target.hostname) || target.pathname !== "/api/timedtext") continue;
      const response = await request(target.href, { signal: captionDeadline, hosts: ["www.youtube.com", "youtube.com"], maxBytes: 2 * 1024 * 1024 });
      transcript = await inspect("extractVideoTranscript", response.body);
      if (transcript) break;
    } catch { if (captionDeadline.aborted) break; }
  }
  const blocks = [{ type: "embed", provider: "youtube", url: `https://www.youtube.com/embed/${id}`, videoUrl: canonical, order: 0 }];
  if (details.description) blocks.push({ type: "text", text: details.description, order: blocks.length });
  if (transcript) blocks.push({ type: "text", text: `【字幕】\n${transcript}`, order: blocks.length });
  const text = [details.description, transcript ? `【字幕】\n${transcript}` : ""].filter(Boolean).join("\n\n");
  return { title, author: details.author || oembed.author_name || "YouTube", url: canonical, sourceSite: "youtube", siteName: "YouTube", postId: id, text: text || title, excerpt: details.description || title, thumbnailUrl: details.thumbnailUrl || oembed.thumbnail_url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, blocks };
}
async function captureXVideo(url, request) {
  const id = xPostId(url);
  for (const lang of ["zh", "en", ""]) {
    try {
      const response = await request(`https://cdn.syndication.twimg.com/tweet-result?${new URLSearchParams({ id, ...(lang ? { lang } : {}) })}`, { timeout: 2500, hosts: ["cdn.syndication.twimg.com"], maxBytes: 2 * 1024 * 1024 });
      const article = xVideoArticle(JSON.parse(response.body), url);
      if (article) return article;
    } catch {}
  }
  return null;
}
async function captureXEmbed(url, request, inspect) {
  try {
    const response = await request(`https://publish.twitter.com/oembed?${new URLSearchParams({ omit_script: "1", dnt: "true", url })}`, { timeout: 6000, hosts: ["publish.twitter.com", "publish.x.com"], maxBytes: 1024 * 1024 });
    const payload = JSON.parse(response.body), text = await inspect("extractXEmbedText", String(payload.html || ""));
    if (!text || !payload.author_name) return null;
    return { title: text.split("\n")[0].slice(0, 160), author: payload.author_name, sourceSite: "x", siteName: "X", postId: xPostId(url), url, text, excerpt: text, blocks: [{ type: "quote", url }, { type: "text", text }] };
  } catch { return null; }
}
module.exports = { youtubeVideoId, xPostId, safeVideoURL, xVideoArticle, captureYouTube, captureXVideo, captureXEmbed };
