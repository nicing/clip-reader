const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const acorn = require("acorn");

const root = path.resolve(__dirname, "..");
const checkFonts = !process.argv.includes("--skip-font-check");
const plugin = path.resolve(root, "vendor/clip/Eagle-extension");
const output = path.join(root, "generated");
const readerFonts = require("../src/fonts.json");
fs.mkdirSync(path.join(output, "viewer"), { recursive: true });
for (const name of ["_locales", "lib"]) {
  fs.cpSync(path.join(plugin, name), path.join(output, name), { recursive: true });
}
for (const [locale, label] of Object.entries({ zh_CN: "对照翻译", zh_TW: "對照翻譯", en: null })) {
  const filename = path.join(output, "_locales", `${locale}.json`);
  const messages = JSON.parse(fs.readFileSync(filename, "utf8"));
  if (label) messages.viewer.translate.immersive = label;
  if (locale === "en") messages.viewer.typography.width = "Side margins";
  fs.writeFileSync(filename, JSON.stringify(messages, null, 2) + "\n");
}
for (const name of ["icon-assets.js", "hls.min.js"]) {
  fs.copyFileSync(path.join(plugin, "viewer", name), path.join(output, "viewer", name));
}
fs.copyFileSync(path.join(plugin, "logo.png"), path.join(output, "logo.png"));
fs.copyFileSync(path.resolve(root, "vendor/clip/browser-extension/Readability.js"), path.join(output, "Readability.js"));
const xCookies = path.join(output, "x-cookies");
fs.mkdirSync(xCookies, { recursive: true });
const fieldTheory = path.join(plugin, "vendor/fieldtheory-embedded");
for (const name of ["browsers.js", "chrome-cookies.js", "firefox-cookies.js"]) fs.copyFileSync(path.join(fieldTheory, "dist", name), path.join(xCookies, name));
fs.writeFileSync(path.join(xCookies, "package.json"), '{"type":"module"}\n');
fs.copyFileSync(path.join(fieldTheory, "LICENSE"), path.join(root, "licenses/FieldTheory-MIT.txt"));

// The bundled client predates Edge's v2 protocol and never rejects a failed
// WebSocket handshake. Adapt only the packaged copy; the plugin stays intact.
const ttsPath = path.join(output, "lib/edge-tts.cjs");
let tts = fs.readFileSync(ttsPath, "utf8");
function patchTts(before, after) {
  if (!tts.includes(before)) throw new Error(`Edge TTS compatibility boundary changed: ${before}`);
  tts = tts.replaceAll(before, after);
}
patchTts('pn=`1-${Dl}`', 'pn=`2-${Dl}`');
patchTts('sn.generateSecMsGec()', 'require("../../src/edge-gec.cjs").generateToken()');
patchTts('this.connectionTimeout=t.connectionTimeout', 'this.connectionTimeout=t.connectionTimeout;this.abortSignal=t.signal');
patchTts('timeout:this.connectionTimeout,agent:t', 'handshakeTimeout:this.connectionTimeout||15000,signal:this.abortSignal,agent:t');
patchTts('let n=new Sb.default(e,', 'if(this.abortSignal?.aborted)throw new Error("Speech cancelled");let n=new Sb.default(e,');
patchTts(',i=[],a=null;n.on("message"', ',i=[],a=null;const abort=()=>n.terminate();this.abortSignal?.addEventListener("abort",abort,{once:true});n.once("close",()=>this.abortSignal?.removeEventListener("abort",abort));if(this.abortSignal?.aborted){n.terminate();throw new Error("Speech cancelled")}n.on("message"');
patchTts('await new Promise(o=>n.on("open",o))', 'await new Promise((resolve,reject)=>{n.once("open",resolve);n.once("error",reject);n.once("unexpected-response",(req,res)=>{res.resume();reject(new Error("Speech service returned HTTP "+res.statusCode));n.terminate()})})');
fs.writeFileSync(ttsPath, tts);

function parse(source) {
  return acorn.parse(source, { ecmaVersion: "latest", sourceType: "script" });
}

