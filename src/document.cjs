const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;
const MEDIA_EXTENSIONS = new Set(".png .jpg .jpeg .gif .webp .avif .svg .bmp .ico .mp4 .m4v .mov .webm .m3u8 .ts .m4s .key .mp3 .m4a .m4b .aac .ogg .oga .wav .flac .opus".split(" "));

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function openDocument(input) {
  let filename = fs.realpathSync(input);
  if (fs.statSync(filename).isDirectory()) filename = fs.realpathSync(path.join(filename, "post.json"));
  if (!/\.(clip|json)$/i.test(filename)) throw new Error("Please open a .clip file or a folder containing post.json.");
  if (fs.statSync(filename).size > MAX_DOCUMENT_BYTES) throw new Error("This Clip file exceeds the 32 MB limit.");
  const raw = fs.readFileSync(filename, "utf8");
  const data = JSON.parse(raw);
  if (!data || typeof data !== "object" || Array.isArray(data) || !["title", "text", "blocks", "media"].some((key) => key in data)) {
    throw new Error("This file does not contain a Clip document.");
  }
  const directory = path.dirname(filename);
  const imagesDirectory = path.basename(directory).endsWith(".info") && path.basename(path.dirname(directory)) === "images" ? path.dirname(directory) : null;
  const roots = [directory, imagesDirectory].filter(Boolean);
  const itemCache = new Map();

  function allowedMedia(candidate) {
    try {
      const real = fs.realpathSync(candidate);
      return roots.some((root) => inside(root, real)) && MEDIA_EXTENSIONS.has(path.extname(real).toLowerCase()) && fs.statSync(real).isFile() ? real : null;
    } catch {
      return null;
    }
  }

  function getItem(id) {
    if (itemCache.has(id)) return itemCache.get(id);
    if (!imagesDirectory || !/^[\w-]+$/.test(id)) return null;
    try {
      const itemDirectory = fs.realpathSync(path.join(imagesDirectory, `${id}.info`));
      if (!inside(imagesDirectory, itemDirectory)) return null;
      const metadata = JSON.parse(fs.readFileSync(path.join(itemDirectory, "metadata.json"), "utf8"));
      const candidate = path.join(itemDirectory, `${metadata.name}.${metadata.ext}`);
      const filePath = allowedMedia(candidate);
      const item = filePath ? { filePath, fileURL: pathToFileURL(filePath).href } : null;
      itemCache.set(id, item);
      return item;
    } catch {
      return null;
    }
  }

  return {
    filename, directory, roots, data, raw, allowedMedia, getItem,
    highlightPath: path.join(directory, "highlights.json"),
    writeHighlights(target, content) {
      if (target !== this.highlightPath) throw new Error("Only this document's highlights may be written.");
      const payload = JSON.parse(content);
      if (payload.version !== 1 || !Array.isArray(payload.texts) || payload.texts.some((text) => typeof text !== "string") || content.length > MAX_DOCUMENT_BYTES) throw new Error("Invalid highlights data.");
      try {
        if (fs.lstatSync(target).isSymbolicLink()) throw new Error("The highlights file must not be a symbolic link.");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      // O_NOFOLLOW also protects against a symlink appearing after the check.
      const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW, 0o600);
      try { fs.writeFileSync(fd, content, "utf8"); } finally { fs.closeSync(fd); }
    },
  };
}

module.exports = { openDocument, inside };
