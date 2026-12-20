const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const childProcess = require("child_process");
const http = require("http");
const { fileURLToPath } = require("url");

const APP_DATA_DIR = path.join(os.homedir(), ".eagle-clip");
const SYNC_DIR = path.join(APP_DATA_DIR, "sync");
const GENERATED_PACK_ROOT = path.join(APP_DATA_DIR, "generated-packs");
const BRIDGE_TEMP_ROOT = path.join(os.tmpdir(), "eagle-clip-bridge");
const BRIDGE_PORT_START = 41596;
const BRIDGE_PORT_END = 41605;
const EAGLE_SETTINGS_PATH = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  "Eagle",
  "Settings",
);
const SYNDICATION_LANG_FALLBACKS = ["zh", "en", ""];
const SUBSCRIPTIONS_FILE = "subscriptions.json";
const STATE_FILE = "state.json";
const SUBSCRIPTION_TICK_MS = 60 * 1000;
const INITIAL_SYNC_ITEMS_PER_RUN = 5;
const MAX_SYNC_ITEMS_PER_RUN = 12;
const MAX_SEEN_IDS = 300;
const ENABLE_SUBSCRIPTION_CENTER = false;
const X_BOOKMARK_SYNC_STATE_FILE = "x-bookmarks-state.json";
const X_BOOKMARK_SYNC_TICK_MS = 60 * 1000;
const X_BOOKMARK_SYNC_INTERVAL_MINUTES = parseEnvPositiveInt(
  process.env.CLIP_X_SYNC_INTERVAL_MINUTES,
  30,
);
const X_BOOKMARK_SYNC_ENABLED = parseEnvBoolean(
  process.env.CLIP_X_SYNC_ENABLED,
  true,
);
const X_BOOKMARK_SYNC_ENABLE_GAPS = parseEnvBoolean(
  process.env.CLIP_X_SYNC_ENABLE_GAPS,
  true,
);
const X_BOOKMARK_SYNC_MAX_IMPORTED_IDS = 20000;
const X_BOOKMARK_SYNC_MAX_PAGES_INCREMENTAL = 80;
const X_BOOKMARK_SYNC_MAX_PAGES_BOOTSTRAP = 200;
const X_BOOKMARK_SYNC_MAX_PAGES_CONTINUE = 200;
const X_BOOKMARK_SYNC_MAX_MINUTES_INCREMENTAL = 5;
const X_BOOKMARK_SYNC_MAX_MINUTES_BOOTSTRAP = 12;
const X_BOOKMARK_SYNC_MAX_MINUTES_CONTINUE = 12;
const X_BOOKMARK_SYNC_IMPORT_TIMEOUT_MS = 15 * 1000;
const X_BOOKMARK_SYNC_BROWSER = String(process.env.CLIP_X_SYNC_BROWSER || "").trim();
const X_BOOKMARK_SYNC_PROFILE = String(process.env.CLIP_X_SYNC_PROFILE || "").trim();
const X_BOOKMARK_SYNC_USER_DATA_DIR = String(
  process.env.CLIP_X_SYNC_USER_DATA_DIR || "",
).trim();
const X_BOOKMARK_SYNC_FIREFOX_PROFILE_DIR = String(
  process.env.CLIP_X_SYNC_FIREFOX_PROFILE_DIR || "",
).trim();
let subscriptionSchedulerTimer = null;
let xBookmarkSchedulerTimer = null;
let isSyncingSubscriptions = false;
let isSyncingXBookmarks = false;
let currentSubscriptionEditId = "";
let cachedHasYtDlp = null;
let cachedNodeBinary = null;
let bridgeServer = null;
let bridgePort = 0;
let hasBootstrappedMainWindow = false;
let fieldTheoryRuntimePromise = null;
const bridgeSessions = new Map();
const ttsSessions = new Map();
const translationSessions = new Map();
let ui = {};
const windowScriptDir = getWindowScriptDir();

function i18nText(key, options, fallback = "") {
  let localValue = "";
  try {
    localValue = globalThis.__clipI18nText?.(key, options, "") || "";
    if (globalThis.__clipI18nLocale && globalThis.__clipI18nLocale !== "en" && localValue) {
      return localValue;
    }
  } catch {}
  try {
    const value = globalThis.i18next?.t?.(key, options);
    if (value && value !== key) return value;
  } catch {}
  if (localValue) return localValue;
  return fallback || key;
}

function applyMainWindowI18n() {
  try {
    globalThis.__clipSetLocale?.(globalThis.eagle?.app?.locale);
    document.title = i18nText("manifest.app.name", undefined, "Clip");
    const bridgeTitle = document.querySelector("#bridgeTitle");
    const bridgeState = ui.bridgeState || document.querySelector("#bridgeState");
    const bridgeAddress = ui.bridgeAddress || document.querySelector("#bridgeAddress");
    const bridgeDescription = document.querySelector(".bridge-description");
    const status = ui.status || document.querySelector("#status");
    if (bridgeTitle) {
      bridgeTitle.textContent = i18nText(
        "window.bridge.title",
        undefined,
        "Bridge Status",
      );
    }
    if (bridgeDescription) {
      bridgeDescription.textContent = i18nText(
        "window.bridge.description",
        undefined,
        "The browser extension connects directly to the local bridge service. The plugin imports content into Eagle.",
      );
    }
    if (bridgeState) {
      bridgeState.textContent = i18nText(
        "window.bridge.state.checking",
        undefined,
        "Checking",
      );
    }
    if (bridgeAddress) {
      bridgeAddress.textContent = i18nText(
        "window.bridge.address.starting",
        undefined,
        "Listening address: starting...",
      );
    }
    if (ui.btnRefreshBridge) {
      ui.btnRefreshBridge.textContent = i18nText(
        "window.bridge.recheck",
        undefined,
        "Recheck Bridge",
      );
    }
    if (status) {
      status.textContent = i18nText(
        "window.bridge.status.ready",
        undefined,
        "Ready",
      );
    }
  } catch {}
}

function filePathFromUrl(rawUrl) {
  const value = String(rawUrl || "").trim();
  if (!value) return "";
  try {
    return fileURLToPath(value);
  } catch {}
  return "";
}

function getWindowScriptDir() {
  try {
    const currentScriptPath = filePathFromUrl(document.currentScript?.src);
    if (currentScriptPath) return path.dirname(currentScriptPath);
  } catch {}

  try {
    const scripts = Array.from(document.scripts || []);
    for (const script of scripts) {
      const scriptPath = filePathFromUrl(script?.src);
      if (scriptPath && path.basename(scriptPath) === "index.js") {
        return path.dirname(scriptPath);
      }
    }
  } catch {}

  try {
    const htmlPath = filePathFromUrl(window.location?.href);
    if (htmlPath) return path.dirname(htmlPath);
  } catch {}

  return "";
}

function getEdgeTtsBundleCandidates() {
  const candidates = [];
  const add = (candidate) => {
    if (!candidate || candidates.includes(candidate)) return;
    candidates.push(candidate);
  };
  if (windowScriptDir) {
    add(path.resolve(windowScriptDir, "..", "lib", "edge-tts.cjs"));
  }
  if (typeof __dirname === "string" && __dirname) {
    add(path.resolve(__dirname, "..", "lib", "edge-tts.cjs"));
    add(path.resolve(__dirname, "..", "Eagle-extension", "lib", "edge-tts.cjs"));
  }
  try {
    const cwd = process.cwd();
    add(path.resolve(cwd, "lib", "edge-tts.cjs"));
    add(path.resolve(cwd, "Eagle-extension", "lib", "edge-tts.cjs"));
  } catch {}
  return candidates;
}

function getEagleLibraryRootDir() {
  try {
    const raw = fs.readFileSync(EAGLE_SETTINGS_PATH, "utf-8");
    const json = JSON.parse(raw);
    const rootDir = String(json?.rootDir || "").trim();
    return rootDir || "";
  } catch {
    return "";
  }
}

function getEagleItemInfoDir(itemId) {
  const id = String(itemId || "").trim();
  if (!id) return "";
  const rootDir = getEagleLibraryRootDir();
  if (!rootDir) return "";
  return path.join(rootDir, "images", `${id}.info`);
}

async function findImportedClipFilePath(itemId, maxWaitMs = 3000) {
  const infoDir = getEagleItemInfoDir(itemId);
  if (!infoDir) return "";
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    try {
      const entries = await fs.promises.readdir(infoDir);
      const clipName = entries.find((name) => /\.clip$/i.test(String(name)));
      if (clipName) return path.join(infoDir, clipName);
    } catch {}
    await sleep(120);
  }
  return "";
}

async function relocalizeImportedClipMedia(itemId, clipData, assetDir) {
  const infoDir = getEagleItemInfoDir(itemId);
  if (!infoDir) return false;
  const importedClipPath = await findImportedClipFilePath(itemId);
  if (!importedClipPath) return false;

  const stagedFilenameSet = new Set();
  const media = Array.isArray(clipData?.media) ? clipData.media : [];
  const rewrittenMedia = [];

  for (const m of media) {
    const next = { ...m };
    const relFilename = String(m?.filename || "").trim();
    const absPath = String(m?.localPathAbs || "").trim();
    if (
      relFilename &&
      absPath &&
      fs.existsSync(absPath)
    ) {
      const dst = path.join(infoDir, relFilename);
      await moveFileSafe(absPath, dst);
      next.localPath = relFilename;
      delete next.localPathAbs;
      stagedFilenameSet.add(relFilename);
    }
    rewrittenMedia.push(next);
  }

  const blocks = Array.isArray(clipData?.blocks) ? clipData.blocks : [];
  const rewrittenBlocks = blocks.map((b) => {
    if (
      (b?.type === "image" ||
        b?.type === "video" ||
        b?.type === "hls" ||
        b?.type === "audio") &&
      stagedFilenameSet.has(String(b?.filename || "").trim())
    ) {
      const next = { ...b };
      next.localPath = next.filename;
      delete next.localPathAbs;
      return next;
    }
    return b;
  });

  const rewrittenClip = {
    ...clipData,
    media: rewrittenMedia,
    blocks: rewrittenBlocks,
  };
  await fs.promises.writeFile(
    importedClipPath,
    JSON.stringify(rewrittenClip, null, 2),
    "utf-8",
  );

  if (assetDir) {
    try {
      await fs.promises.rm(assetDir, { recursive: true, force: true });
    } catch {}
  }
  return true;
}

async function forceClearItemTagsInMetadata(itemId) {
  const id = String(itemId || "").trim();
  if (!id) return false;
  const infoDir = getEagleItemInfoDir(id);
  if (!infoDir) return false;
  const metadataPath = path.join(infoDir, "metadata.json");
  try {
    const raw = await fs.promises.readFile(metadataPath, "utf-8");
    const metadata = JSON.parse(raw);
    if (Array.isArray(metadata?.tags) && metadata.tags.length === 0)
      return true;
    metadata.tags = [];
    metadata.modificationTime = Date.now();
    await fs.promises.writeFile(
      metadataPath,
      JSON.stringify(metadata),
      "utf-8",
    );
    return true;
  } catch {
    return false;
  }
}

async function clearImportedItemTags(itemId) {
  let tagsCleared = false;
  try {
    if (eagle?.item?.update) {
      await eagle.item.update(itemId, { tags: [] });
    }
    if (eagle?.item?.getById) {
      const item = await eagle.item.getById(itemId);
      if (item) {
        item.tags = [];
        if (typeof item.save === "function") {
          await item.save();
        }
      }
      const verify = await eagle.item.getById(itemId);
      if (Array.isArray(verify?.tags)) {
        tagsCleared = verify.tags.length === 0;
      }
    }
  } catch {}
  if (!tagsCleared) {
    await forceClearItemTagsInMetadata(itemId);
  }
}

function scheduleImportedItemTagCleanup(itemId) {
  void clearImportedItemTags(itemId).catch((error) => {
    logPlugin("warn", error?.stack || error?.message || String(error));
  });
}

function normalizeXUrl(raw) {
  const s = (raw || "").trim();
  if (!s) return "";
  // 允许 twitter.com -> x.com
  try {
    const u = new URL(s);
    if (u.hostname === "twitter.com") u.hostname = "x.com";
    return u.toString();
  } catch {
    return s;
  }
}

function extractMeta(html) {
  // very small & resilient meta parser
  const metas = {};
  const metaTagRe = /<meta\s+[^>]*?>/gi;
  const propRe = /(property|name)\s*=\s*["']([^"']+)["']/i;
  const contentRe = /content\s*=\s*["']([^"']*)["']/i;
  const tags = html.match(metaTagRe) || [];
  for (const tag of tags) {
    const p = tag.match(propRe);
    const c = tag.match(contentRe);
    if (!p || !c) continue;
    const key = p[2].trim();
    const val = c[1].trim();
    if (!key || !val) continue;
    if (!(key in metas)) metas[key] = val;
  }
  return metas;
}

function sha1(s) {
  return crypto.createHash("sha1").update(s).digest("hex");
}

async function fetchText(url) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: {
      // X 有时对无 UA 的请求返回异常内容
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
    },
  });
  if (!res.ok) throw new Error(`Fetch fail: ${res.status} ${res.statusText}`);
  return await res.text();
}

async function fetchJson(url) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: {
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
      accept: "application/json,text/plain,*/*",
    },
  });
  if (!res.ok) throw new Error(`Fetch fail: ${res.status} ${res.statusText}`);
  return await res.json();
}

async function fetchBuffer(url) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: {
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
    },
  });
  if (!res.ok) throw new Error(`Fetch fail: ${res.status} ${res.statusText}`);
  const ab = await res.arrayBuffer();
  return {
    buffer: Buffer.from(ab),
    contentType: res.headers.get("content-type") || "",
  };
}

function guessPostId(xUrl) {
  try {
    const u = new URL(xUrl);
    const m = u.pathname.match(/\/status\/(\d+)/);
    return m?.[1] || "";
  } catch {
    return "";
  }
}

function extractYouTubeVideoId(url) {
  try {
    const u = new URL(url || "");
    const host = (u.hostname || "").toLowerCase();
    const pathname = u.pathname || "";
    if (host === "youtu.be") {
      return pathname.replace(/^\/+/, "").split("/")[0] || "";
    }
    if (
      host === "youtube.com" ||
      host === "www.youtube.com" ||
      host === "m.youtube.com"
    ) {
      if (pathname === "/watch") return u.searchParams.get("v") || "";
      if (pathname.startsWith("/shorts/"))
        return pathname.split("/shorts/")[1]?.split("/")[0] || "";
      if (pathname.startsWith("/live/"))
        return pathname.split("/live/")[1]?.split("/")[0] || "";
      if (pathname.startsWith("/embed/"))
        return pathname.split("/embed/")[1]?.split("/")[0] || "";
    }
  } catch {}
  return "";
}

function buildYouTubeThumbnailCandidates(videoId) {
  const id = String(videoId || "").trim();
  if (!id) return [];
  const encoded = encodeURIComponent(id);
  const out = [];
  const push = (url) => {
    if (!url || out.includes(url)) return;
    out.push(url);
  };

  // YouTube 首选卡片封面（常见为 webp）
  const animatedWebpNames = [
    "maxresdefault_6s.webp",
    "sddefault_6s.webp",
    "hqdefault_6s.webp",
    "mqdefault_6s.webp",
    "default_6s.webp",
  ];
  for (const name of animatedWebpNames) {
    push(`https://i.ytimg.com/an_webp/${encoded}/${name}`);
  }

  // 其次尝试 webp 静态封面
  const webpNames = [
    "maxresdefault.webp",
    "sddefault.webp",
    "hqdefault.webp",
    "mqdefault.webp",
    "default.webp",
  ];
  for (const name of webpNames) {
    push(`https://i.ytimg.com/vi_webp/${encoded}/${name}`);
  }

  // 最后回退 jpg 封面
  const jpgNames = [
    "maxresdefault.jpg",
    "sddefault.jpg",
    "hqdefault.jpg",
    "mqdefault.jpg",
    "default.jpg",
  ];
  for (const name of jpgNames) {
    push(`https://i.ytimg.com/vi/${encoded}/${name}`);
  }

  return out;
}

function isLikelyYouTubeThumbnailUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    const host = (u.hostname || "").toLowerCase();
    const pathname = (u.pathname || "").toLowerCase();
    if (!/(^|\.)ytimg\.com$/.test(host)) return false;
    return /\/(an_webp|vi_webp|vi)\//.test(pathname);
  } catch {
    return false;
  }
}

