const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function createFixtures(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const paragraph = "Reader keeps the page whole. Save an idea, return to it slowly, and keep the parts that matter. 阅读的节奏由你决定，文字、图片和笔记都留在原来的位置。";
  const article = path.join(directory, "article.clip");
  fs.writeFileSync(article, JSON.stringify({
    title: "A quieter place to read", author: "Clip Reader", source: "web", url: "https://example.com/reader",
    text: Array(18).fill(paragraph).join("\n\n"),
    blocks: [
      { type: "html", html: `<h2>Make room for the page</h2><p>${paragraph}</p><blockquote>Read at your own pace.</blockquote><p>${paragraph}</p><pre><code>const reader = "Clip";</code></pre><table><thead><tr><th>Feature</th><th>Experience</th></tr></thead><tbody><tr><td>Highlight</td><td>Keep a thought</td></tr><tr><td>Translate</td><td>Read in two languages</td></tr></tbody></table>` },
      ...Array.from({ length: 8 }, (_, index) => ({ type: "html", html: `<h3>Chapter ${index + 1}</h3><p>${paragraph}</p><p>${paragraph}</p>` })),
    ],
  }, null, 2));
  const mediaDirectory = path.join(directory, "media");
  fs.mkdirSync(mediaDirectory, { recursive: true });
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x243b32:s=640x360:r=24", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=44100", "-t", "8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", path.join(mediaDirectory, "video.mp4")]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(mediaDirectory, "video.mp4"), "-vn", path.join(mediaDirectory, "audio.mp3")]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(mediaDirectory, "video.mp4"), "-vn", "-c:a", "aac", path.join(mediaDirectory, "audio.m4b")]);
  const hlsDirectory = path.join(mediaDirectory, "hls");
  fs.mkdirSync(hlsDirectory, { recursive: true });
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(mediaDirectory, "video.mp4"), "-c", "copy", "-hls_time", "2", "-hls_list_size", "0", path.join(hlsDirectory, "index.m3u8")]);
  const mediaClip = path.join(directory, "media.clip");
  fs.writeFileSync(mediaClip, JSON.stringify({ title: "Media playback", source: "web", url: "https://example.com/media", blocks: [
    { type: "video", localPath: "media/video.mp4" },
    { type: "audio", localPath: "media/audio.mp3" },
    ...Array.from({ length: 15 }, () => ({ type: "text", text: paragraph })),
  ] }));
  const speechClip = path.join(directory, "speech.clip");
  fs.writeFileSync(speechClip, JSON.stringify({ title: "Listen and read", text: "A quieter place to read. Keep the parts that matter, and return to your ideas at your own pace." }));
  const hlsClip = path.join(directory, "hls.clip");
  fs.writeFileSync(hlsClip, JSON.stringify({ title: "HLS playback", blocks: [{ type: "hls", localPath: "media/hls/index.m3u8" }] }));
  const audiobookClip = path.join(directory, "audiobook.clip");
  fs.writeFileSync(audiobookClip, JSON.stringify({ title: "Audiobook playback", blocks: [{ type: "audio", localPath: "media/audio.m4b" }] }));
  return { article, mediaClip, speechClip, hlsClip, audiobookClip };
}

module.exports = { createFixtures };
