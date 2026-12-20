// Uses the Clip extension's parsers on an inert document, without page scripts.
function extractYouTubeVideo(html, videoId) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const helpers = clipPlatformCapture(doc);
  const player = helpers.player(videoId), details = player?.videoDetails;
  const meta = name => doc.querySelector(`meta[property="${name}"],meta[name="${name}"]`)?.content || "";
  return {
    title: details?.title || meta("og:title"), author: details?.author || meta("author"),
    description: details?.shortDescription || meta("og:description"),
    thumbnailUrl: details?.thumbnail?.thumbnails?.at(-1)?.url || meta("og:image"),
    captionURLs: helpers.captionURLs(helpers.track(videoId)),
  };
}
function extractVideoTranscript(raw) {
  return clipPlatformCapture(document).transcript(raw);
}
function extractXEmbedText(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const paragraph = doc.querySelector("blockquote p");
  if (!paragraph) return "";
  paragraph.querySelectorAll("br").forEach(node => node.replaceWith("\n"));
  return paragraph.textContent.trim();
}
function isXArticlePreview(html, url) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return readXEmbeddedData(doc, url).tweets.some(tweet => Boolean(tweet.article?.article_results?.result));
}