function detectSourceSite(sourceSite, rawUrl) {
  const site = String(sourceSite || "").toLowerCase();
  if (
    site === "youtube" ||
    site === "medium" ||
    site === "threads" ||
    site === "x" ||
    site === "twitter"
  ) {
    // 若 sourceSite 是 x/twitter 但 URL 明显是 Medium/YouTube，优先按 URL 纠正
    if (site !== "x" && site !== "twitter") return site;
  }
  try {
    const host = (new URL(rawUrl || "").hostname || "").toLowerCase();
    if (/youtube\.com$|youtu\.be$/.test(host)) return "youtube";
    if (host === "medium.com" || host.endsWith(".medium.com")) {
      return "medium";
    }
    if (
      host === "threads.com" ||
      host.endsWith(".threads.com") ||
      host === "threads.net" ||
      host.endsWith(".threads.net")
    ) {
      return "threads";
    }
    if (host === "x.com" || host === "twitter.com" || host.endsWith(".x.com")) {
      return site === "twitter" ? "twitter" : "x";
    }
  } catch {}
  if (site) return site;
  return "x";
}

// 与 twitter-web-exporter 对齐：统一 video_info.variants 结构解析（见 TWITTER_WEB_EXPORTER_REFERENCE.md）

/** 从单个 media 对象中取出 variants 数组，兼容多种字段路径 */
function getVariantsFromMedia(media) {
  if (!media) return [];
  return (
    media.video_info?.variants ||
    media.videoInfo?.variants ||
    media.video?.variants ||
    media.variants ||
    []
  ).filter((v) => v && typeof (v.url || v?.url) === "string");
}

/**
 * 从 variants 中选出最佳 MP4 与 HLS URL（按码率选 MP4，与 twitter-web-exporter getMediaOriginalUrl 一致）
 * @returns {{ mp4: string, hls: string }}
 */
function getBestVideoUrlsFromVariants(variants) {
  const list = Array.isArray(variants) ? variants : [];
  const ct = (v) => (v?.content_type || v?.contentType || "").toLowerCase();
  const bitrate = (v) => v?.bitrate ?? v?.bit_rate ?? 0;

  const mp4s = list
    .filter(
      (v) => v?.url && (ct(v).includes("mp4") || ct(v).includes("video/mp4")),
    )
    .map((v) => ({ url: v.url, bitrate: bitrate(v) }))
    .sort((a, b) => b.bitrate - a.bitrate);

  const hls = list.find(
    (v) =>
      v?.url &&
      (ct(v).includes("mpegurl") ||
        ct(v).includes("application/x-mpegurl") ||
        String(v.url || "")
          .toLowerCase()
          .includes(".m3u8")),
  );

  return {
    mp4: mp4s[0]?.url || "",
    hls: hls?.url || "",
  };
}

function pickBestMp4(variants) {
  const { mp4, hls } = getBestVideoUrlsFromVariants(variants);
  if (mp4) return { url: mp4, contentType: "video/mp4" };
  if (hls) return { url: hls, contentType: "application/x-mpegURL" };
  return null;
}

function asMediaUrl(m) {
  return (
    m?.media_url_https ||
    m?.mediaUrlHttps ||
    m?.media_url ||
    m?.mediaUrl ||
    m?.url ||
    m?.expanded_url ||
    ""
  );
}

function buildClipFromSyndication(url, postId, j) {
  const user = j?.user || j?.author || {};
  const author = user?.screen_name
    ? `@${user.screen_name}`
    : user?.screenName
      ? `@${user.screenName}`
      : user?.name || "";
  const text =
    j?.text || j?.full_text || j?.fullText || j?.conversation?.text || "";
  const title =
    j?.title || (text ? text.slice(0, 80) : postId ? `Clip ${postId}` : "Clip");

  const media = [];

  // 兼容字段：mediaDetails / media_details / media，与 content.js 使用同一套 video_info.variants 解析
  const mediaDetails =
    j?.mediaDetails || j?.media_details || j?.media || j?.entities?.media || [];
  const mdList = Array.isArray(mediaDetails) ? mediaDetails : [];
  for (const m of mdList) {
    const type = (m?.type || m?.media_type || m?.mediaType || "").toLowerCase();
    if (type === "photo" || type === "image") {
      const u = asMediaUrl(m);
      if (u) media.push({ type: "image", url: u });
    } else if (
      type === "video" ||
      type === "animated_gif" ||
      type === "animatedgif"
    ) {
      const variants = getVariantsFromMedia(m);
      const { mp4, hls } = getBestVideoUrlsFromVariants(variants);
      if (mp4) {
        media.push({ type: "video", url: mp4, mime: "video/mp4" });
      } else if (hls) {
        media.push({ type: "hls", url: hls });
      }
    }
  }

  // 兜底：部分响应可能直接给 photos / video
  const photos = Array.isArray(j?.photos) ? j.photos : [];
  for (const p of photos) {
    const u = p?.url || p?.backgroundColor?.url || "";
    if (u) media.push({ type: "image", url: u });
  }

  const thumb = j?.thumbnail || j?.image || j?.poster || "";
  const thumbnail = thumb || media.find((m) => m.type === "image")?.url || "";

  return {
    schema: "clip/v1",
    source: "x",
    url,
    postId,
    title,
    text,
    author,
    thumbnail,
    media: media.slice(0, 25),
    fetchedAt: Date.now(),
    fetchSource: "syndication",
  };
}

async function tryFetchSyndication(url) {
  const postId = guessPostId(url);
  if (!postId) return null;
  const langCandidates = Array.from(
    new Set(
      [
        String(process.env.LANG || "")
          .toLowerCase()
          .split(".")[0]
          .split("_")[0],
        ...SYNDICATION_LANG_FALLBACKS,
      ].filter((lang) => lang === "" || /^[a-z]{2,3}$/.test(lang)),
    ),
  );
  const errors = [];
  for (const lang of langCandidates) {
    try {
      const endpoint =
        `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(postId)}` +
        (lang ? `&lang=${encodeURIComponent(lang)}` : "");
      const j = await fetchJson(endpoint);
      if (!j || (typeof j === "object" && Object.keys(j).length === 0)) {
        const language = lang || "default";
        errors.push(
          i18nText(
            "window.errors.syndicationEmpty",
            { language },
            `${language}: empty payload`,
          ),
        );
        continue;
      }
      const clipData = buildClipFromSyndication(url, postId, j);
      if (!clipData.text && (!clipData.media || clipData.media.length === 0)) {
        const language = lang || "default";
        errors.push(
          i18nText(
            "window.errors.syndicationNoContent",
            { language },
            `${language}: no text or media`,
          ),
        );
        continue;
      }
      clipData.fetchLang = lang || "default";
      return clipData;
    } catch (e) {
      errors.push(`${lang || "default"}: ${e?.message || String(e)}`);
    }
  }
  const joinedErrors = errors.join(" | ");
  throw new Error(
    i18nText(
      "window.errors.syndicationAllFailed",
      { errors: joinedErrors },
      `All Syndication attempts failed: ${joinedErrors}`,
    ),
  );
}

async function tryFetchOEmbed(url) {
  const endpoint = `https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(url)}`;
  const j = await fetchJson(endpoint);
  if (!j || (typeof j === "object" && Object.keys(j).length === 0)) {
    throw new Error(
      i18nText(
        "window.errors.oembedEmpty",
        undefined,
        "oEmbed returned an empty payload",
      ),
    );
  }
  const title = j?.title || j?.author_name || "Clip";
  const text = j?.title || "";
  const author = j?.author_name ? `@${j.author_name}` : "";
  const thumbnail = j?.thumbnail_url || "";
  const media = [];
  if (thumbnail) media.push({ type: "image", url: thumbnail });
  return {
    schema: "clip/v1",
    source: "x",
    url,
    postId: guessPostId(url),
    title,
    text,
    author,
    thumbnail,
    media,
    fetchedAt: Date.now(),
    fetchSource: "oembed",
  };
}