function findNode(node, predicate) {
  if (predicate(node)) return node;
  for (const value of Object.values(node)) {
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (child && typeof child.type === "string") {
        const found = findNode(child, predicate);
        if (found) return found;
      }
    }
  }
  return null;
}

const originalHtml = fs.readFileSync(path.join(plugin, "viewer/clip.html"), "utf8");
const inline = originalHtml.match(/<script>\s*([\s\S]*?)<\/script>/);
if (!inline) throw new Error("Reader inline script not found");
const originalScript = inline[1];
const viewerAst = parse(originalScript);
const replacements = [];
function replaceFunction(name, body) {
  const node = findNode(viewerAst, (item) => item.type === "FunctionDeclaration" && item.id?.name === name);
  if (!node) throw new Error(`Reader function missing: ${name}`);
  replacements.push({ start: node.start, end: node.end, text: body });
}

for (const node of viewerAst.body) {
  if (node.type !== "VariableDeclaration") continue;
  const text = originalScript.slice(node.start, node.end);
  if (!text.includes("require(")) continue;
  const replacement = {
    'const http = require("http");': "",
    'const fs = require("fs");': "const fs = window.clipHost.files;",
    'const path = require("path");': "const path = window.clipHost.paths;",
    'const { fileURLToPath, pathToFileURL } = require("url");': "const { fileURLToPath, pathToFileURL } = window.clipHost.urls;",
  }[text];
  if (replacement === undefined) throw new Error(`Unexpected Reader Node import: ${text}`);
  replacements.push({ start: node.start, end: node.end, text: replacement });
}
replaceFunction("getViewerHtmlPath", "function getViewerHtmlPath() { return window.clipHost.viewerPath; }");
replaceFunction("discoverBridge", "async function discoverBridge() { return { port: window.clipHost.port, health: { ok: true, locale: window.clipHost.locale } }; }");
replaceFunction("bridgeBaseUrl", "function bridgeBaseUrl() { return window.clipHost.bridgeOrigin; }");
replaceFunction("ensureLocalProxyServer", "async function ensureLocalProxyServer() { return window.clipHost.port; }");
replaceFunction("toLocalProxyEmbedUrl", `async function toLocalProxyEmbedUrl(target) {
  const value = String(target || "").trim();
  if (!value) return "";
  const url = new URL(value);
  if (["www.youtube.com", "www.youtube-nocookie.com"].includes(url.hostname) && /^\\/embed\\/[\\w-]{11}$/.test(url.pathname)) return url.href;
  return \`http://127.0.0.1:\${window.clipHost.port}/proxy?target=\${encodeURIComponent(url.href)}\`;
}`);
function adaptClipboard(node) {
  if (node.type === "FunctionDeclaration" && node.id?.name === "copyTextToClipboard") {
    replacements.push({ start: node.start, end: node.end, text: "async function copyTextToClipboard(text) { window.clipHost.copyText(String(text)); return true; }" });
    return;
  }
  for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value]) {
    if (child && typeof child.type === "string") adaptClipboard(child);
  }
}
adaptClipboard(viewerAst);
// Keep highlight offsets scoped to the rendered language instead of the source.
const highlights = findNode(viewerAst, (node) => node.type === "FunctionDeclaration" && node.id.name === "initHighlights");
const highlightLength = findNode(highlights, (node) => node.type === "VariableDeclaration" && node.declarations[0]?.id.name === "maxLen");
const highlightSegments = findNode(highlights, (node) => node.type === "VariableDeclarator" && node.id.name === "segments");
const highlightAPI = findNode(highlights, (node) => node.type === "AssignmentExpression" && node.left.property?.name === "__clipHighlightApi");
const mouseup = findNode(highlights, (node) => node.type === "CallExpression" && node.callee.object?.name === "root" && node.arguments[0]?.value === "mouseup");
if (!highlightLength || !highlightSegments || !highlightAPI || !mouseup) throw new Error("Reader highlight context boundary changed");
replacements.push({ start: highlightLength.start, end: highlightLength.end, text: "let maxLen = getTextLength(root); let contextEnabled = false; let stopHighlightReveal; sidecarPath = null;" });
replacements.push({ start: highlightSegments.init.start, end: highlightSegments.init.end, text: "[]" });
replacements.push({ start: mouseup.arguments[1].body.start + 1, end: mouseup.arguments[1].body.start + 1, text: "if (!contextEnabled) return;" });
replacements.push({ start: highlightAPI.right.start + 1, end: highlightAPI.right.start + 1, text: `
  switchContext(nextKey, nextSidecarPath, enabled) {
    stopHighlightReveal?.();
    hidePicker();
    storageKey = nextKey;
    sidecarPath = nextSidecarPath;
    contextEnabled = enabled;
    maxLen = getTextLength(root);
    segments = enabled ? loadHighlights(storageKey, maxLen) : [];
    render();
    if (enabled && (segments.length || localStorage.getItem(storageKey))) saveHighlights(storageKey, segments, getSegmentText);
  },
  reveal(target) {
    stopHighlightReveal?.();
    let segment = segments.find(segment => segment.id === target.id && getSegmentText(segment) === target.text);
    if (!segment && Number.isFinite(target.start) && Number.isFinite(target.end) && getSegmentText(target) === target.text) segment = target;
    if (!segment) segment = segments.find(segment => getSegmentText(segment) === target.text);
    if (!segment) { const start = root.textContent.indexOf(target.text); if (start >= 0) segment = { start, end: start + target.text.length }; }
    if (!segment) return false;
    const range = offsetsToRange(root, segment.start, segment.end);
    const wrap = root.closest(".wrap");
    if (!range || !wrap) return false;
    const align = () => {
      if (!range.startContainer.isConnected) { stopHighlightReveal?.(); return; }
      const top = range.getBoundingClientRect().top - wrap.getBoundingClientRect().top;
      wrap.scrollTop += top - Math.min(96, wrap.clientHeight / 4);
    };
    const observer = new ResizeObserver(align);
    stopHighlightReveal = () => {
      observer.disconnect();
      for (const type of ["wheel", "pointerdown", "touchstart", "keydown"]) document.removeEventListener(type, stopHighlightReveal, true);
      stopHighlightReveal = null;
    };
    for (const type of ["wheel", "pointerdown", "touchstart", "keydown"]) document.addEventListener(type, stopHighlightReveal, { capture: true, passive: true });
    observer.observe(root);
    align();
    return true;
  },
` });
replaceFunction("saveHighlights", `function saveHighlights(storageKey, segments, getText) {
  const snapshot = window.clipHost.highlightSnapshot;
  if (snapshot && (snapshot.key !== storageKey || localStorage.getItem(storageKey) !== snapshot.expected)) return;
  localStorage.setItem(storageKey, JSON.stringify({ version: 1, highlights: segments.map(segment => ({ ...segment, text: getText(segment) })) }));
}`);
const persistHighlights = findNode(highlights, node => node.type === "CallExpression" && node.callee.name === "saveHighlights");
if (!persistHighlights) throw new Error("Reader highlight persistence boundary changed");
replacements.push({ start: persistHighlights.end - 1, end: persistHighlights.end - 1, text: ", getSegmentText" });
const translateBinding = findNode(viewerAst, (node) => node.type === "ExpressionStatement" && originalScript.slice(node.start, node.end).startsWith('translateActionButton?.addEventListener("click"'));
if (!translateBinding) throw new Error("Reader translation binding boundary changed");
const startTranslation = findNode(viewerAst, (node) => node.type === "FunctionDeclaration" && node.id.name === "startTranslation");
const renderTranslations = findNode(viewerAst, (node) => node.type === "FunctionDeclaration" && node.id.name === "applyTranslationRender");
const cancelTranslation = findNode(startTranslation, (node) => node.type === "AwaitExpression" && node.argument.callee?.name === "cancelActiveTranslationSession");
const translationPayload = findNode(startTranslation, (node) => node.type === "VariableDeclaration" && node.declarations[0]?.id.name === "payload");
const translationCatch = findNode(startTranslation, (node) => node.type === "CatchClause");
const cachedTranslationKey = findNode(startTranslation, (node) => node.type === "VariableDeclaration" && node.declarations[0]?.id.name === "cachedKey");
if (!startTranslation || !renderTranslations || !cancelTranslation || !translationPayload || !translationCatch || !cachedTranslationKey) throw new Error("Reader translation cancellation boundary changed");
replacements.push({ start: cachedTranslationKey.start, end: cachedTranslationKey.end, text: originalScript.slice(cachedTranslationKey.start, cachedTranslationKey.end).replace(/^const/, "let") + "if (cachedKey) { const cached = translationState.cache.get(cachedKey); if (cached.results.size < cached.totalCount) cachedKey = ''; }" });
replacements.push({ start: renderTranslations.body.end - 1, end: renderTranslations.body.end - 1, text: 'window.dispatchEvent(new Event("clip-reader-translation-rendered"));' });
replacements.push({ start: startTranslation.body.start + 1, end: startTranslation.body.start + 1, text: "const request = translationState.requestGeneration = (translationState.requestGeneration || 0) + 1; await cancelActiveTranslationSession(); if (request !== translationState.requestGeneration) return;" });
replacements.push({ start: cancelTranslation.end + 1, end: cancelTranslation.end + 1, text: "if (request !== translationState.requestGeneration) return;" });
replacements.push({ start: translationPayload.end, end: translationPayload.end, text: `
  if (request !== translationState.requestGeneration) {
    if (payload?.sessionId) void fetchWithTimeout(bridgeOrigin + "/bridge/translate/google-web/sessions/" + encodeURIComponent(payload.sessionId), { method: "DELETE" }, 5000).catch(() => {});
    return;
  }
` });
replacements.push({ start: translationCatch.body.start + 1, end: translationCatch.body.start + 1, text: "if (request !== translationState.requestGeneration) return;" });
const translationMonitor = findNode(viewerAst, (node) => node.type === "FunctionDeclaration" && node.id.name === "monitorTranslationSession");
const monitorPayload = findNode(translationMonitor, (node) => node.type === "VariableDeclaration" && node.declarations[0]?.id.name === "payload");
const monitorCatch = findNode(translationMonitor, (node) => node.type === "CatchClause");
if (!monitorPayload || !monitorCatch) throw new Error("Reader translation monitor boundary changed");
const staleMonitorGuard = "if (translationState.monitorToken !== token || translationState.sessionId !== sessionId) return;";
replacements.push({ start: monitorPayload.end, end: monitorPayload.end, text: staleMonitorGuard });
replacements.push({ start: monitorCatch.body.start + 1, end: monitorCatch.body.start + 1, text: staleMonitorGuard });
replacements.push({ start: translateBinding.end, end: translateBinding.end, text: `
/* clip-reader-auto-translation */
{
  let appLanguage = window.clipHost.translationLanguage;
  let highlightToReveal = null, highlightRevealGeneration = 0;
  let navigatingHighlight = false;
  const syncHighlightContext = () => {
    let cache = translationState.cache.get(translationState.currentCacheKey);
    if (!translateActionButton.disabled && cache && cache.results.size < cache.totalCount) {
      removeTranslationArtifacts(); translationState.currentCacheKey = ""; cache = null;
    }
    const translated = cache && (getSelectedTranslateStyle() !== "translation-only" || translationState.targets.some(target => cache.results.get(target.id)?.content !== target.originalValue));
    const suffix = translated ? ":translation:" + window.clipHost.documentVersion + ":" + cache.targetLang + ":" + getSelectedTranslateStyle() : "";
    const complete = !cache || cache.results.size >= cache.totalCount;
    highlightRoot?.__clipHighlightApi?.switchContext(getHighlightStorageKey(filePath) + suffix, translated ? null : highlightSidecarPath, !translateActionButton.disabled && complete);
    const desired = highlightToReveal?.context.match(/^:translation:[a-f0-9]{64}:([a-zA-Z-]{2,20}):(translation-only|immersive)$/);
    if (highlightToReveal && !translateActionButton.disabled && complete && (desired ? translated && cache.targetLang === desired[1] && getSelectedTranslateStyle() === desired[2] : !translated)) {
      const target = highlightToReveal, generation = highlightRevealGeneration;
      highlightToReveal = null;
      void document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
        if (generation === highlightRevealGeneration) highlightRoot?.__clipHighlightApi?.reveal(target);
      })));
    }
  };
  new MutationObserver(syncHighlightContext).observe(translateActionButton, { attributes: true, attributeFilter: ["disabled"] });
  window.addEventListener("clip-reader-translation-rendered", syncHighlightContext);
  translateStyleInputs.forEach(input => input.addEventListener("change", syncHighlightContext));
  translateActionButton.addEventListener("click", syncHighlightContext);
  const translate = () => {
    translateSourceSelect.value = "auto";
    if (![...translateTargetSelect.options].some(option => option.value === appLanguage)) translateTargetSelect.add(new Option(appLanguage, appLanguage));
    translateTargetSelect.value = appLanguage;
    localStorage.setItem("clip-translate-target", appLanguage);
    setTranslateStyle("translation-only");
    void startTranslation().then(syncHighlightContext);
  };
  window.clipHost.onPreferences(value => { if (value.translationLanguage !== appLanguage) { appLanguage = value.translationLanguage; translate(); } });
  window.clipHost.onRevealHighlight(async target => {
    const generation = ++highlightRevealGeneration;
    navigatingHighlight = true;
    highlightToReveal = target;
    const context = target.context.match(/^:translation:[a-f0-9]{64}:([a-zA-Z-]{2,20}):(translation-only|immersive)$/);
    if (!context) {
      translationState.requestGeneration = (translationState.requestGeneration || 0) + 1;
      await cancelActiveTranslationSession();
      if (generation !== highlightRevealGeneration) return;
      removeTranslationArtifacts(); translationState.currentCacheKey = "";
      syncHighlightContext();
    } else {
      translateSourceSelect.value = "auto";
      if (![...translateTargetSelect.options].some(option => option.value === context[1])) translateTargetSelect.add(new Option(context[1], context[1]));
      translateTargetSelect.value = context[1];
      setTranslateStyle(context[2], { persist: false });
      await startTranslation();
      if (generation === highlightRevealGeneration) syncHighlightContext();
    }
  });
  const snapshot = window.clipHost.highlightSnapshot;
  if (!snapshot) queueMicrotask(() => { if (!navigatingHighlight) translate(); });
  else if (!snapshot.language) {
    highlightRoot?.__clipHighlightApi?.switchContext(snapshot.key, null, true);
    window.__clipHighlightSnapshotReady = true;
  } else {
    translateSourceSelect.value = "auto";
    if (![...translateTargetSelect.options].some(option => option.value === snapshot.language)) translateTargetSelect.add(new Option(snapshot.language, snapshot.language));
    translateTargetSelect.value = snapshot.language;
    setTranslateStyle(snapshot.style, { persist: false });
    void startTranslation().then(() => { syncHighlightContext(); window.__clipHighlightSnapshotReady = true; });
  }
}
/* clip-reader-auto-translation:end */
` });
const fontItems = findNode(viewerAst, (node) => node.type === "VariableDeclarator" && node.id.name === "fontItems");
if (!fontItems || fontItems.init.type !== "ArrayExpression") throw new Error("Reader font list boundary changed");
replacements.push({ start: fontItems.init.end, end: fontItems.init.end, text: ".concat(window.clipHost.readerFonts)" });
replaceFunction("isToolbarInteractionActive", `function isToolbarInteractionActive() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !active.matches(":focus-visible")) return false;
  return !!active.closest("#viewerToolbar, #toolbarPanel, #reader-sidebar-toggle");
}`);
replaceFunction("applyContentWidth", `function applyContentWidth(presetId, direction = 0) {
  let readerGutter = Number.parseFloat(localStorage.getItem("clip-reader-gutter"));
  if (direction) {
    const current = (card.clientWidth - contentRoot.getBoundingClientRect().width) / 2;
    const maximum = Math.max(24, (card.clientWidth - 320) / 2);
    readerGutter = Math.max(24, Math.min(maximum, current - direction * 16));
  } else if (!Number.isFinite(readerGutter)) {
    const preset = widthPresets.find(item => item.id === presetId) || widthPresets.find(item => item.id === defaultWidthPresetId);
    readerGutter = (card.clientWidth - Number.parseFloat(preset.value)) / 2;
  }
  readerGutter = Math.max(24, readerGutter);
  localStorage.setItem("clip-reader-gutter", String(readerGutter));
  document.documentElement.style.setProperty("--reader-gutter", readerGutter + "px");
  updateReaderWidthButtons();
  queueLayoutRefresh();
}
function updateReaderWidthButtons() {
  const current = (card.clientWidth - contentRoot.getBoundingClientRect().width) / 2;
  const maximum = Math.max(24, (card.clientWidth - 320) / 2);
  for (const button of stepButtons.filter(button => button.getAttribute("data-step-control") === "width")) {
    const increasesGutter = Number(button.getAttribute("data-step-dir")) < 0;
    button.disabled = increasesGutter ? current >= maximum - .5 : current <= 24.5;
    button.setAttribute("aria-disabled", String(button.disabled));
    const label = i18nText("viewer.typography.width", undefined, "Width");
    button.setAttribute("aria-label", i18nText(increasesGutter ? "viewer.typography.increase" : "viewer.typography.decrease", { label }, (increasesGutter ? "Increase " : "Decrease ") + label.toLowerCase()));
  }
}`);
const widthStep = findNode(viewerAst, (node) => node.type === "CallExpression" && node.callee.name === "applyContentWidth" && node.arguments[0]?.callee?.name === "getNextPresetId");
const initialWidth = findNode(viewerAst, (node) => node.type === "ExpressionStatement" && node.expression.callee?.name === "applyContentWidth");
if (!widthStep || !initialWidth) throw new Error("Reader content width control boundary changed");
replacements.push({ start: widthStep.start, end: widthStep.end, text: "applyContentWidth(null, direction)" });
replacements.push({ start: initialWidth.end, end: initialWidth.end, text: "\nnew ResizeObserver(updateReaderWidthButtons).observe(card);" });
let script = originalScript;
for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
  script = script.slice(0, replacement.start) + replacement.text + script.slice(replacement.end);
}
parse(script);
fs.writeFileSync(path.join(output, "viewer/clip.js"), script);
fs.writeFileSync(path.join(output, "viewer/clip.html"), originalHtml.replace(inline[0], '<script src="./clip.js"></script>').replace("</head>", '<link rel="stylesheet" href="/reader-fonts.css">\n<link rel="stylesheet" href="/reader.css">\n</head>'));
fs.writeFileSync(path.join(output, "reader-fonts.css"), readerFonts.flatMap((font) => [[400, font.regular], [700, font.bold]].map(([weight, filename]) => {
  if (checkFonts && !fs.existsSync(path.join(root, "assets/fonts", filename))) throw new Error(`Reader font missing: ${filename}. Run npm run prepare:fonts with an installed Clip Reader app.`);
  return `@font-face { font-family:${JSON.stringify(font.family)}; src:url("/fonts/${filename}") format("${filename.endsWith(".woff2") ? "woff2" : "truetype"}"); font-weight:${weight}; font-style:normal; font-display:swap; }`;
})).join("\n") + "\n");