function safeFilename(s) {
  return (s || "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function sanitizeIdPart(raw, fallback = "") {
  const s = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || fallback;
}

function extFromContentType(contentType, fallbackExt) {
  const ct = (contentType || "").toLowerCase();
  if (ct.includes("image/jpeg")) return ".jpg";
  if (ct.includes("image/png")) return ".png";
  if (ct.includes("image/webp")) return ".webp";
  if (ct.includes("image/gif")) return ".gif";
  if (ct.includes("video/mp4")) return ".mp4";
  if (
    ct.includes("application/vnd.apple.mpegurl") ||
    ct.includes("application/x-mpegurl")
  )
    return ".m3u8";
  if (ct.includes("video/mp2t")) return ".ts";
  return fallbackExt || "";
}

function extFromUrl(u) {
  try {
    const p = new URL(u).pathname;
    const ext = path.extname(p);
    if (ext && ext.length <= 6) return ext;
    return "";
  } catch {
    return "";
  }
}

async function downloadToFile(url, destPath) {
  const { buffer } = await fetchBuffer(url);
  await fs.promises.writeFile(destPath, buffer);
}

async function downloadBinary(url, outDir, prefix) {
  const { buffer, contentType } = await fetchBuffer(url);
  const ext = extFromContentType(contentType, extFromUrl(url) || "");
  const base = `${prefix}${ext || ""}`;
  const outPath = path.join(outDir, base);
  await fs.promises.writeFile(outPath, buffer);
  return { outPath, contentType, ext };
}

function setStatus(el, msg, type) {
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("ok", "err");
  if (type) el.classList.add(type);
}

function setBridgeUi({
  connected = false,
  pending = false,
  stateText = "",
  addressText = "",
  detailText = "",
} = {}) {
  const nextState =
    stateText ||
    (pending
      ? i18nText("window.bridge.state.checking", undefined, "Checking")
      : connected
        ? i18nText("window.bridge.state.normal", undefined, "Normal")
        : i18nText("window.bridge.state.error", undefined, "Error"));
  const nextAddress =
    addressText ||
    (pending
      ? i18nText(
          "window.bridge.address.checking",
          undefined,
          "Listening address: checking...",
        )
      : connected && bridgePort
        ? i18nText(
            "window.bridge.address.listening",
            { port: bridgePort },
            `Listening address: 127.0.0.1:${bridgePort}`,
          )
        : i18nText(
            "window.bridge.address.notStarted",
            undefined,
            "Listening address: not started",
          ));

  const bridgeStateEl = ui.bridgeState || document.querySelector("#bridgeState");
  const bridgeAddressEl = ui.bridgeAddress || document.querySelector("#bridgeAddress");
  const bridgeDotEl = ui.bridgeDot || document.querySelector("#bridgeDot");
  const statusEl = ui.status || document.querySelector("#status");

  if (bridgeStateEl) {
    bridgeStateEl.textContent = nextState;
  }
  if (bridgeAddressEl) {
    bridgeAddressEl.textContent = nextAddress;
  }
  if (bridgeDotEl) {
    bridgeDotEl.classList.toggle("ok", !pending && Boolean(connected));
    bridgeDotEl.classList.toggle("err", !pending && !connected);
  }
  if (statusEl) {
    setStatus(
      statusEl,
      detailText || `${nextState}，${nextAddress}`,
      pending ? "" : connected ? "ok" : "err",
    );
  }
}

function logPlugin(level, payload) {
  try {
    const fn = globalThis.eagle?.log?.[level];
    if (typeof fn === "function") {
      fn(payload);
    }
  } catch {}
}

function appendImportDebugLog(line) {
  const message = `${new Date().toISOString()} ${line}\n`;
  const target = path.join(APP_DATA_DIR, "import-debug.log");
  void fs.promises
    .mkdir(APP_DATA_DIR, { recursive: true })
    .then(() => fs.promises.appendFile(target, message, "utf-8"))
    .catch(() => {});
}

function nextFrame() {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

function refreshWindowPaint() {
  try {
    const wrap = document.querySelector(".wrap");
    if (wrap) wrap.scrollTop = 0;
    window.scrollTo(0, 0);
    document.body?.style?.setProperty("transform", "translateZ(0)");
    void document.body?.offsetHeight;
    window.requestAnimationFrame(() => {
      document.body?.style?.removeProperty("transform");
    });
  } catch {}
}

function reportStartupFailure(error) {
  const message = error?.message || String(error);
  const statusEl = ui?.status || document.querySelector("#status");
  if (statusEl) {
    setStatus(
      statusEl,
      i18nText(
        "window.bridge.status.startupFailed",
        { message },
        `Plugin startup failed: ${message}`,
      ),
      "err",
    );
  }
  setBridgeUi({
    connected: false,
    stateText: i18nText("window.bridge.state.error", undefined, "Error"),
    addressText: i18nText(
      "window.bridge.address.startupFailed",
      undefined,
      "Listening address: startup failed",
    ),
    detailText: i18nText(
      "window.bridge.status.startupFailed",
      { message },
      `Plugin startup failed: ${message}`,
    ),
  });
  console.error("[Clip] startup failed:", error);
  logPlugin("error", "[Clip] startup failed");
  logPlugin("error", error?.stack || message);
}

async function initializeMainWindowServices() {
  try {
    await startBridgeServer();
    refreshBridgeStatus();
  } catch (error) {
    setBridgeUi({
      connected: false,
      stateText: i18nText("window.bridge.state.error", undefined, "Error"),
      addressText: i18nText(
        "window.bridge.address.startupFailed",
        undefined,
        "Listening address: startup failed",
      ),
      detailText: i18nText(
        "window.bridge.status.bridgeFailed",
        { message: error?.message || String(error) },
        `Bridge startup failed: ${error?.message || error}`,
      ),
    });
    logPlugin("error", error?.stack || error?.message || String(error));
  }

  if (ENABLE_SUBSCRIPTION_CENTER) {
    startSubscriptionScheduler();

    try {
      await syncDueSubscriptions({ forceAll: false });
    } catch (error) {
      setStatus(ui.status, `订阅检查失败：${error?.message || error}`, "err");
      logPlugin("error", error?.stack || error?.message || String(error));
    }
  }

  startXBookmarkScheduler();
  try {
    await syncDueXBookmarks({ force: true, reason: "startup" });
  } catch (error) {
    setStatus(ui.status, `X 书签同步失败：${error?.message || error}`, "err");
    logPlugin("error", error?.stack || error?.message || String(error));
  }
}

async function main() {
  if (hasBootstrappedMainWindow) {
    refreshWindowPaint();
    return;
  }
  hasBootstrappedMainWindow = true;
  ui = {
    btnRefreshBridge: document.querySelector("#refreshBridge"),
    btnSyncNow: document.querySelector("#syncNow"),
    btnSaveSubscription: document.querySelector("#saveSubscription"),
    btnResetSubscriptionForm: document.querySelector("#resetSubscriptionForm"),
    status: document.querySelector("#status"),
    bridgeState: document.querySelector("#bridgeState"),
    bridgeAddress: document.querySelector("#bridgeAddress"),
    bridgeDot: document.querySelector("#bridgeDot"),
    subscriptions: document.querySelector("#subscriptions"),
    subscriptionsEmpty: document.querySelector("#subscriptionsEmpty"),
    subKind: document.querySelector("#subKind"),
    subMode: document.querySelector("#subMode"),
    subName: document.querySelector("#subName"),
    subSource: document.querySelector("#subSource"),
    subInterval: document.querySelector("#subInterval"),
    subEnabled: document.querySelector("#subEnabled"),
  };
  applyMainWindowI18n();

  ui.btnRefreshBridge?.addEventListener("click", async () => {
    try {
      ui.btnRefreshBridge.disabled = true;
      setBridgeUi({ pending: true });
      await startBridgeServer({ forceRestart: true });
      refreshBridgeStatus();
    } catch (e) {
      setBridgeUi({
        connected: false,
        stateText: i18nText("window.bridge.state.error", undefined, "Error"),
        addressText: i18nText(
          "window.bridge.address.startupFailed",
          undefined,
          "Listening address: startup failed",
        ),
        detailText: i18nText(
          "window.bridge.status.bridgeFailed",
          { message: e?.message || String(e) },
          `Bridge startup failed: ${e?.message || e}`,
        ),
      });
    } finally {
      ui.btnRefreshBridge.disabled = false;
    }
  });

  if (ENABLE_SUBSCRIPTION_CENTER) {
    ui.btnSyncNow?.addEventListener("click", async () => {
      await syncDueSubscriptions({ forceAll: true });
    });

    ui.btnSaveSubscription?.addEventListener("click", async () => {
      await saveSubscriptionFromForm();
    });

    ui.btnResetSubscriptionForm?.addEventListener("click", () => {
      resetSubscriptionForm();
    });

    ui.subKind?.addEventListener("change", () => {
      syncModeOptions();
    });

    ui.subscriptions?.addEventListener("click", async (event) => {
      const button = event.target.closest("button[data-action][data-id]");
      if (!button) return;
      const { action, id } = button.dataset;
      if (!action || !id) return;

      if (action === "edit") {
        await loadSubscriptionIntoForm(id);
        return;
      }
      if (action === "delete") {
        await deleteSubscription(id);
        return;
      }
      if (action === "toggle") {
        await toggleSubscription(id);
        return;
      }
      if (action === "run") {
        await runSubscriptionNow(id);
      }
    });

    syncModeOptions();
    await ensureSyncFiles();
    await refreshSubscriptionList();
  }
  refreshWindowPaint();
  void initializeMainWindowServices();
}

async function bootstrap() {
  // Eagle 官方文档说明：若无需 manifest 信息，主窗口可直接使用 window.onload 初始化。
  // 升级后首次打开存在启动时序变化时，这样能避免主窗口在 Eagle API 注入前进入异常状态。
  await nextFrame();
  await main();
}

function scheduleBootstrap() {
  void bootstrap().catch(reportStartupFailure);
}

if (document.readyState === "complete" || document.readyState === "interactive") {
  window.setTimeout(scheduleBootstrap, 0);
} else {
  window.addEventListener("load", scheduleBootstrap, { once: true });
}

if (globalThis.eagle?.onPluginShow) {
  eagle.onPluginShow(() => {
    refreshWindowPaint();
    if (!hasBootstrappedMainWindow) {
      void bootstrap().catch(reportStartupFailure);
      return;
    }
    if (ENABLE_SUBSCRIPTION_CENTER) {
      void refreshSubscriptionList().catch((error) => {
        logPlugin("error", error?.stack || error?.message || String(error));
      });
    }
    refreshBridgeStatus();
  });
}

if (globalThis.eagle?.onPluginRun) {
  eagle.onPluginRun(() => {
    refreshWindowPaint();
  });
}

function startSubscriptionScheduler() {
  if (!ENABLE_SUBSCRIPTION_CENTER) return;
  if (subscriptionSchedulerTimer) clearInterval(subscriptionSchedulerTimer);
  subscriptionSchedulerTimer = setInterval(() => {
    syncDueSubscriptions({ forceAll: false }).catch(() => {});
  }, SUBSCRIPTION_TICK_MS);
}

async function importPack(packDir, postJsonPath) {
  const raw = await fs.promises.readFile(postJsonPath, "utf-8");
  const pack = JSON.parse(raw);
  appendImportDebugLog(
    `[importPack] start title=${JSON.stringify(String(pack?.title || ""))} postJsonPath=${JSON.stringify(postJsonPath)}`,
  );

  const base = safeFilename(pack.title || pack.postId || "clip");
  const mediaOut = [];
  const assetRoot = path.join(os.homedir(), ".eagle-clip-assets");
  const assetDir = path.join(
    assetRoot,
    pack.postId || base || `clip-${Date.now()}`,
  );
  await fs.promises.mkdir(assetDir, { recursive: true });

  // 缩略图策略：
  // 1) Medium 强制使用页面截图（首屏）
  // 2) Threads 强制使用页面截图（首屏）
  // 3) Substack 强制使用页面截图（首屏）
  // 4) YouTube 优先使用视频封面
  let thumbnailBase64 = "";
  const sourceSite = detectSourceSite(pack.sourceSite, pack.url);
  let urlHost = "";
  try {
    urlHost = new URL(pack.url || "").hostname || "";
  } catch {}
  const isYouTube =
    sourceSite === "youtube" ||
    /(^|\.)youtube\.com$|(^|\.)youtu\.be$/i.test(urlHost);
  const isMedium =
    sourceSite === "medium" || /(^|\.)medium\.com$/i.test(urlHost);
  const isThreads =
    sourceSite === "threads" ||
    /(^|\.)threads\.com$|(^|\.)threads\.net$/i.test(urlHost);
  const isSubstack =
    sourceSite === "substack" || /(^|\.)substack\.com$/i.test(urlHost);
  const isGitHub = /(^|\.)github\.com$/i.test(urlHost);
  const localScreenshotPath = pack.screenshot?.filename
    ? path.join(packDir, pack.screenshot.filename)
    : "";
  const youtubeVideoId = isYouTube ? extractYouTubeVideoId(pack.url || "") : "";
  let resolvedThumbUrl = String(
    pack.thumbnailUrl || pack.thumbnail || "",
  ).trim();
  const originalThumbUrl = resolvedThumbUrl;
  const resolvedThumbIsYouTube = isLikelyYouTubeThumbnailUrl(resolvedThumbUrl);
  if (isMedium || isThreads || isSubstack) resolvedThumbUrl = "";

  // 优先使用扩展产出的本地截图，避免导入阶段被远程封面覆盖为错误图片
  // YouTube/Medium/Threads/Substack 均优先走本地截图，其它站点保持原行为。
  if (
    (isYouTube || isMedium || isThreads || isSubstack) &&
    localScreenshotPath &&
    fs.existsSync(localScreenshotPath)
  ) {
    try {
      const buf = await fs.promises.readFile(localScreenshotPath);
      thumbnailBase64 = `data:image/png;base64,${buf.toString("base64")}`;
      resolvedThumbUrl = "";
      const dst = path.join(assetDir, "screenshot.png");
      await moveFileSafe(localScreenshotPath, dst);
    } catch {}
  }

  const thumbCandidates = [];
  if (
    !thumbnailBase64 &&
    isYouTube &&
    !isMedium &&
    !isThreads &&
    !isSubstack &&
    resolvedThumbIsYouTube &&
    resolvedThumbUrl
  ) {
    thumbCandidates.push(resolvedThumbUrl);
  }
  if (!thumbnailBase64 && isYouTube && youtubeVideoId) {
    for (const u of buildYouTubeThumbnailCandidates(youtubeVideoId)) {
      if (!thumbCandidates.includes(u)) thumbCandidates.push(u);
    }
  }
  if (
    !thumbnailBase64 &&
    !isMedium &&
    !isThreads &&
    !isSubstack &&
    resolvedThumbUrl &&
    !thumbCandidates.includes(resolvedThumbUrl)
  ) {
    thumbCandidates.push(resolvedThumbUrl);
  }
  if (!thumbnailBase64 && !isYouTube && !resolvedThumbUrl && youtubeVideoId) {
    for (const u of buildYouTubeThumbnailCandidates(youtubeVideoId)) {
      if (!thumbCandidates.includes(u)) thumbCandidates.push(u);
    }
  }
  for (const thumbUrl of thumbnailBase64 ? [] : thumbCandidates) {
    try {
      const { buffer, contentType } = await fetchBuffer(thumbUrl);
      const mime =
        contentType && contentType.includes("/") ? contentType : "image/jpeg";
      thumbnailBase64 = `data:${mime};base64,${buffer.toString("base64")}`;
      resolvedThumbUrl = thumbUrl;
      const dst = path.join(assetDir, "screenshot.png");
      await fs.promises.writeFile(dst, buffer);
      break;
    } catch {}
  }

  // 兜底：使用截图作为封面（不导入为 Eagle item）
  if (!thumbnailBase64 && localScreenshotPath) {
    const shotPath = localScreenshotPath;
    if (fs.existsSync(shotPath)) {
      try {
        const buf = await fs.promises.readFile(shotPath);
        thumbnailBase64 = `data:image/png;base64,${buf.toString("base64")}`;
        resolvedThumbUrl =
          isGitHub && originalThumbUrl ? originalThumbUrl : "";
      } catch {}
      try {
        const dst = path.join(assetDir, "screenshot.png");
        await moveFileSafe(shotPath, dst);
      } catch {}
    }
  }

  // 媒体文件先暂存到外部目录；导入完成后再搬进条目自己的 .info/media。
  const media = Array.isArray(pack.media) ? pack.media : [];
  const filenameToPath = new Map();
  for (const m of media) {
    if (m?.filename) {
      const fp = path.join(packDir, m.filename);
      if (fs.existsSync(fp)) {
        const dst = path.join(assetDir, path.basename(m.filename));
        await moveFileSafe(fp, dst);
        filenameToPath.set(m.filename, dst);
        mediaOut.push({ ...m, localPathAbs: dst });
      } else if (m.url) {
        mediaOut.push({ ...m });
      }
    } else if (m?.url) {
      mediaOut.push({ ...m });
    }
  }

  const blocks = Array.isArray(pack.blocks) ? pack.blocks : [];
  const blocksOut = blocks.map((b) => {
    if (
      (b.type === "image" ||
        b.type === "video" ||
        b.type === "hls" ||
        b.type === "audio") &&
      b.filename
    ) {
      const p = filenameToPath.get(b.filename);
      if (p) return { ...b, localPathAbs: p };
    }
    return b;
  });

  const clipData = {
    schema: "clip/v2",
    source: sourceSite || "x",
    url: pack.url || "",
    postId: pack.postId || "",
    title: pack.title || "",
    text: pack.text || "",
    author: pack.author || "",
    fetchedAt: pack.fetchedAt || Date.now(),
    fetchSource: pack.fetchSource || "browser-extension",
    thumbnail: resolvedThumbUrl || "",
    thumbnailBase64,
    media: mediaOut,
    blocks: blocksOut,
  };

  const clipFile = path.join(os.tmpdir(), `${base}-${Date.now()}.clip`);
  await fs.promises.writeFile(
    clipFile,
    JSON.stringify(clipData, null, 2),
    "utf-8",
  );

  appendImportDebugLog(
    `[importPack] addFromPath:start title=${JSON.stringify(String(clipData.title || base))} media=${mediaOut.length} blocks=${blocksOut.length} clipFile=${JSON.stringify(clipFile)}`,
  );
  logPlugin(
    "warn",
    `[Clip] addFromPath:start title=${clipData.title || base} media=${mediaOut.length} blocks=${blocksOut.length} clipFile=${clipFile}`,
  );
  const addFromPathStartedAt = Date.now();
  const addFromPathPendingTimer = setTimeout(() => {
    appendImportDebugLog(
      `[importPack] addFromPath:pending elapsedMs=${Date.now() - addFromPathStartedAt} title=${JSON.stringify(String(clipData.title || base))}`,
    );
    logPlugin(
      "warn",
      `[Clip] addFromPath:pending ${Date.now() - addFromPathStartedAt}ms title=${clipData.title || base}`,
    );
  }, 3000);
  const addFromPathPromise = Promise.resolve(
    eagle.item.addFromPath(clipFile, {
      name: clipData.title || base,
      website: clipData.url,
      tags: [],
      folders: [],
      annotation:
        `${clipData.author ? `作者：${clipData.author}\n` : ""}${clipData.text || ""}`.trim(),
    }),
  );
  addFromPathPromise.catch((error) => {
    logPlugin(
      "warn",
      `[Clip] addFromPath:late-reject ${error?.message || error}`,
    );
  });
  let addFromPathTimeoutTimer = null;
  const itemId = await Promise.race([
    addFromPathPromise,
    new Promise((_, reject) => {
      addFromPathTimeoutTimer = setTimeout(() => {
        reject(
          new Error(
            `Import timed out after ${X_BOOKMARK_SYNC_IMPORT_TIMEOUT_MS}ms`,
          ),
        );
      }, X_BOOKMARK_SYNC_IMPORT_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(addFromPathTimeoutTimer);
  clearTimeout(addFromPathPendingTimer);
  appendImportDebugLog(
    `[importPack] addFromPath:resolved elapsedMs=${Date.now() - addFromPathStartedAt} itemId=${JSON.stringify(String(itemId || ""))}`,
  );
  logPlugin(
    "warn",
    `[Clip] addFromPath:resolved ${Date.now() - addFromPathStartedAt}ms itemId=${String(itemId || "")}`,
  );
  if (!itemId || typeof itemId !== "string") {
    const value = String(itemId);
    throw new Error(
      i18nText(
        "window.errors.importAddFromPathFailed",
        { value },
        `Import failed: addFromPath returned ${value}`,
      ),
    );
  }
  scheduleImportedItemTagCleanup(itemId);
  try {
    const relocalized = await relocalizeImportedClipMedia(
      itemId,
      clipData,
      assetDir,
    );
    appendImportDebugLog(
      `[importPack] relocalizeMedia itemId=${JSON.stringify(String(itemId || ""))} ok=${relocalized ? "true" : "false"}`,
    );
    logPlugin(
      "warn",
      `[Clip] relocalizeMedia itemId=${String(itemId || "")} ok=${relocalized ? "true" : "false"}`,
    );
  } catch (error) {
    appendImportDebugLog(
      `[importPack] relocalizeMedia:error itemId=${JSON.stringify(String(itemId || ""))} message=${JSON.stringify(error?.message || String(error))}`,
    );
    logPlugin(
      "warn",
      `[Clip] relocalizeMedia:error ${error?.stack || error?.message || String(error)}`,
    );
  }
  return itemId;
}

function refreshBridgeStatus() {
  if (bridgeServer && bridgePort) {
    setBridgeUi({
      connected: true,
      stateText: i18nText("window.bridge.state.normal", undefined, "Normal"),
      addressText: i18nText(
        "window.bridge.address.listening",
        { port: bridgePort },
        `Listening address: 127.0.0.1:${bridgePort}`,
      ),
      detailText: i18nText(
        "window.bridge.status.bridgeListening",
        { port: bridgePort },
        `Bridge listening on 127.0.0.1:${bridgePort}`,
      ),
    });
    return;
  }
  setBridgeUi({
    connected: false,
    stateText: i18nText("window.bridge.state.error", undefined, "Error"),
    addressText: i18nText(
      "window.bridge.address.notStarted",
      undefined,
      "Listening address: not started",
    ),
    detailText: i18nText(
      "window.bridge.status.bridgeNotStarted",
      undefined,
      "Bridge not started",
    ),
  });
}

function getBridgeCorsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, X-Eagle-X-Filename, X-Eagle-X-Media-Type, X-Eagle-X-Original-Url",
  };
}

function sendBridgeJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...getBridgeCorsHeaders(),
  });
  res.end(JSON.stringify(payload));
}

function sendBridgeBinary(
  res,
  statusCode,
  buffer,
  contentType = "application/octet-stream",
  extraHeaders = {},
) {
  res.writeHead(statusCode, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(buffer),
    ...getBridgeCorsHeaders(),
    ...extraHeaders,
  });
  res.end(buffer);
}

function sendBridgeStreamHeaders(
  res,
  statusCode,
  contentType = "application/octet-stream",
  extraHeaders = {},
) {
  res.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "Transfer-Encoding": "chunked",
    ...getBridgeCorsHeaders(),
    ...extraHeaders,
  });
}

function sendBridgeBufferedAudio(res, req, buffer, contentType = "audio/mpeg") {
  const total = Buffer.byteLength(buffer);
  const rangeHeader = String(req.headers?.range || "").trim();
  if (!rangeHeader) {
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": total,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      ...getBridgeCorsHeaders(),
    });
    res.end(buffer);
    return;
  }

  const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) {
    res.writeHead(416, {
      "Content-Range": `bytes */${total}`,
      ...getBridgeCorsHeaders(),
    });
    res.end();
    return;
  }

  let start = match[1] ? Number(match[1]) : NaN;
  let end = match[2] ? Number(match[2]) : NaN;

  if (Number.isNaN(start) && Number.isNaN(end)) {
    res.writeHead(416, {
      "Content-Range": `bytes */${total}`,
      ...getBridgeCorsHeaders(),
    });
    res.end();
    return;
  }

  if (Number.isNaN(start)) {
    const suffixLength = Number.isFinite(end) ? end : 0;
    start = Math.max(total - suffixLength, 0);
    end = total - 1;
  } else {
    end = Number.isNaN(end) ? total - 1 : end;
  }

  start = Math.max(0, start);
  end = Math.min(total - 1, end);
  if (start > end || start >= total) {
    res.writeHead(416, {
      "Content-Range": `bytes */${total}`,
      ...getBridgeCorsHeaders(),
    });
    res.end();
    return;
  }

  const chunk = buffer.subarray(start, end + 1);
  res.writeHead(206, {
    "Content-Type": contentType,
    "Content-Length": chunk.length,
    "Content-Range": `bytes ${start}-${end}/${total}`,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    ...getBridgeCorsHeaders(),
  });
  res.end(chunk);
}

function makeBridgeSessionId() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `session_${Date.now().toString(36)}_${crypto.randomBytes(6).toString("hex")}`;
}

function getBridgeSessionDir(sessionId) {
  return path.join(getBridgeTempRoot(), sessionId);
}

function resolveBridgeSessionDir(sessionId) {
  const fromMap = bridgeSessions.get(sessionId);
  if (fromMap?.dir) return fromMap.dir;
  const dir = getBridgeSessionDir(sessionId);
  if (fs.existsSync(dir)) return dir;
  return "";
}

function resolveBridgeFilePath(baseDir, relPath) {
  const parts = String(relPath || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);
  if (!parts.length) throw new Error("invalid bridge path");
  const target = path.resolve(baseDir, ...parts);
  const root = path.resolve(baseDir);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    throw new Error("invalid bridge file path");
  }
  return target;
}

async function collectRequestBody(req) {
  const chunks = [];
  return await new Promise((resolve, reject) => {
    req.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readBridgeJsonBody(req) {
  const body = await collectRequestBody(req);
  if (!body.length) return {};
  return JSON.parse(body.toString("utf-8"));
}

function normalizeNarrationText(raw) {
  return String(raw || "")
    .replace(/\u200B/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

let cachedEdgeTtsModule = null;
const TTS_SESSION_TTL_MS = 30 * 60 * 1000;
const TRANSLATION_SESSION_TTL_MS = 30 * 60 * 1000;
const TRANSLATION_REQUEST_TIMEOUT_MS = 12 * 1000;
const GOOGLE_TRANSLATE_ENDPOINT =
  "https://translate.googleapis.com/translate_a/single";

function getEdgeTtsModule() {
  if (cachedEdgeTtsModule) return cachedEdgeTtsModule;
  const candidates = getEdgeTtsBundleCandidates();
  let lastError = null;
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      cachedEdgeTtsModule = require(candidate);
      return cachedEdgeTtsModule;
    } catch (error) {
      lastError = error;
    }
  }
  try {
    cachedEdgeTtsModule = require(path.join(__dirname, "..", "lib", "edge-tts.cjs"));
    return cachedEdgeTtsModule;
  } catch (error) {
    throw new Error(
      i18nText(
        "window.bridge.status.edgeTtsBundleMissing",
        {
          message: lastError?.message || error?.message || String(error),
          candidates: candidates.join(" | ") || "none",
        },
        `Unable to load edge-tts bundle (lib/edge-tts.cjs): ${
          lastError?.message || error?.message || String(error)
        }; candidates: ${candidates.join(" | ") || "none"}`,
      ),
    );
  }
}

function trimTtsSessionValue(raw, fallback = "") {
  const value = String(raw || "").trim();
  return value || fallback;
}

function pruneExpiredTtsSessions(now = Date.now()) {
  for (const [sessionId, session] of ttsSessions.entries()) {
    if (!session?.expiresAt || session.expiresAt > now) continue;
    ttsSessions.delete(sessionId);
  }
}

function createTtsSession(payload = {}) {
  pruneExpiredTtsSessions();
  const sessionId = makeBridgeSessionId();
  const session = {
    id: sessionId,
    createdAt: Date.now(),
    expiresAt: Date.now() + TTS_SESSION_TTL_MS,
    text: normalizeNarrationText(payload?.text || ""),
    voice: trimTtsSessionValue(
      payload?.voice,
      "zh-CN-XiaoxiaoNeural",
    ),
    rate: trimTtsSessionValue(payload?.rate, "+0%"),
    volume: trimTtsSessionValue(payload?.volume, "+0%"),
    pitch: trimTtsSessionValue(payload?.pitch, "+0Hz"),
    status: "pending",
    contentType: "audio/mpeg",
    buffer: null,
    bytes: 0,
    durationSec: 0,
    wordBoundaries: [],
    sentenceBoundaries: [],
    error: "",
  };
  if (!session.text) {
    throw new Error("missing narration text");
  }
  ttsSessions.set(sessionId, session);
  return session;
}

function getTtsSession(sessionId) {
  pruneExpiredTtsSessions();
  const session = ttsSessions.get(String(sessionId || ""));
  if (!session) return null;
  session.expiresAt = Date.now() + TTS_SESSION_TTL_MS;
  return session;
}

function deleteTtsSession(sessionId) {
  ttsSessions.delete(String(sessionId || ""));
}

function normalizeTranslationLanguage(raw, fallback = "") {
  const value = String(raw || "").trim();
  return value || fallback;
}

function normalizeTranslationContent(raw) {
  return String(raw || "")
    .replace(/\u200B/g, "")
    .replace(/\r\n/g, "\n")
    .trim();
}

function pruneExpiredTranslationSessions(now = Date.now()) {
  for (const [sessionId, session] of translationSessions.entries()) {
    if (!session?.expiresAt || session.expiresAt > now) continue;
    session?.abortController?.abort?.();
    translationSessions.delete(sessionId);
  }
}

function normalizeTranslationUnit(rawUnit, index) {
  const id = String(rawUnit?.id || "").trim() || `unit-${index + 1}`;
  const format = rawUnit?.format === "html" ? "html" : "text";
  const content = normalizeTranslationContent(rawUnit?.content || "");
  if (!content) return null;
  return {
    id,
    format,
    content,
  };
}

function createTranslationSession(payload = {}) {
  pruneExpiredTranslationSessions();
  const sourceLang = normalizeTranslationLanguage(payload?.sourceLang, "auto");
  const targetLang = normalizeTranslationLanguage(payload?.targetLang);
  const units = Array.isArray(payload?.units)
    ? payload.units
        .map((unit, index) => normalizeTranslationUnit(unit, index))
        .filter(Boolean)
    : [];
  if (!targetLang) {
    throw new Error("missing target language");
  }
  if (!units.length) {
    throw new Error("missing translation units");
  }
  const sessionId = makeBridgeSessionId();
  const session = {
    id: sessionId,
    createdAt: Date.now(),
    expiresAt: Date.now() + TRANSLATION_SESSION_TTL_MS,
    sourceLang,
    targetLang,
    units,
    status: "pending",
    detectedSourceLang: "",
    completedCount: 0,
    totalCount: units.length,
    results: [],
    error: "",
    abortController: new AbortController(),
  };
  translationSessions.set(sessionId, session);
  void processTranslationSession(session).catch((error) => {
    if (session.status === "cancelled") return;
    session.status = "error";
    session.error = error?.message || String(error);
  });
  return session;
}

function getTranslationSession(sessionId) {
  pruneExpiredTranslationSessions();
  const session = translationSessions.get(String(sessionId || ""));
  if (!session) return null;
  session.expiresAt = Date.now() + TRANSLATION_SESSION_TTL_MS;
  return session;
}

function deleteTranslationSession(sessionId) {
  const id = String(sessionId || "");
  const session = translationSessions.get(id);
  if (session) {
    session.status = "cancelled";
    session.abortController?.abort?.();
  }
  translationSessions.delete(id);
}

function isRetryableTranslationError(error) {
  if (!error) return false;
  if (error.name === "AbortError") return false;
  const status = Number(error.status || 0);
  if (status === 429) return true;
  if (status >= 500) return true;
  return !status;
}

function createAbortError(message) {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function createTimeoutSignal(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(createAbortError("translation aborted"));
  if (parentSignal) {
    if (parentSignal.aborted) {
      abortFromParent();
    } else {
      parentSignal.addEventListener("abort", abortFromParent, { once: true });
    }
  }
  const timeoutId = setTimeout(() => {
    controller.abort(
      createAbortError(`translation request timed out after ${timeoutMs}ms`),
    );
  }, timeoutMs);
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timeoutId);
      parentSignal?.removeEventListener?.("abort", abortFromParent);
    },
  };
}

async function fetchGoogleWebTranslation({
  sourceLang,
  targetLang,
  content,
  signal,
}) {
  const params = new URLSearchParams({
    client: "gtx",
    sl: sourceLang || "auto",
    tl: targetLang,
    dt: "t",
    dj: "1",
    q: content,
  });
  const timeoutState = createTimeoutSignal(
    signal,
    TRANSLATION_REQUEST_TIMEOUT_MS,
  );
  try {
    const response = await fetch(`${GOOGLE_TRANSLATE_ENDPOINT}?${params.toString()}`, {
      redirect: "follow",
      signal: timeoutState.signal,
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
        accept: "application/json,text/plain,*/*",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
    });
    if (!response.ok) {
      const error = new Error(
        `translation fetch failed: ${response.status} ${response.statusText}`,
      );
      error.status = response.status;
      throw error;
    }
    const payload = await response.json();
    const translated = Array.isArray(payload?.sentences)
      ? payload.sentences.map((item) => String(item?.trans || "")).join("")
      : "";
    return {
      translated: translated || content,
      detectedSourceLang: normalizeTranslationLanguage(
        payload?.src || payload?.ld_result?.srclangs?.[0],
      ),
    };
  } finally {
    timeoutState.cleanup();
  }
}

async function translateUnitWithRetry(session, unit) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (session.abortController.signal.aborted) {
      throw createAbortError("translation aborted");
    }
    try {
      return await fetchGoogleWebTranslation({
        sourceLang: session.sourceLang,
        targetLang: session.targetLang,
        content: unit.content,
        signal: session.abortController.signal,
      });
    } catch (error) {
      lastError = error;
      if (!isRetryableTranslationError(error) || attempt === 1) {
        throw error;
      }
      await sleep(300 * (attempt + 1));
    }
  }
  throw lastError || new Error("translation failed");
}

async function processTranslationSession(session) {
  session.status = "running";
  for (const unit of session.units) {
    if (session.abortController.signal.aborted) {
      session.status = "cancelled";
      return;
    }
    const result = await translateUnitWithRetry(session, unit);
    if (!session.detectedSourceLang && result.detectedSourceLang) {
      session.detectedSourceLang = result.detectedSourceLang;
    }
    session.results.push({
      id: unit.id,
      format: unit.format,
      content: result.translated,
    });
    session.completedCount += 1;
    session.expiresAt = Date.now() + TRANSLATION_SESSION_TTL_MS;
  }
  session.status = "completed";
}

async function synthesizeEdgeSpeech({
  text,
  voice = "zh-CN-XiaoxiaoNeural",
  rate = "+0%",
  volume = "+0%",
  pitch = "+0Hz",
} = {}) {
  const normalized = normalizeNarrationText(text);
  if (!normalized) {
    throw new Error(i18nText("viewer.feedback.noText", undefined, "No text"));
  }

  const { EdgeTTS } = getEdgeTtsModule();
  const tts = new EdgeTTS(
    normalized,
    String(voice || "").trim() || "zh-CN-XiaoxiaoNeural",
    {
      rate: String(rate || "").trim() || "+0%",
      volume: String(volume || "").trim() || "+0%",
      pitch: String(pitch || "").trim() || "+0Hz",
    },
  );

  try {
    const result = await tts.synthesize();
    const arrayBuffer = await result?.audio?.arrayBuffer?.();
    if (!arrayBuffer || !arrayBuffer.byteLength) {
      throw new Error(
        i18nText(
          "viewer.feedback.audioStreamMissing",
          undefined,
          "No audio stream was generated",
        ),
      );
    }
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType: result?.audio?.type || "audio/mpeg",
    };
  } catch (error) {
    throw new Error(error?.message || String(error));
  }
}

async function streamEdgeSpeech(res, session, req = null) {
  const { Communicate } = getEdgeTtsModule();
  const communicate = new Communicate(session.text, {
    voice: session.voice,
    rate: session.rate,
    volume: session.volume,
    pitch: session.pitch,
  });

  let streamClosed = false;
  const markClosed = () => {
    streamClosed = true;
  };
  req?.on?.("close", markClosed);
  res.on?.("close", markClosed);

  let headersSent = false;
  let wroteAudio = false;
  const audioChunks = [];
  session.status = "streaming";
  session.error = "";
  session.buffer = null;
  session.bytes = 0;
  session.durationSec = 0;
  session.wordBoundaries = [];
  session.sentenceBoundaries = [];

  try {
    for await (const chunk of communicate.stream()) {
      if (streamClosed) break;
      if (chunk?.type === "audio" && chunk?.data?.length) {
        const audioChunk = Buffer.from(chunk.data);
        audioChunks.push(audioChunk);
        session.bytes += audioChunk.length;
        if (!headersSent) {
          sendBridgeStreamHeaders(res, 200, "audio/mpeg");
          headersSent = true;
        }
        wroteAudio = true;
        const canContinue = res.write(audioChunk);
        if (!canContinue) {
          await new Promise((resolve) => res.once("drain", resolve));
        }
        continue;
      }
      if (
        (chunk?.type === "WordBoundary" || chunk?.type === "SentenceBoundary") &&
        Number.isFinite(chunk?.offset) &&
        Number.isFinite(chunk?.duration)
      ) {
        const nextDurationSec = (chunk.offset + chunk.duration) / 1e7;
        if (Number.isFinite(nextDurationSec) && nextDurationSec > session.durationSec) {
          session.durationSec = nextDurationSec;
        }
        const cue = {
          text: String(chunk?.text || ""),
          offsetSec: Number(chunk.offset) / 1e7,
          durationSec: Number(chunk.duration) / 1e7,
        };
        if (cue.text && Number.isFinite(cue.offsetSec) && Number.isFinite(cue.durationSec)) {
          if (chunk.type === "WordBoundary") {
            session.wordBoundaries.push(cue);
          } else if (chunk.type === "SentenceBoundary") {
            session.sentenceBoundaries.push(cue);
          }
        }
      }
    }

    if (!headersSent) {
      if (!wroteAudio) {
        throw new Error(
          i18nText(
            "viewer.feedback.audioStreamMissing",
            undefined,
            "No audio stream was generated",
          ),
        );
      }
      sendBridgeStreamHeaders(res, 200, "audio/mpeg");
    }
    session.buffer = Buffer.concat(audioChunks);
    session.contentType = "audio/mpeg";
    session.bytes = session.buffer.length;
    session.status = "ready";
    if (!streamClosed) {
      res.end();
    }
  } catch (error) {
    session.status = streamClosed ? "cancelled" : "error";
    session.error = error?.message || String(error);
    session.buffer = null;
    session.bytes = 0;
    session.durationSec = 0;
    session.wordBoundaries = [];
    session.sentenceBoundaries = [];
    if (streamClosed) {
      deleteTtsSession(session.id);
      return;
    }
    if (streamClosed) return;
    if (!headersSent) {
      sendBridgeJson(res, 500, {
        ok: false,
        error: error?.message || String(error),
      });
      return;
    }
    res.destroy(error);
  } finally {
    req?.off?.("close", markClosed);
    res.off?.("close", markClosed);
  }
}

async function ensureBridgeSessionDir(sessionId) {
  const dir = getBridgeSessionDir(sessionId);
  await fs.promises.mkdir(dir, { recursive: true });
  bridgeSessions.set(sessionId, { dir, updatedAt: Date.now() });
  return dir;
}

async function writeBridgeBinary(sessionId, relPath, buffer) {
  const dir = await ensureBridgeSessionDir(sessionId);
  const filePath = resolveBridgeFilePath(dir, relPath);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, buffer);
  const session = bridgeSessions.get(sessionId) || { dir };
  bridgeSessions.set(sessionId, { ...session, updatedAt: Date.now() });
  return filePath;
}

async function importBridgeSession(sessionId, post) {
  const dir = await ensureBridgeSessionDir(sessionId);
  const postJsonPath = path.join(dir, "post.json");
  await fs.promises.writeFile(postJsonPath, JSON.stringify(post, null, 2), "utf-8");
  return await importPack(dir, postJsonPath);
}

async function cleanupBridgeSession(sessionId) {
  const dir = resolveBridgeSessionDir(sessionId);
  bridgeSessions.delete(sessionId);
  if (!dir) return;
  await fs.promises.rm(dir, { recursive: true, force: true });
}

async function ensureBridgeStorageDirs() {
  await fs.promises.mkdir(getAppDataDir(), { recursive: true });
  await fs.promises.mkdir(getSyncDir(), { recursive: true });
  await fs.promises.mkdir(getGeneratedPackRoot(), { recursive: true });
  await fs.promises.mkdir(getBridgeTempRoot(), { recursive: true });
}

async function cleanupStaleBridgeSessions() {
  await fs.promises.rm(getBridgeTempRoot(), { recursive: true, force: true });
  await fs.promises.mkdir(getBridgeTempRoot(), { recursive: true });
}