// Package the existing service functions and routes, without importing Eagle's
// capture UI or running its bookmark/subscription schedulers.
const serviceSource = fs.readFileSync(path.join(plugin, "window/index.js"), "utf8");
const serviceAst = parse(serviceSource);
const functions = new Map(serviceAst.body.filter((node) => node.type === "FunctionDeclaration").map((node) => [node.id.name, node]));
function extract(name) {
  const node = functions.get(name);
  if (!node) throw new Error(`Reader service function missing: ${name}`);
  return serviceSource.slice(node.start, node.end);
}
const captureSource = fs.readFileSync(path.resolve(root, "vendor/clip/browser-extension/content.js"), "utf8");
const captureAst = parse(captureSource);
function captureFunction(name) {
  const node = captureAst.body.find(node => node.type === "FunctionDeclaration" && node.id.name === name);
  if (!node) throw new Error(`Clip capture helper missing: ${name}`);
  return captureSource.slice(node.start, node.end);
}
const videoHelpers = ["getVariantsFromMedia", "getBestVideoUrlsFromVariants", "extractVideoUrlsFromSyndication"];
const captionHelpers = ["parseJsonObjectFromText", "findYouTubeInitialPlayerResponseInScripts", "decodeHtmlEntities", "normalizeYouTubeCaptionLine", "parseYouTubeCaptionFromJson3", "parseYouTubeCaptionFromXml", "parseYouTubeCaptionFromVtt", "parseYouTubeCaptionPayload", "trimYouTubeTranscriptText", "pickYouTubeCaptionTrack", "getYouTubeCaptionTrackFetchUrls"];
fs.writeFileSync(path.join(output, "platform-capture.cjs"), `// Generated from the existing Clip capture implementation.\n${extract("extractYouTubeVideoId")}\n${videoHelpers.map(captureFunction).join("\n")}\nfunction clipPlatformCapture(document) {\n${captionHelpers.map(captureFunction).join("\n")}\nfunction getMatchedYouTubePlayerResponseForVideo(id) { return findYouTubeInitialPlayerResponseInScripts(id); }\nreturn { player: findYouTubeInitialPlayerResponseInScripts, track: pickYouTubeCaptionTrack, captionURLs: getYouTubeCaptionTrackFetchUrls, transcript: raw => trimYouTubeTranscriptText(parseYouTubeCaptionPayload(raw)) };\n}\nif (typeof module === "object") module.exports = { extractYouTubeVideoId, getVariantsFromMedia, getBestVideoUrlsFromVariants, extractVideoUrlsFromSyndication };\n`);
const first = functions.get("normalizeNarrationText");
const last = functions.get("ensureBridgeSessionDir");
if (!first || !last || last.start <= first.start) throw new Error("Reader service boundary changed");
const serviceFunctions = serviceAst.body
  .filter((node) => node.type === "FunctionDeclaration" && node.start >= first.start && node.start < last.start && node.id.name !== "getEdgeTtsModule")
  .map((node) => {
    let source = serviceSource.slice(node.start, node.end);
    if (node.id.name === "createTtsSession") source = source.replace("ttsSessions.set(sessionId, session);", "session.abortController = new AbortController();\n  ttsSessions.set(sessionId, session);");
    if (node.id.name === "deleteTtsSession") source = source.replace('ttsSessions.delete(String(sessionId || ""));', 'ttsSessions.get(String(sessionId || ""))?.abortController?.abort();\n  ttsSessions.delete(String(sessionId || ""));');
    if (node.id.name === "streamEdgeSpeech") {
      source = source.replace("pitch: session.pitch,", "pitch: session.pitch,\n    signal: session.abortController?.signal,");
      source = source.replace("streamClosed = true;", "streamClosed = true;\n    session.abortController?.abort();");
      source = source.replaceAll('req?.on?.("close", markClosed)', 'req?.on?.("aborted", markClosed)').replaceAll('req?.off?.("close", markClosed)', 'req?.off?.("aborted", markClosed)');
      source = source.replace('await new Promise((resolve) => res.once("drain", resolve));', 'await new Promise((resolve) => { const done = () => { res.off("drain", done); res.off("close", done); resolve(); }; res.once("drain", done); res.once("close", done); });');
    }
    return source;
  });