async function handleBridgeRequest(req, res) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, getBridgeCorsHeaders());
    res.end();
    return;
  }

  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = url.pathname || "/";

  if (req.method === "GET" && pathname === "/bridge/health") {
    sendBridgeJson(res, 200, {
      ok: true,
      eagleReady: true,
      bridgeVersion: "1",
      pluginVersion: "1",
      plugin: "clip",
      locale: typeof eagle !== "undefined" ? eagle.app?.locale || "en" : "en",
      port: bridgePort,
    });
    return;
  }

  if (req.method === "POST" && pathname === "/bridge/import-sessions") {
    const body = await readBridgeJsonBody(req);
    const sessionId = makeBridgeSessionId();
    const dir = await ensureBridgeSessionDir(sessionId);
    await fs.promises.writeFile(
      path.join(dir, "session.json"),
      JSON.stringify(
        {
          createdAt: Date.now(),
          metadata: body?.metadata || {},
        },
        null,
        2,
      ),
      "utf-8",
    );
    sendBridgeJson(res, 200, {
      ok: true,
      sessionId,
    });
    return;
  }

  if (req.method === "POST" && pathname === "/bridge/tts/edge/synthesize") {
    const body = await readBridgeJsonBody(req);
    const text = normalizeNarrationText(body?.text || "");
    if (!text) {
      sendBridgeJson(res, 400, { ok: false, error: "missing narration text" });
      return;
    }
    try {
      const result = await synthesizeEdgeSpeech({
        text,
        voice: body?.voice,
        rate: body?.rate,
        volume: body?.volume,
        pitch: body?.pitch,
      });
      sendBridgeBinary(res, 200, result.buffer, result.contentType, {
        "Cache-Control": "no-store",
      });
    } catch (error) {
      sendBridgeJson(res, 500, {
        ok: false,
        error: error?.message || String(error),
      });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/bridge/tts/edge/sessions") {
    const body = await readBridgeJsonBody(req);
    try {
      const session = createTtsSession({
        text: body?.text,
        voice: body?.voice,
        rate: body?.rate,
        volume: body?.volume,
        pitch: body?.pitch,
      });
      sendBridgeJson(res, 200, {
        ok: true,
        sessionId: session.id,
        streamPath: `/bridge/tts/edge/sessions/${encodeURIComponent(
          session.id,
        )}/stream`,
        audioPath: `/bridge/tts/edge/sessions/${encodeURIComponent(
          session.id,
        )}/audio`,
        statusPath: `/bridge/tts/edge/sessions/${encodeURIComponent(
          session.id,
        )}/status`,
        contentType: "audio/mpeg",
      });
    } catch (error) {
      sendBridgeJson(res, 400, {
        ok: false,
        error: error?.message || String(error),
      });
    }
    return;
  }

  const ttsStreamMatch = pathname.match(
    /^\/bridge\/tts\/edge\/sessions\/([^/]+)\/stream$/,
  );
  if (req.method === "GET" && ttsStreamMatch) {
    const sessionId = decodeURIComponent(ttsStreamMatch[1]);
    const session = getTtsSession(sessionId);
    if (!session) {
      sendBridgeJson(res, 404, { ok: false, error: "tts session not found" });
      return;
    }
    await streamEdgeSpeech(res, session, req);
    return;
  }

  const ttsStatusMatch = pathname.match(
    /^\/bridge\/tts\/edge\/sessions\/([^/]+)\/status$/,
  );
  if (req.method === "GET" && ttsStatusMatch) {
    const sessionId = decodeURIComponent(ttsStatusMatch[1]);
    const session = getTtsSession(sessionId);
    if (!session) {
      sendBridgeJson(res, 404, { ok: false, error: "tts session not found" });
      return;
    }
    sendBridgeJson(res, 200, {
      ok: true,
      sessionId: session.id,
      status: session.status || "pending",
      ready: !!session.buffer?.length,
      error: session.error || "",
      contentType: session.contentType || "audio/mpeg",
      bytes: session.bytes || session.buffer?.length || 0,
      durationSec: Number.isFinite(session.durationSec)
        ? session.durationSec
        : 0,
      wordBoundaries: Array.isArray(session.wordBoundaries)
        ? session.wordBoundaries
        : [],
      sentenceBoundaries: Array.isArray(session.sentenceBoundaries)
        ? session.sentenceBoundaries
        : [],
      audioPath: `/bridge/tts/edge/sessions/${encodeURIComponent(
        session.id,
      )}/audio`,
    });
    return;
  }

  const ttsAudioMatch = pathname.match(
    /^\/bridge\/tts\/edge\/sessions\/([^/]+)\/audio$/,
  );
  if (req.method === "GET" && ttsAudioMatch) {
    const sessionId = decodeURIComponent(ttsAudioMatch[1]);
    const session = getTtsSession(sessionId);
    if (!session) {
      sendBridgeJson(res, 404, { ok: false, error: "tts session not found" });
      return;
    }
    if (!session.buffer?.length) {
      sendBridgeJson(res, 409, {
        ok: false,
        error: "tts audio not ready",
        status: session.status || "pending",
      });
      return;
    }
    sendBridgeBufferedAudio(
      res,
      req,
      session.buffer,
      session.contentType || "audio/mpeg",
    );
    return;
  }

  const ttsSessionMatch = pathname.match(/^\/bridge\/tts\/edge\/sessions\/([^/]+)$/);
  if (req.method === "DELETE" && ttsSessionMatch) {
    deleteTtsSession(decodeURIComponent(ttsSessionMatch[1]));
    sendBridgeJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && pathname === "/bridge/translate/google-web/sessions") {
    const body = await readBridgeJsonBody(req);
    try {
      const session = createTranslationSession({
        sourceLang: body?.sourceLang,
        targetLang: body?.targetLang,
        units: body?.units,
      });
      sendBridgeJson(res, 200, {
        ok: true,
        sessionId: session.id,
        statusPath: `/bridge/translate/google-web/sessions/${encodeURIComponent(
          session.id,
        )}/status`,
      });
    } catch (error) {
      sendBridgeJson(res, 400, {
        ok: false,
        error: error?.message || String(error),
      });
    }
    return;
  }

  const translateStatusMatch = pathname.match(
    /^\/bridge\/translate\/google-web\/sessions\/([^/]+)\/status$/,
  );
  if (req.method === "GET" && translateStatusMatch) {
    const sessionId = decodeURIComponent(translateStatusMatch[1]);
    const session = getTranslationSession(sessionId);
    if (!session) {
      sendBridgeJson(res, 404, {
        ok: false,
        error: "translation session not found",
      });
      return;
    }
    sendBridgeJson(res, 200, {
      ok: true,
      sessionId: session.id,
      status: session.status || "pending",
      detectedSourceLang: session.detectedSourceLang || "",
      completedCount: session.completedCount || 0,
      totalCount: session.totalCount || 0,
      results: Array.isArray(session.results) ? session.results : [],
      error: session.error || "",
    });
    return;
  }

  const translateSessionMatch = pathname.match(
    /^\/bridge\/translate\/google-web\/sessions\/([^/]+)$/,
  );
  if (req.method === "DELETE" && translateSessionMatch) {
    deleteTranslationSession(decodeURIComponent(translateSessionMatch[1]));
    sendBridgeJson(res, 200, { ok: true });
    return;
  }

  const screenshotMatch = pathname.match(/^\/bridge\/import-sessions\/([^/]+)\/screenshot$/);
  if (req.method === "PUT" && screenshotMatch) {
    const sessionId = decodeURIComponent(screenshotMatch[1]);
    const buffer = await collectRequestBody(req);
    await writeBridgeBinary(sessionId, "screenshot.png", buffer);
    sendBridgeJson(res, 200, { ok: true });
    return;
  }

  const mediaMatch = pathname.match(/^\/bridge\/import-sessions\/([^/]+)\/media\/(\d+)$/);
  if (req.method === "PUT" && mediaMatch) {
    const sessionId = decodeURIComponent(mediaMatch[1]);
    const filename = String(req.headers["x-eagle-x-filename"] || "").trim();
    if (!filename) {
      sendBridgeJson(res, 400, { ok: false, error: "missing X-Eagle-X-Filename" });
      return;
    }
    const buffer = await collectRequestBody(req);
    await writeBridgeBinary(sessionId, filename, buffer);
    sendBridgeJson(res, 200, { ok: true, filename });
    return;
  }

  const commitMatch = pathname.match(/^\/bridge\/import-sessions\/([^/]+)\/commit$/);
  if (req.method === "POST" && commitMatch) {
    const sessionId = decodeURIComponent(commitMatch[1]);
    const body = await readBridgeJsonBody(req);
    const post = body?.post;
    appendImportDebugLog(
      `[commit] start sessionId=${JSON.stringify(sessionId)} title=${JSON.stringify(String(post?.title || ""))}`,
    );
    if (!post || typeof post !== "object") {
      sendBridgeJson(res, 400, { ok: false, error: "missing post payload" });
      return;
    }
    try {
      const itemId = await importBridgeSession(sessionId, post);
      appendImportDebugLog(
        `[commit] resolved sessionId=${JSON.stringify(sessionId)} itemId=${JSON.stringify(String(itemId || ""))}`,
      );
      sendBridgeJson(res, 200, { ok: true, itemId });
      void cleanupBridgeSession(sessionId).catch((cleanupError) => {
        logPlugin(
          "warn",
          cleanupError?.stack || cleanupError?.message || String(cleanupError),
        );
      });
    } catch (error) {
      appendImportDebugLog(
        `[commit] error sessionId=${JSON.stringify(sessionId)} message=${JSON.stringify(error?.message || String(error))}`,
      );
      const sessionPath = resolveBridgeSessionDir(sessionId);
      sendBridgeJson(res, 500, {
        ok: false,
        error: error?.message || String(error),
        sessionPath,
      });
    }
    return;
  }

  const routeError = `not found: ${req.method || "GET"} ${pathname}`;
  logPlugin("warn", `[Clip] bridge route miss: ${routeError}`);
  sendBridgeJson(res, 404, { ok: false, error: routeError });
}

async function startBridgeServer({ forceRestart = false } = {}) {
  await ensureBridgeStorageDirs();
  if (bridgeServer && !forceRestart) {
    return bridgePort;
  }
  if (bridgeServer && forceRestart) {
    await new Promise((resolve) => bridgeServer.close(() => resolve()));
    bridgeServer = null;
    bridgePort = 0;
  }
  if (bridgeSessions.size === 0) {
    await cleanupStaleBridgeSessions();
  }

  for (let port = BRIDGE_PORT_START; port <= BRIDGE_PORT_END; port += 1) {
    const server = http.createServer((req, res) => {
      handleBridgeRequest(req, res).catch((error) => {
        sendBridgeJson(res, 500, {
          ok: false,
          error: error?.message || String(error),
        });
      });
    });
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => resolve());
      });
      bridgeServer = server;
      bridgePort = port;
      refreshBridgeStatus();
      return bridgePort;
    } catch (error) {
      try {
        server.close();
      } catch {}
      if (error?.code === "EADDRINUSE") continue;
      throw error;
    }
  }
  throw new Error(
    i18nText(
      "window.bridge.status.portsOccupied",
      { start: BRIDGE_PORT_START, end: BRIDGE_PORT_END },
      `Ports ${BRIDGE_PORT_START}-${BRIDGE_PORT_END} are all in use`,
    ),
  );
}

async function moveFileSafe(src, dest) {
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.promises.rename(src, dest);
  } catch {
    await fs.promises.copyFile(src, dest);
    await fs.promises.unlink(src);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseEnvBoolean(value, fallback = false) {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!normalized) return fallback;
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function parseEnvPositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getAppDataDir() {
  return APP_DATA_DIR;
}

function getSyncDir() {
  return SYNC_DIR;
}

function getSubscriptionsPath() {
  return path.join(getSyncDir(), SUBSCRIPTIONS_FILE);
}

function getStatePath() {
  return path.join(getSyncDir(), STATE_FILE);
}

function getXBookmarkSyncStatePath() {
  return path.join(getSyncDir(), X_BOOKMARK_SYNC_STATE_FILE);
}

function getFieldTheoryDataDir() {
  return path.join(getSyncDir(), "fieldtheory");
}

function getFieldTheoryCachePath() {
  return path.join(getFieldTheoryDataDir(), "bookmarks.jsonl");
}

function getFieldTheoryMetaPath() {
  return path.join(getFieldTheoryDataDir(), "bookmarks-meta.json");
}

function getFieldTheoryBackfillStatePath() {
  return path.join(getFieldTheoryDataDir(), "bookmarks-backfill-state.json");
}

function getGeneratedPackRoot() {
  return GENERATED_PACK_ROOT;
}

function getBridgeTempRoot() {
  return BRIDGE_TEMP_ROOT;
}

function normalizeSubscriptionKind(kind) {
  const value = String(kind || "rss").trim().toLowerCase();
  if (value === "rss" || value === "podcast" || value === "youtube") {
    return value;
  }
  return "rss";
}

function looksLikeYouTubeSource(source) {
  const value = String(source || "").trim();
  if (!value) return false;
  if (/^@[\w.-]+$/i.test(value)) return true;
  if (/^UC[\w-]+$/i.test(value)) return true;
  return /(^https?:\/\/)?((www|m)\.)?(youtube\.com|youtu\.be)\//i.test(value);
}

function inferSubscriptionKind(kind, source) {
  const normalized = normalizeSubscriptionKind(kind);
  if (normalized === "rss" && looksLikeYouTubeSource(source)) {
    return "youtube";
  }
  return normalized;
}

function normalizeSubscriptionMode(kind, mode) {
  return "native";
}

function normalizeIntervalMinutes(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 30;
  return Math.max(5, Math.round(value));
}

function makeSubscriptionId() {
  return `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeSubscription(raw) {
  const source = String(raw?.source || "").trim();
  const kind = inferSubscriptionKind(raw?.kind, source);
  const now = Date.now();
  return {
    id: String(raw?.id || makeSubscriptionId()),
    kind,
    enabled: raw?.enabled !== false,
    displayName: String(raw?.displayName || "").trim(),
    source,
    intervalMinutes: normalizeIntervalMinutes(raw?.intervalMinutes),
    mode: normalizeSubscriptionMode(kind, raw?.mode),
    createdAt: Number(raw?.createdAt) || now,
    updatedAt: Number(raw?.updatedAt) || now,
  };
}

function normalizeStateEntry(raw) {
  const seenIds = Array.isArray(raw?.seenIds)
    ? raw.seenIds
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .slice(0, MAX_SEEN_IDS)
    : [];
  return {
    lastCheckedAt: Number(raw?.lastCheckedAt) || 0,
    lastSuccessAt: Number(raw?.lastSuccessAt) || 0,
    lastError: String(raw?.lastError || ""),
    cursor: raw?.cursor || null,
    seenIds,
  };
}

function normalizeSyncState(raw) {
  const next = { subscriptions: {} };
  const source =
    raw && typeof raw === "object" && raw.subscriptions && typeof raw.subscriptions === "object"
      ? raw.subscriptions
      : {};
  for (const [key, value] of Object.entries(source)) {
    next.subscriptions[key] = normalizeStateEntry(value);
  }
  return next;
}

async function readJsonFile(filePath, fallback) {
  try {
    const raw = await fs.promises.readFile(filePath, "utf-8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function writeJsonFile(filePath, value) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, JSON.stringify(value, null, 2), "utf-8");
}

async function ensureSyncFiles() {
  const syncDir = getSyncDir();
  const subscriptionsPath = getSubscriptionsPath();
  const statePath = getStatePath();
  await fs.promises.mkdir(syncDir, { recursive: true });
  if (!fs.existsSync(subscriptionsPath)) {
    await writeJsonFile(subscriptionsPath, []);
  }
  if (!fs.existsSync(statePath)) {
    await writeJsonFile(statePath, { subscriptions: {} });
  }
}

async function loadSubscriptions() {
  await ensureSyncFiles();
  const raw = await readJsonFile(getSubscriptionsPath(), []);
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => normalizeSubscription(item))
    .filter((item) => item.source);
}

async function saveSubscriptions(subscriptions) {
  await ensureSyncFiles();
  const normalized = subscriptions.map((item) => normalizeSubscription(item));
  await writeJsonFile(getSubscriptionsPath(), normalized);
}

async function loadSyncState() {
  await ensureSyncFiles();
  const raw = await readJsonFile(getStatePath(), { subscriptions: {} });
  return normalizeSyncState(raw);
}

async function saveSyncState(state) {
  await ensureSyncFiles();
  await writeJsonFile(getStatePath(), normalizeSyncState(state));
}

function normalizeXBookmarkSyncState(raw) {
  const importedIds = Array.isArray(raw?.importedIds)
    ? raw.importedIds
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .slice(-X_BOOKMARK_SYNC_MAX_IMPORTED_IDS)
    : [];
  return {
    schemaVersion: 1,
    lastAttemptAt: Number(raw?.lastAttemptAt) || 0,
    lastSuccessAt: Number(raw?.lastSuccessAt) || 0,
    lastImportAt: Number(raw?.lastImportAt) || 0,
    lastImportedCount: Number(raw?.lastImportedCount) || 0,
    lastSyncMode: String(raw?.lastSyncMode || "").trim(),
    lastStopReason: String(raw?.lastStopReason || "").trim(),
    lastError: String(raw?.lastError || "").trim(),
    importedIds,
  };
}

async function loadXBookmarkSyncState() {
  const raw = await readJsonFile(getXBookmarkSyncStatePath(), {});
  return normalizeXBookmarkSyncState(raw);
}

async function saveXBookmarkSyncState(state) {
  await writeJsonFile(
    getXBookmarkSyncStatePath(),
    normalizeXBookmarkSyncState(state),
  );
}

function getFieldTheoryEmbeddedRootCandidates() {
  const candidates = [];
  const add = (candidate) => {
    if (!candidate || candidates.includes(candidate)) return;
    candidates.push(candidate);
  };
  if (windowScriptDir) {
    add(path.resolve(windowScriptDir, "..", "vendor", "fieldtheory-embedded"));
  }
  if (typeof __dirname === "string" && __dirname) {
    add(path.resolve(__dirname, "..", "vendor", "fieldtheory-embedded"));
    add(
      path.resolve(__dirname, "..", "Eagle-extension", "vendor", "fieldtheory-embedded"),
    );
  }
  try {
    const cwd = process.cwd();
    add(path.resolve(cwd, "vendor", "fieldtheory-embedded"));
    add(path.resolve(cwd, "Eagle-extension", "vendor", "fieldtheory-embedded"));
  } catch {}
  return candidates;
}

function resolveFieldTheoryEmbeddedRoot() {
  for (const candidate of getFieldTheoryEmbeddedRootCandidates()) {
    if (fs.existsSync(path.join(candidate, "fieldtheory.cjs"))) {
      return candidate;
    }
  }
  throw new Error("未找到内置 fieldtheory 运行时");
}

async function loadFieldTheoryRuntime() {
  if (fieldTheoryRuntimePromise) return fieldTheoryRuntimePromise;
  fieldTheoryRuntimePromise = (async () => {
    const root = resolveFieldTheoryEmbeddedRoot();
    const bundlePath = path.join(root, "fieldtheory.cjs");
    const bundle = require(bundlePath);
    if (
      typeof bundle?.syncBookmarksGraphQL !== "function" ||
      typeof bundle?.buildIndex !== "function" ||
      typeof bundle?.listBookmarks !== "function"
    ) {
      throw new Error("fieldtheory 内置运行时不完整");
    }
    return { root, ...bundle };
  })().catch((error) => {
    fieldTheoryRuntimePromise = null;
    throw error;
  });
  return fieldTheoryRuntimePromise;
}

function applyFieldTheoryEnv() {
  process.env.FT_DATA_DIR = getFieldTheoryDataDir();
  if (X_BOOKMARK_SYNC_BROWSER && !process.env.FT_BROWSER) {
    process.env.FT_BROWSER = X_BOOKMARK_SYNC_BROWSER;
  }
  if (X_BOOKMARK_SYNC_PROFILE && !process.env.FT_CHROME_PROFILE_DIRECTORY) {
    process.env.FT_CHROME_PROFILE_DIRECTORY = X_BOOKMARK_SYNC_PROFILE;
  }
  if (X_BOOKMARK_SYNC_USER_DATA_DIR && !process.env.FT_CHROME_USER_DATA_DIR) {
    process.env.FT_CHROME_USER_DATA_DIR = X_BOOKMARK_SYNC_USER_DATA_DIR;
  }
  if (
    X_BOOKMARK_SYNC_FIREFOX_PROFILE_DIR &&
    !process.env.FT_FIREFOX_PROFILE_DIR
  ) {
    process.env.FT_FIREFOX_PROFILE_DIR = X_BOOKMARK_SYNC_FIREFOX_PROFILE_DIR;
  }
}

function getFieldTheorySyncOptions() {
  applyFieldTheoryEnv();
  return {
    ...(X_BOOKMARK_SYNC_BROWSER ? { browser: X_BOOKMARK_SYNC_BROWSER } : {}),
    ...(X_BOOKMARK_SYNC_PROFILE
      ? { chromeProfileDirectory: X_BOOKMARK_SYNC_PROFILE }
      : {}),
    ...(X_BOOKMARK_SYNC_USER_DATA_DIR
      ? { chromeUserDataDir: X_BOOKMARK_SYNC_USER_DATA_DIR }
      : {}),
    ...(X_BOOKMARK_SYNC_FIREFOX_PROFILE_DIR
      ? { firefoxProfileDir: X_BOOKMARK_SYNC_FIREFOX_PROFILE_DIR }
      : {}),
  };
}

async function readJsonLinesFile(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = await fs.promises.readFile(filePath, "utf-8");
  const rows = [];
  for (const line of raw.split(/\r?\n/)) {
    const text = String(line || "").trim();
    if (!text) continue;
    try {
      rows.push(JSON.parse(text));
    } catch (error) {
      logPlugin(
        "warn",
        `[Clip] invalid jsonl line skipped: ${error?.message || error}`,
      );
    }
  }
  return rows;
}

function normalizeBookmarkText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function normalizeBlockText(value) {
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isUrlOnlyText(text) {
  const value = normalizeBookmarkText(text);
  if (!value) return false;
  const tokens = value.split(" ").filter(Boolean);
  if (!tokens.length) return false;
  return tokens.every((token) => /^(https?:\/\/|www\.)\S+$/i.test(token));
}

function formatDisplayTimestamp(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return raw;
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return raw;
  }
}

function formatXBookmarkAuthor(record) {
  const handle = String(
    record?.authorHandle || record?.author?.handle || "",
  )
    .trim()
    .replace(/^@+/, "");
  const name = String(record?.authorName || record?.author?.name || "").trim();
  if (handle) return `@${handle}`;
  return name;
}

function dedupeUrls(values) {
  const urls = Array.isArray(values) ? values : [];
  const seen = new Set();
  const next = [];
  for (const value of urls) {
    const url = String(value || "").trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    next.push(url);
  }
  return next;
}

function buildXBookmarkTitle(record) {
  const articleTitle = normalizeBookmarkText(record?.articleTitle);
  if (articleTitle && !isUrlOnlyText(articleTitle)) {
    return articleTitle.slice(0, 80);
  }

  const mainText = normalizeBookmarkText(record?.text);
  if (mainText && !isUrlOnlyText(mainText)) {
    return mainText.slice(0, 80);
  }

  const firstLink = dedupeUrls(record?.links)[0] || "";
  if (firstLink) return firstLink.slice(0, 80);

  const fallbackUrl = String(record?.url || "").trim();
  if (fallbackUrl) return fallbackUrl.slice(0, 80);

  const author = formatXBookmarkAuthor(record);
  if (author) return `${author} 的推文`;
  return `Bookmark ${String(record?.tweetId || record?.id || "").trim()}`.trim();
}

function buildXBookmarkBody(record) {
  const mainText = normalizeBlockText(record?.text);
  const articleTitle = normalizeBlockText(record?.articleTitle);
  const articleText = normalizeBlockText(record?.articleText);
  const articleBlock = [articleTitle, articleText].filter(Boolean).join("\n\n");
  if (!articleBlock) return mainText;
  if (!mainText) return articleBlock;
  if (normalizeBookmarkText(mainText) === normalizeBookmarkText(articleBlock)) {
    return mainText;
  }
  return `${mainText}\n\n${articleBlock}`.trim();
}

function collectFieldTheoryMedia(record) {
  const media = [];
  const seen = new Set();
  const push = (entry) => {
    const url = String(entry?.url || "").trim();
    if (!url || seen.has(url)) return;
    seen.add(url);
    media.push({ ...entry, url });
  };

  const mediaObjects = Array.isArray(record?.mediaObjects) ? record.mediaObjects : [];
  for (const item of mediaObjects) {
    const type = String(item?.type || "").trim().toLowerCase();
    if (type === "photo" || type === "image") {
      const url = String(asMediaUrl(item) || "").trim();
      if (url) push({ type: "image", url });
      continue;
    }
    if (
      type === "video" ||
      type === "animated_gif" ||
      type === "animatedgif"
    ) {
      const best = pickBestMp4(getVariantsFromMedia(item));
      if (best?.url) {
        push({
          type: best.contentType === "application/x-mpegURL" ? "hls" : "video",
          url: best.url,
          mime: best.contentType,
        });
      }
    }
  }

  if (!media.length) {
    const urls = Array.isArray(record?.media) ? record.media : [];
    for (const value of urls) {
      const url = String(value || "").trim();
      if (url) push({ type: "image", url });
    }
  }

  return media;
}

function pickFieldTheoryThumbnail(record, media) {
  const firstImage = (Array.isArray(media) ? media : []).find(
    (item) => item?.type === "image" && item?.url,
  );
  if (firstImage?.url) return String(firstImage.url).trim();

  const mediaObjects = Array.isArray(record?.mediaObjects) ? record.mediaObjects : [];
  for (const item of mediaObjects) {
    const type = String(item?.type || "").trim().toLowerCase();
    if (
      type === "video" ||
      type === "animated_gif" ||
      type === "animatedgif"
    ) {
      const preview = String(
        item?.previewUrl || item?.mediaUrl || item?.url || "",
      ).trim();
      if (preview) return preview;
    }
  }
  return "";
}

function buildFieldTheoryQuoteBlock(quotedTweet) {
  const url = String(quotedTweet?.url || "").trim();
  if (!url) return null;
  const handle = String(quotedTweet?.authorHandle || "")
    .trim()
    .replace(/^@+/, "");
  return {
    type: "quote",
    url,
    author: String(quotedTweet?.authorName || "").trim(),
    handle: handle ? `@${handle}` : "",
    time: formatDisplayTimestamp(quotedTweet?.postedAt),
    text: normalizeBlockText(quotedTweet?.text),
    avatarUrl: String(quotedTweet?.authorProfileImageUrl || "").trim(),
  };
}

function buildFieldTheoryBlocks(record, media) {
  const blocks = [];
  let order = 0;
  const mainText = normalizeBlockText(record?.text);
  if (mainText) {
    blocks.push({ type: "text", text: mainText, top: order, order });
    order += 1;
  }

  const articleTitle = normalizeBlockText(record?.articleTitle);
  const articleText = normalizeBlockText(record?.articleText);
  const articleBlock = [articleTitle, articleText].filter(Boolean).join("\n\n");
  if (
    articleBlock &&
    normalizeBookmarkText(articleBlock) !== normalizeBookmarkText(mainText)
  ) {
    blocks.push({ type: "text", text: articleBlock, top: order, order });
    order += 1;
  }

  const quoteBlock = buildFieldTheoryQuoteBlock(record?.quotedTweet);
  if (quoteBlock) {
    blocks.push({ ...quoteBlock, top: order, order });
    order += 1;
  }

  for (const url of dedupeUrls(record?.links)) {
    if (!url || url === record?.url) continue;
    blocks.push({ type: "link", url, top: order, order });
    order += 1;
  }

  for (const item of Array.isArray(media) ? media : []) {
    blocks.push({ ...item, top: order, order });
    order += 1;
  }

  return blocks;
}

function buildFieldTheoryBookmarkPayload(record) {
  const media = collectFieldTheoryMedia(record);
  const title = buildXBookmarkTitle(record);
  return {
    schema: "clip/pack-v1",
    sourceSite: "x",
    fetchSource: "fieldtheory-embedded",
    url: String(record?.url || "").trim(),
    postId: String(record?.tweetId || record?.id || "").trim(),
    title,
    text: buildXBookmarkBody(record),
    author: formatXBookmarkAuthor(record),
    thumbnailUrl: pickFieldTheoryThumbnail(record, media),
    fetchedAt:
      Date.parse(
        String(record?.bookmarkedAt || record?.syncedAt || record?.postedAt || ""),
      ) || Date.now(),
    media,
    blocks: buildFieldTheoryBlocks(record, media),
  };
}

function getFieldTheoryBookmarkPackDir(record) {
  const id = sanitizeIdPart(record?.tweetId || record?.id, String(Date.now()));
  return path.join(getGeneratedPackRoot(), `x-bookmark-${id}`);
}

async function writeFieldTheoryBookmarkPack(record) {
  const packDir = getFieldTheoryBookmarkPackDir(record);
  await fs.promises.mkdir(packDir, { recursive: true });
  const payload = buildFieldTheoryBookmarkPayload(record);
  const postJsonPath = path.join(packDir, "post.json");
  await fs.promises.writeFile(
    postJsonPath,
    JSON.stringify(payload, null, 2),
    "utf-8",
  );
  return { packDir, postJsonPath, payload };
}

async function loadFieldTheoryTimelineMap(fieldTheory, totalRecords) {
  const limit = Number(totalRecords) || 0;
  if (!limit) return new Map();
  const details = new Map();
  const batchSize = 500;
  for (let offset = 0; offset < limit; offset += batchSize) {
    const batch = await fieldTheory.listBookmarks({
      limit: Math.min(batchSize, limit - offset),
      offset,
      sort: "desc",
    });
    if (!Array.isArray(batch) || !batch.length) break;
    for (const entry of batch) {
      const id = String(entry?.id || "").trim();
      if (id) details.set(id, entry);
    }
    if (batch.length < batchSize) break;
  }
  return details;
}

function mergeFieldTheoryBookmarkRecord(record, detail) {
  const next =
    record && typeof record === "object" ? { ...record } : {};
  if (!detail || typeof detail !== "object") return next;
  if (String(detail?.text || "").trim()) {
    const currentText = String(next.text || "");
    const incomingText = String(detail.text || "");
    if (incomingText.length >= currentText.length) next.text = incomingText;
  }
  if (!next.authorHandle && detail?.authorHandle) {
    next.authorHandle = detail.authorHandle;
  }
  if (!next.authorName && detail?.authorName) {
    next.authorName = detail.authorName;
  }
  if (!next.authorProfileImageUrl && detail?.authorProfileImageUrl) {
    next.authorProfileImageUrl = detail.authorProfileImageUrl;
  }
  if (!Array.isArray(next.links) || !next.links.length) {
    next.links = Array.isArray(detail?.links) ? detail.links : [];
  }
  if (!next.articleTitle && detail?.articleTitle) {
    next.articleTitle = detail.articleTitle;
  }
  if (!next.articleText && detail?.articleText) {
    next.articleText = detail.articleText;
  }
  if (!next.articleSite && detail?.articleSite) {
    next.articleSite = detail.articleSite;
  }
  if (!next.quotedTweet && detail?.quotedTweet) {
    next.quotedTweet = detail.quotedTweet;
  }
  return next;
}

async function loadFieldTheoryImportRecords(fieldTheory) {
  const rawRecords = await readJsonLinesFile(getFieldTheoryCachePath());
  if (!rawRecords.length) return [];
  let detailMap = new Map();
  try {
    detailMap = await loadFieldTheoryTimelineMap(fieldTheory, rawRecords.length);
  } catch (error) {
    logPlugin(
      "warn",
      `[Clip] fieldtheory listBookmarks failed: ${error?.message || error}`,
    );
  }
  return rawRecords.map((record) =>
    mergeFieldTheoryBookmarkRecord(
      record,
      detailMap.get(String(record?.id || "").trim()),
    ),
  );
}

function getFieldTheorySyncModeLabel(mode) {
  if (mode === "bootstrap") return "首次全量同步";
  if (mode === "continue") return "历史补全";
  return "增量同步";
}

function getFieldTheorySyncWorkerPath() {
  return path.join(windowScriptDir, "fieldtheory-sync-worker.cjs");
}

function resolveNodeBinary() {
  if (cachedNodeBinary !== null) return cachedNodeBinary;

  const candidates = [];
  const envBinary = String(process.env.CLIP_NODE_BINARY || "").trim();
  if (envBinary) candidates.push(envBinary);

  if (String(process.execPath || "").toLowerCase().includes("node")) {
    candidates.push(process.execPath);
  }

  candidates.push("node", "/opt/homebrew/bin/node", "/usr/local/bin/node");

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const result = childProcess.spawnSync(candidate, ["-v"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (!result.error && result.status === 0 && /^v\d+\./.test(result.stdout || "")) {
        cachedNodeBinary = candidate;
        return cachedNodeBinary;
      }
    } catch {}
  }

  cachedNodeBinary = "";
  return cachedNodeBinary;
}

async function runFieldTheorySyncInWorker() {
  const runtime = await loadFieldTheoryRuntime();
  const workerPath = getFieldTheorySyncWorkerPath();
  const nodeBinary = resolveNodeBinary();
  if (!nodeBinary) {
    throw new Error("未找到可用的 node 可执行文件，无法运行 X 书签同步");
  }

  return await new Promise((resolve, reject) => {
    let settled = false;
    let stdoutBuffer = "";
    let stderrBuffer = "";
    const payloadPath = path.join(
      os.tmpdir(),
      `clip-fieldtheory-sync-${Date.now()}-${Math.random().toString(36).slice(2)}.json`,
    );
    const payload = {
      runtimeRoot: runtime.root,
      dataDir: getFieldTheoryDataDir(),
      cachePath: getFieldTheoryCachePath(),
      metaPath: getFieldTheoryMetaPath(),
      backfillStatePath: getFieldTheoryBackfillStatePath(),
      syncOptions: getFieldTheorySyncOptions(),
      enableGaps: X_BOOKMARK_SYNC_ENABLE_GAPS,
      limits: {
        incrementalPages: X_BOOKMARK_SYNC_MAX_PAGES_INCREMENTAL,
        bootstrapPages: X_BOOKMARK_SYNC_MAX_PAGES_BOOTSTRAP,
        continuePages: X_BOOKMARK_SYNC_MAX_PAGES_CONTINUE,
        incrementalMinutes: X_BOOKMARK_SYNC_MAX_MINUTES_INCREMENTAL,
        bootstrapMinutes: X_BOOKMARK_SYNC_MAX_MINUTES_BOOTSTRAP,
        continueMinutes: X_BOOKMARK_SYNC_MAX_MINUTES_CONTINUE,
      },
    };

    const cleanup = () => {
      try {
        fs.unlinkSync(payloadPath);
      } catch {}
    };

    fs.writeFileSync(payloadPath, JSON.stringify(payload), "utf-8");

    const worker = childProcess.spawn(nodeBinary, [workerPath, payloadPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    const handleMessage = (message) => {
      if (!message || typeof message !== "object") return;
      if (message.type === "progress") {
        const mode = String(message.phase || "");
        const progress = message.progress || {};
        const suffix =
          progress?.running && progress?.stopReason
            ? `，${progress.stopReason}`
            : "";
        setStatus(
          ui.status,
          `X 书签${getFieldTheorySyncModeLabel(mode)}：第 ${progress?.page || 0} 页，新增 ${progress?.newAdded || 0} 条${suffix}`,
          "",
        );
        return;
      }
      if (message.type === "gaps-progress") {
        const progress = message.progress || {};
        setStatus(
          ui.status,
          `X 书签补抓中：${progress?.done || 0}/${progress?.total || 0}`,
          "",
        );
        return;
      }
      if (message.type === "result") {
        settled = true;
        cleanup();
        resolve(message.result || {});
        return;
      }
      if (message.type === "error") {
        settled = true;
        cleanup();
        reject(new Error(message.message || "fieldtheory worker failed"));
      }
    };

    worker.stdout?.setEncoding("utf8");
    worker.stdout?.on("data", (chunk) => {
      stdoutBuffer += String(chunk || "");
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || "";
      for (const line of lines) {
        const text = String(line || "").trim();
        if (!text) continue;
        try {
          handleMessage(JSON.parse(text));
        } catch {}
      }
    });

    worker.stderr?.setEncoding("utf8");
    worker.stderr?.on("data", (chunk) => {
      stderrBuffer += String(chunk || "");
    });

    worker.on("error", (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });

    worker.on("exit", (code) => {
      if (settled) return;
      cleanup();
      if (code === 0) {
        settled = true;
        resolve({});
        return;
      }
      settled = true;
      reject(
        new Error(
          stderrBuffer.trim() ||
            `fieldtheory worker exited with code ${code}`,
        ),
      );
    });
  });
}

async function importFieldTheoryBookmarks(records, xState) {
  const importedIds = new Set(
    Array.isArray(xState?.importedIds) ? xState.importedIds : [],
  );
  const pending = records
    .filter((record) => {
      const id = String(record?.id || "").trim();
      return id && !importedIds.has(id);
    })
    .reverse();

  let imported = 0;
  let failed = 0;

  for (let index = 0; index < pending.length; index += 1) {
    const record = pending[index];
    const id = String(record?.id || "").trim();
    try {
      setStatus(
        ui.status,
        `正在导入 X 书签 ${index + 1}/${pending.length}...`,
        "",
      );
      const { packDir, postJsonPath } = await writeFieldTheoryBookmarkPack(record);
      await importPack(packDir, postJsonPath);
      importedIds.add(id);
      imported += 1;
    } catch (error) {
      failed += 1;
      logPlugin(
        "error",
        `[Clip] x bookmark import failed (${id}): ${error?.stack || error?.message || error}`,
      );
    }
  }

  return {
    imported,
    failed,
    importedIds: Array.from(importedIds).slice(-X_BOOKMARK_SYNC_MAX_IMPORTED_IDS),
  };
}

async function runFieldTheoryBookmarkSync(xState) {
  await fs.promises.mkdir(getFieldTheoryDataDir(), { recursive: true });
  const workerSummary = await runFieldTheorySyncInWorker();
  const fieldTheory = await loadFieldTheoryRuntime();
  const hadCache = Boolean(workerSummary?.hadCache);
  const summaries = Array.isArray(workerSummary?.summaries)
    ? workerSummary.summaries
    : [];
  const gapSummary = workerSummary?.gapSummary || null;

  const records = await loadFieldTheoryImportRecords(fieldTheory);
  const importSummary = await importFieldTheoryBookmarks(records, xState);
  const lastSummary = summaries[summaries.length - 1] || {};

  return {
    syncMode: hadCache ? "incremental" : "bootstrap",
    stopReason: String(lastSummary?.stopReason || ""),
    syncedAdded: summaries.reduce(
      (total, item) => total + (Number(item?.added) || 0),
      0,
    ),
    totalBookmarks: Number(lastSummary?.totalBookmarks) || records.length,
    imported: importSummary.imported,
    failedImports: importSummary.failed,
    importedIds: importSummary.importedIds,
    gapSummary,
  };
}

async function syncDueXBookmarks({ force = false, reason = "scheduled" } = {}) {
  if (!X_BOOKMARK_SYNC_ENABLED || isSyncingXBookmarks) return null;

  const xState = await loadXBookmarkSyncState();
  const intervalMs = X_BOOKMARK_SYNC_INTERVAL_MINUTES * 60 * 1000;
  const now = Date.now();
  if (!force && xState.lastAttemptAt && now - xState.lastAttemptAt < intervalMs) {
    return null;
  }

  isSyncingXBookmarks = true;
  xState.lastAttemptAt = now;
  xState.lastError = "";
  await saveXBookmarkSyncState(xState);
  setStatus(
    ui.status,
    reason === "startup" ? "启动后正在同步 X 书签..." : "正在定时同步 X 书签...",
    "",
  );

  try {
    const result = await runFieldTheoryBookmarkSync(xState);
    xState.importedIds = result.importedIds;
    xState.lastSuccessAt = Date.now();
    xState.lastSyncMode = result.syncMode;
    xState.lastStopReason = result.stopReason;
    xState.lastImportedCount = result.imported;
    if (result.imported > 0) {
      xState.lastImportAt = Date.now();
    }
    xState.lastError =
      result.failedImports > 0 ? `有 ${result.failedImports} 条导入失败` : "";
    await saveXBookmarkSyncState(xState);

    const importedHint =
      result.imported > 0 ? `，已导入 ${result.imported} 条` : "，无新增导入";
    const failedHint =
      result.failedImports > 0 ? `，失败 ${result.failedImports} 条` : "";
    setStatus(
      ui.status,
      `X 书签同步完成：同步新增 ${result.syncedAdded} 条${importedHint}${failedHint}`,
      result.failedImports > 0 ? "err" : "ok",
    );
    return result;
  } catch (error) {
    const message = error?.message || String(error);
    xState.lastError = message;
    await saveXBookmarkSyncState(xState);
    setStatus(ui.status, `X 书签同步失败：${message}`, "err");
    logPlugin("error", `[Clip] x bookmark sync failed: ${message}`);
    logPlugin("error", error?.stack || message);
    return null;
  } finally {
    isSyncingXBookmarks = false;
  }
}

function startXBookmarkScheduler() {
  if (!X_BOOKMARK_SYNC_ENABLED || xBookmarkSchedulerTimer) return;
  xBookmarkSchedulerTimer = setInterval(() => {
    void syncDueXBookmarks({ force: false, reason: "scheduled" });
  }, X_BOOKMARK_SYNC_TICK_MS);
}

function syncModeOptions() {
  if (!ui.subKind || !ui.subMode) return;
  if (ui.subMode) ui.subMode.value = "native";
}

function resetSubscriptionForm() {
  currentSubscriptionEditId = "";
  if (ui.subKind) ui.subKind.value = "rss";
  if (ui.subMode) ui.subMode.value = "native";
  if (ui.subName) ui.subName.value = "";
  if (ui.subSource) ui.subSource.value = "";
  if (ui.subInterval) ui.subInterval.value = "30";
  if (ui.subEnabled) ui.subEnabled.checked = true;
  syncModeOptions();
}

async function loadSubscriptionIntoForm(id) {
  const subscriptions = await loadSubscriptions();
  const item = subscriptions.find((entry) => entry.id === id);
  if (!item) return;
  currentSubscriptionEditId = item.id;
  if (ui.subKind) ui.subKind.value = item.kind;
  syncModeOptions();
  if (ui.subMode) ui.subMode.value = item.mode;
  if (ui.subName) ui.subName.value = item.displayName || "";
  if (ui.subSource) ui.subSource.value = item.source || "";
  if (ui.subInterval) ui.subInterval.value = String(item.intervalMinutes || 30);
  if (ui.subEnabled) ui.subEnabled.checked = item.enabled !== false;
}

async function saveSubscriptionFromForm() {
  const requestedKind = normalizeSubscriptionKind(ui.subKind?.value);
  const next = normalizeSubscription({
    id: currentSubscriptionEditId || makeSubscriptionId(),
    kind: requestedKind,
    enabled: ui.subEnabled?.checked !== false,
    displayName: ui.subName?.value,
    source: ui.subSource?.value,
    intervalMinutes: ui.subInterval?.value,
    mode: ui.subMode?.value,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  if (!next.source) {
    setStatus(ui.status, "订阅源不能为空", "err");
    return;
  }

  const subscriptions = await loadSubscriptions();
  const existingIndex = subscriptions.findIndex((item) => item.id === next.id);
  if (existingIndex >= 0) {
    next.createdAt = subscriptions[existingIndex].createdAt;
    subscriptions[existingIndex] = { ...subscriptions[existingIndex], ...next, updatedAt: Date.now() };
  } else {
    subscriptions.unshift(next);
  }
  await saveSubscriptions(subscriptions);
  resetSubscriptionForm();
  await refreshSubscriptionList();
  const autoKindHint =
    requestedKind !== next.kind
      ? `（已自动识别为 ${next.kind}）`
      : "";
  setStatus(
    ui.status,
    `已保存订阅：${next.displayName || next.source}${autoKindHint}`,
    "ok",
  );
}

async function deleteSubscription(id) {
  const subscriptions = await loadSubscriptions();
  const next = subscriptions.filter((item) => item.id !== id);
  await saveSubscriptions(next);
  const state = await loadSyncState();
  delete state.subscriptions[id];
  await saveSyncState(state);
  if (currentSubscriptionEditId === id) resetSubscriptionForm();
  await refreshSubscriptionList();
  setStatus(ui.status, "已删除订阅", "ok");
}

async function toggleSubscription(id) {
  const subscriptions = await loadSubscriptions();
  const next = subscriptions.map((item) =>
    item.id === id ? { ...item, enabled: !item.enabled, updatedAt: Date.now() } : item,
  );
  await saveSubscriptions(next);
  await refreshSubscriptionList();
}

async function runSubscriptionNow(id) {
  const subscriptions = await loadSubscriptions();
  const item = subscriptions.find((entry) => entry.id === id);
  if (!item) return;
  await syncDueSubscriptions({ forceAll: true, onlyIds: [id] });
}

function formatTimestamp(ts) {
  const value = Number(ts) || 0;
  if (!value) return "尚未执行";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return "尚未执行";
  }
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function refreshSubscriptionList() {
  if (!ui.subscriptions || !ui.subscriptionsEmpty) return;
  const subscriptions = await loadSubscriptions();
  const state = await loadSyncState();
  ui.subscriptions.innerHTML = "";
  ui.subscriptionsEmpty.style.display = subscriptions.length ? "none" : "";
  for (const item of subscriptions) {
    const itemState = normalizeStateEntry(state.subscriptions[item.id]);
    const badgeClass = item.enabled ? "pill ok" : "pill";
    const runnerHint = "由 Eagle 插件执行";
    const wrapper = document.createElement("div");
    wrapper.className = "sub-item";
    wrapper.innerHTML = `
      <div class="sub-head">
        <div>
          <div class="sub-title">${escapeHtml(item.displayName || item.source)}</div>
          <div class="sub-meta">${escapeHtml(item.kind)} · ${escapeHtml(item.mode)} · ${escapeHtml(runnerHint)}</div>
        </div>
        <span class="${badgeClass}">${item.enabled ? "Enabled" : "Paused"}</span>
      </div>
      <div class="sub-meta">
        Source: ${escapeHtml(item.source)}<br />
        Interval: ${escapeHtml(String(item.intervalMinutes))} min<br />
        Last success: ${escapeHtml(formatTimestamp(itemState.lastSuccessAt))}
        ${itemState.lastError ? `<br />Last error: ${escapeHtml(itemState.lastError)}` : ""}
      </div>
      <div class="sub-actions">
        <button data-action="edit" data-id="${escapeHtml(item.id)}">编辑</button>
        <button data-action="run" data-id="${escapeHtml(item.id)}">立即执行</button>
        <button data-action="toggle" data-id="${escapeHtml(item.id)}">${item.enabled ? "暂停" : "启用"}</button>
        <button data-action="delete" data-id="${escapeHtml(item.id)}">删除</button>
      </div>
    `;
    ui.subscriptions.appendChild(wrapper);
  }
}

function htmlToText(html) {
  const value = String(html || "").trim();
  if (!value) return "";
  const div = document.createElement("div");
  div.innerHTML = value;
  return String(div.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
}

function firstImageFromHtml(html) {
  const value = String(html || "");
  if (!value) return "";
  const match = value.match(/<img[^>]+src=["']([^"']+)["']/i);
  return match?.[1] ? match[1].trim() : "";
}

function toAbsoluteUrl(target, base) {
  try {
    return new URL(String(target || ""), String(base || "")).toString();
  } catch {
    return String(target || "").trim();
  }
}

function getElementName(node) {
  return String(node?.localName || node?.nodeName || "")
    .replace(/^.*:/, "")
    .toLowerCase();
}

function getDescendants(root, names) {
  const wanted = new Set(names.map((name) => String(name || "").toLowerCase()));
  return Array.from(root?.getElementsByTagName?.("*") || []).filter((node) =>
    wanted.has(getElementName(node)),
  );
}

function getFirstDescendantText(root, names) {
  for (const node of getDescendants(root, names)) {
    const text = String(node.textContent || "").trim();
    if (text) return text;
  }
  return "";
}

function getFirstDescendantAttr(root, names, attrNames) {
  const attrs = Array.isArray(attrNames) ? attrNames : [attrNames];
  for (const node of getDescendants(root, names)) {
    for (const attr of attrs) {
      const value = String(node.getAttribute?.(attr) || "").trim();
      if (value) return value;
    }
  }
  return "";
}

function extractFeedEntries(xmlText, feedUrl) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(xmlText || ""), "application/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error("Feed XML 解析失败");
  }

  const channelTitle = getFirstDescendantText(doc, ["title"]);
  const entryNodes = Array.from(doc.getElementsByTagName("entry"));
  const itemNodes = Array.from(doc.getElementsByTagName("item"));
  const nodes = entryNodes.length ? entryNodes : itemNodes;

  const entries = nodes.map((node) => {
    const rawHtml =
      getFirstDescendantText(node, ["encoded", "description", "summary", "content"]) || "";
    const linkNode = Array.from(node.getElementsByTagName("link")).find((item) => {
      const href = String(item.getAttribute?.("href") || "").trim();
      const text = String(item.textContent || "").trim();
      return href || text;
    });
    const link =
      toAbsoluteUrl(
        String(linkNode?.getAttribute?.("href") || "").trim() ||
          String(linkNode?.textContent || "").trim(),
        feedUrl,
      ) || "";
    const enclosure = Array.from(node.getElementsByTagName("*")).find((item) => {
      const name = getElementName(item);
      const type = String(item.getAttribute?.("type") || "").toLowerCase();
      return (
        (name === "enclosure" || name === "content") &&
        type.includes("audio")
      );
    });
    const enclosureUrl = enclosure
      ? toAbsoluteUrl(
          enclosure.getAttribute?.("url") ||
            enclosure.getAttribute?.("href") ||
            "",
          feedUrl,
        )
      : "";
    const thumbnail =
      toAbsoluteUrl(
        getFirstDescendantAttr(node, ["thumbnail", "image"], ["url", "href"]),
        feedUrl,
      ) ||
      firstImageFromHtml(rawHtml);
    const videoId =
      getFirstDescendantText(node, ["videoid"]) || extractYouTubeVideoId(link);
    const title = getFirstDescendantText(node, ["title"]);
    const author =
      getFirstDescendantText(node, ["author", "creator", "name"]) ||
      getFirstDescendantText(doc, ["author"]);
    const publishedAt =
      getFirstDescendantText(node, ["published", "updated", "pubdate"]) || "";
    const guid = getFirstDescendantText(node, ["guid", "id"]);
    const text = htmlToText(rawHtml);
    const externalId =
      String(videoId || guid || link || `${title}-${publishedAt}`).trim();
    const publishedTs = Date.parse(publishedAt || "") || 0;
    return {
      title,
      author,
      url: link,
      thumbnail,
      text,
      html: rawHtml,
      audioUrl: enclosureUrl,
      publishedAt,
      publishedTs,
      guid,
      videoId,
      externalId,
    };
  });

  entries.sort((a, b) => (b.publishedTs || 0) - (a.publishedTs || 0));
  return {
    title: channelTitle,
    entries: entries.filter((item) => item.externalId && (item.url || item.audioUrl || item.videoId)),
  };
}

function looksLikeFeedUrl(value) {
  const input = String(value || "").trim().toLowerCase();
  return /(^https?:\/\/.+(rss|atom|feed|xml))|(\.xml$)/.test(input);
}

async function resolveDiscoveredFeedUrl(source) {
  const html = await fetchText(source);
  const linkMatches = Array.from(
    html.matchAll(
      /<link[^>]+rel=["'][^"']*alternate[^"']*["'][^>]+type=["'](?:application\/rss\+xml|application\/atom\+xml|application\/xml|text\/xml)["'][^>]+href=["']([^"']+)["']/gi,
    ),
  );
  for (const match of linkMatches) {
    const candidate = toAbsoluteUrl(match[1], source);
    if (candidate) return candidate;
  }
  throw new Error("未发现 feed 链接");
}

async function resolvePodcastFeedUrl(source) {
  const input = String(source || "").trim();
  if (!input) throw new Error("播客订阅源为空");
  if (/^https?:\/\//i.test(input)) {
    if (looksLikeFeedUrl(input)) return input;
    return await resolveDiscoveredFeedUrl(input);
  }
  const endpoint = `https://itunes.apple.com/search?entity=podcast&limit=1&term=${encodeURIComponent(input)}`;
  const result = await fetchJson(endpoint);
  const feedUrl = String(result?.results?.[0]?.feedUrl || "").trim();
  if (!feedUrl) throw new Error("未找到播客 feed");
  return feedUrl;
}

async function resolveYouTubeFeedUrl(source) {
  const raw = String(source || "").trim();
  if (!raw) throw new Error("YouTube 订阅源为空");
  if (/feeds\/videos\.xml\?channel_id=/i.test(raw)) return raw;

  let channelId = "";
  const direct = raw.match(/(?:channel\/|channel_id=)(UC[\w-]+)/i);
  if (direct?.[1]) {
    channelId = direct[1];
  } else {
    let target = raw;
    if (!/^https?:\/\//i.test(target)) {
      if (target.startsWith("@")) {
        target = `https://www.youtube.com/${target}/videos`;
      } else if (/^UC[\w-]+$/i.test(target)) {
        channelId = target;
      } else {
        target = `https://www.youtube.com/@${target}/videos`;
      }
    }
    if (!channelId) {
      const html = await fetchText(target);
      channelId =
        html.match(/"channelId":"(UC[\w-]+)"/)?.[1] ||
        html.match(/channelId=([A-Za-z0-9_-]+)/)?.[1] ||
        html.match(/<meta itemprop="channelId" content="([^"]+)"/i)?.[1] ||
        html.match(
          /<link[^>]+rel=["']canonical["'][^>]+href=["']https:\/\/www\.youtube\.com\/channel\/(UC[\w-]+)["']/i,
        )?.[1] ||
        html.match(
          /<meta[^>]+property=["']og:url["'][^>]+content=["']https:\/\/www\.youtube\.com\/channel\/(UC[\w-]+)["']/i,
        )?.[1] ||
        html.match(/"externalId":"(UC[\w-]+)"/)?.[1] ||
        html.match(/"browseId":"(UC[\w-]+)"/)?.[1] ||
        "";
    }
  }

  if (!channelId) throw new Error("无法解析 YouTube channelId");
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
}

async function resolveFeedUrlForSubscription(subscription) {
  if (subscription.kind === "youtube") {
    return await resolveYouTubeFeedUrl(subscription.source);
  }
  if (subscription.kind === "podcast") {
    return await resolvePodcastFeedUrl(subscription.source);
  }
  const source = String(subscription.source || "").trim();
  if (!source) throw new Error("订阅源为空");
  if (looksLikeFeedUrl(source)) return source;
  if (/^https?:\/\//i.test(source)) {
    return await resolveDiscoveredFeedUrl(source);
  }
  throw new Error("RSS 订阅源必须是 feed URL 或网页 URL");
}

function isNativeSubscription(subscription) {
  return (
    subscription.kind === "rss" ||
    subscription.kind === "podcast" ||
    subscription.kind === "youtube"
  );
}

function makeGeneratedPackId(subscription, entry) {
  const prefix = sanitizeIdPart(subscription.kind, "feed");
  const externalId = sanitizeIdPart(
    entry.videoId || entry.guid || entry.externalId,
    String(Date.now()),
  );
  return `${prefix}-${externalId}`;
}

function getGeneratedPackIdForKind(kind, entry) {
  const prefix = sanitizeIdPart(kind, "feed");
  const externalId = sanitizeIdPart(
    entry.videoId || entry.guid || entry.externalId,
    String(Date.now()),
  );
  return `${prefix}-${externalId}`;
}

function getGeneratedPackDirCandidates(sourceKind, entry) {
  const kinds = [String(sourceKind || "").trim() || "rss"];
  if (!kinds.includes("rss")) kinds.push("rss");
  return kinds.map((kind) =>
    path.join(getGeneratedPackRoot(), getGeneratedPackIdForKind(kind, entry)),
  );
}

async function hasYtDlp() {
  if (cachedHasYtDlp !== null) return cachedHasYtDlp;
  try {
    const result = childProcess.spawnSync("yt-dlp", ["--version"], {
      encoding: "utf-8",
      timeout: 3000,
    });
    cachedHasYtDlp = result.status === 0;
  } catch {
    cachedHasYtDlp = false;
  }
  return cachedHasYtDlp;
}

async function getYouTubeEnrichment(videoUrl) {
  if (!(await hasYtDlp())) return null;
  try {
    const result = childProcess.spawnSync(
      "yt-dlp",
      ["--dump-single-json", "--skip-download", "--no-warnings", videoUrl],
      {
        encoding: "utf-8",
        timeout: 15000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    if (result.status !== 0 || !result.stdout) return null;
    const json = JSON.parse(result.stdout);
    return {
      description: String(json?.description || "").trim(),
      duration: Number(json?.duration) || 0,
      uploader: String(json?.uploader || "").trim(),
      channel: String(json?.channel || "").trim(),
      subtitles: Object.keys(json?.subtitles || {}),
      automaticCaptions: Object.keys(json?.automatic_captions || {}),
      thumbnail: String(json?.thumbnail || "").trim(),
      webpageUrl: String(json?.webpage_url || videoUrl).trim(),
    };
  } catch {
    return null;
  }
}

function makeYouTubeWatchUrl(entry) {
  const directUrl = String(entry?.url || "").trim();
  const videoId =
    String(entry?.videoId || "").trim() || extractYouTubeVideoId(directUrl);
  if (videoId) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  }
  return directUrl;
}

async function buildGeneratedPack(subscription, entry, sourceKind = subscription.kind) {
  const basePayload = {
    schema: "clip/pack-v1",
    url: entry.url || "",
    postId: sanitizeIdPart(entry.videoId || entry.guid || entry.externalId, String(Date.now())),
    title: entry.title || subscription.displayName || entry.url || "Clip",
    text: entry.text || "",
    author: entry.author || "",
    sourceSite: sourceKind,
    thumbnailUrl: entry.thumbnail || "",
    fetchedAt: Date.now(),
    media: [],
    blocks: [],
    subscriptionId: subscription.id,
    sourceKind,
    externalId: entry.externalId,
  };

  if (sourceKind === "podcast" && entry.audioUrl) {
    basePayload.media.push({ type: "audio", url: entry.audioUrl });
    basePayload.blocks.push({ type: "audio", url: entry.audioUrl });
  } else if (sourceKind === "youtube") {
    const videoUrl = makeYouTubeWatchUrl(entry);
    const videoId = entry.videoId || extractYouTubeVideoId(videoUrl);
    basePayload.blocks.push({
      type: "embed",
      provider: "youtube",
      url: videoId
        ? `https://www.youtube.com/embed/${encodeURIComponent(videoId)}`
        : videoUrl,
      videoUrl,
      videoId,
    });
    const enrichment = await getYouTubeEnrichment(videoUrl);
    if (enrichment) {
      basePayload.enrichment = { youtube: enrichment };
      if (enrichment.description && !basePayload.text) {
        basePayload.text = enrichment.description;
      }
      if (enrichment.thumbnail && !basePayload.thumbnailUrl) {
        basePayload.thumbnailUrl = enrichment.thumbnail;
      }
      if (enrichment.channel && !basePayload.author) {
        basePayload.author = enrichment.channel;
      }
    }
  } else if (entry.html) {
    basePayload.blocks.push({ type: "html", html: entry.html });
  } else if (entry.text) {
    basePayload.blocks.push({ type: "text", text: entry.text });
  }

  return basePayload;
}

async function writeGeneratedPack(subscription, entry, sourceKind = subscription.kind) {
  const candidates = getGeneratedPackDirCandidates(sourceKind, entry);
  const existingDir = candidates.find((dir) => fs.existsSync(dir));
  const packDir =
    existingDir ||
    path.join(getGeneratedPackRoot(), getGeneratedPackIdForKind(sourceKind, entry));
  await fs.promises.mkdir(packDir, { recursive: true });
  const payload = await buildGeneratedPack(subscription, entry, sourceKind);
  await fs.promises.writeFile(
    path.join(packDir, "post.json"),
    JSON.stringify(payload, null, 2),
    "utf-8",
  );
  return packDir;
}

async function repairGeneratedPackIfNeeded(
  subscription,
  entry,
  sourceKind = subscription.kind,
) {
  if (sourceKind !== "youtube") return false;
  for (const dir of getGeneratedPackDirCandidates(sourceKind, entry)) {
    const postJsonPath = path.join(dir, "post.json");
    if (!fs.existsSync(postJsonPath)) continue;
    try {
      const raw = await fs.promises.readFile(postJsonPath, "utf-8");
      const pack = JSON.parse(raw);
      const hasYoutubeEmbed = Array.isArray(pack?.blocks)
        ? pack.blocks.some(
            (block) =>
              block?.type === "embed" &&
              String(block?.provider || "").toLowerCase() === "youtube" &&
              (block?.url || block?.videoUrl || block?.videoId),
          )
        : false;
      if (
        pack?.sourceKind === "youtube" &&
        pack?.sourceSite === "youtube" &&
        hasYoutubeEmbed
      ) {
        return false;
      }
    } catch {}
    await writeGeneratedPack(subscription, entry, sourceKind);
    await importPack(dir, postJsonPath);
    return true;
  }
  return false;
}

function shouldRunSubscription(subscription, stateEntry, now, forceAll, onlyIds) {
  if (!subscription.enabled) return false;
  if (onlyIds?.length && !onlyIds.includes(subscription.id)) return false;
  if (!isNativeSubscription(subscription)) return false;
  if (forceAll) return true;
  const lastCheckedAt = Number(stateEntry?.lastCheckedAt) || 0;
  const dueAt = lastCheckedAt + subscription.intervalMinutes * 60 * 1000;
  return now >= dueAt;
}

function getSyncItemsPerRunLimit(sourceKind, stateEntry) {
  const kind = String(sourceKind || "").trim().toLowerCase();
  const seenCount = Array.isArray(stateEntry?.seenIds) ? stateEntry.seenIds.length : 0;
  const hasSuccessfulSync = Number(stateEntry?.lastSuccessAt) > 0;
  const isInitialSync = !hasSuccessfulSync && seenCount === 0;
  if (isInitialSync && (kind === "rss" || kind === "youtube" || kind === "podcast")) {
    return INITIAL_SYNC_ITEMS_PER_RUN;
  }
  return MAX_SYNC_ITEMS_PER_RUN;
}

async function syncNativeSubscription(subscription, currentState) {
  const nextState = normalizeStateEntry(currentState);
  nextState.lastCheckedAt = Date.now();
  const sourceKind = inferSubscriptionKind(subscription.kind, subscription.source);

  try {
    const feedUrl = await resolveFeedUrlForSubscription(subscription);
    const xml = await fetchText(feedUrl);
    const parsed = extractFeedEntries(xml, feedUrl);
    let createdCount = 0;
    let repairedCount = 0;
    const seen = new Set(nextState.seenIds || []);
    const syncLimit = getSyncItemsPerRunLimit(sourceKind, currentState);
    for (const entry of parsed.entries.slice(0, syncLimit)) {
      if (seen.has(entry.externalId)) {
        if (
          await repairGeneratedPackIfNeeded(
            subscription,
            entry,
            sourceKind,
          )
        ) {
          repairedCount += 1;
        }
        continue;
      }
      const packDir = await writeGeneratedPack(subscription, entry, sourceKind);
      await importPack(packDir, path.join(packDir, "post.json"));
      seen.add(entry.externalId);
      createdCount += 1;
    }
    nextState.seenIds = Array.from(seen).slice(0, MAX_SEEN_IDS);
    nextState.lastSuccessAt = Date.now();
    nextState.lastError = "";
    nextState.cursor = {
      resolvedSource: feedUrl,
      latestExternalId: parsed.entries[0]?.externalId || nextState.cursor?.latestExternalId || "",
      feedTitle: parsed.title || "",
      sourceKind,
    };
    return { nextState, createdCount, repairedCount };
  } catch (error) {
    nextState.lastError = error?.message || String(error);
    return { nextState, createdCount: 0, repairedCount: 0 };
  }
}

async function syncDueSubscriptions({ forceAll = false, onlyIds = null } = {}) {
  if (!ENABLE_SUBSCRIPTION_CENTER) return;
  if (isSyncingSubscriptions) return;
  isSyncingSubscriptions = true;
  try {
    await ensureSyncFiles();
    const subscriptions = await loadSubscriptions();
    const state = await loadSyncState();
    const now = Date.now();
    let createdCount = 0;
    let repairedCount = 0;

    for (const subscription of subscriptions) {
      const currentState = normalizeStateEntry(state.subscriptions[subscription.id]);
      if (!shouldRunSubscription(subscription, currentState, now, forceAll, onlyIds)) {
        continue;
      }
      const result = await syncNativeSubscription(subscription, currentState);
      state.subscriptions[subscription.id] = result.nextState;
      createdCount += result.createdCount;
      repairedCount += result.repairedCount;
    }

    await saveSyncState(state);
    await refreshSubscriptionList();
    if (forceAll || createdCount > 0 || repairedCount > 0) {
      const summary = [];
      if (createdCount > 0) summary.push(`新增 ${createdCount} 条`);
      if (repairedCount > 0) summary.push(`修复 ${repairedCount} 条`);
      setStatus(
        ui.status,
        summary.length
          ? `订阅检查完成，${summary.join("，")}`
          : "订阅检查完成，没有新内容",
        "ok",
      );
    }
  } catch (error) {
    setStatus(ui.status, `订阅检查失败：${error?.message || error}`, "err");
  } finally {
    isSyncingSubscriptions = false;
  }
}