const helpers = ["sendBridgeJson", "sendBridgeBinary", "sendBridgeStreamHeaders", "sendBridgeBufferedAudio", "makeBridgeSessionId"].map((name) => {
  const source = extract(name);
  return name === "sendBridgeJson" ? source.replace("JSON.stringify(payload)", 'JSON.stringify(payload, (key, value) => ["statusPath", "audioPath", "streamPath"].includes(key) && typeof value === "string" && value.startsWith("/bridge/") ? basePath + value : value)') : source;
});
const constants = ["TTS_SESSION_TTL_MS", "TRANSLATION_SESSION_TTL_MS", "TRANSLATION_REQUEST_TIMEOUT_MS", "GOOGLE_TRANSLATE_ENDPOINT"].map((name) => {
  const node = serviceAst.body.find((item) => item.type === "VariableDeclaration" && item.declarations.some((declaration) => declaration.id.name === name));
  if (!node) throw new Error(`Reader service constant missing: ${name}`);
  return serviceSource.slice(node.start, node.end);
});
const handler = functions.get("handleBridgeRequest");
const routeStart = handler.body.body.findIndex((node) => serviceSource.slice(node.start, node.end).startsWith('if (req.method === "POST" && pathname === "/bridge/tts/edge/synthesize")'));
const routeEnd = handler.body.body.findIndex((node) => node.type === "VariableDeclaration" && node.declarations[0].id.name === "screenshotMatch");
if (routeStart < 0 || routeEnd <= routeStart) throw new Error("Reader service routes changed");
const routes = handler.body.body.slice(routeStart, routeEnd).map((node) => serviceSource.slice(node.start, node.end)).join("\n");
const proxy = findNode(viewerAst, (node) => node.type === "VariableDeclarator" && node.id.name === "serveProxy");
if (!proxy) throw new Error("Reader embed proxy missing");
const proxySource = originalScript.slice(proxy.init.start, proxy.init.end);
const generatedService = `// Generated from Eagle-extension. Do not edit.\nconst crypto = require("node:crypto");\nmodule.exports = function createReaderService({ edgeTtsModule, fetch = globalThis.fetch, basePath = "" }) {\nconst ttsSessions = new Map();\nconst translationSessions = new Map();\nconst getEdgeTtsModule = () => edgeTtsModule;\nconst i18nText = (key, options, fallback) => fallback || key;\nconst sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));\nconst getBridgeCorsHeaders = () => ({"Access-Control-Allow-Origin":"*", "Access-Control-Allow-Methods":"GET,POST,DELETE,OPTIONS", "Access-Control-Allow-Headers":"Content-Type"});\n${constants.join("\n")}\n${helpers.join("\n")}\n${serviceFunctions.join("\n")}\nreturn {\nasync handle(req, res, pathname, readBridgeJsonBody) {\n${routes}\nsendBridgeJson(res, 404, {ok:false,error:"Reader route not found"});\n},\nclose() { for (const id of translationSessions.keys()) deleteTranslationSession(id); for (const id of ttsSessions.keys()) deleteTtsSession(id); }\n};\n};\nmodule.exports.serveProxy = ${proxySource};\n`;
// The proxy's escaping helper is the same one as in the plugin viewer.
const escapeNode = viewerAst.body.find((node) => node.type === "FunctionDeclaration" && node.id.name === "esc");
const serviceWithProxy = generatedService + originalScript.slice(escapeNode.start, escapeNode.end) + "\n";
parse(serviceWithProxy);
fs.writeFileSync(path.join(output, "reader-service.cjs"), serviceWithProxy);
fs.writeFileSync(path.join(output, "source-manifest.json"), JSON.stringify({
  viewerSHA256: crypto.createHash("sha256").update(originalHtml).digest("hex"),
  serviceSHA256: crypto.createHash("sha256").update(serviceSource).digest("hex"),
  adapters: replacements.length,
}, null, 2));
console.log(`Reader prepared from plugin source (${replacements.length} platform adapters; CSS and UI handlers preserved).`);
