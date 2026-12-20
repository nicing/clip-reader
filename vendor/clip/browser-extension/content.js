// 点击插件时注入到页面主世界，拦截 GraphQL 响应以获取视频 URL（见 TWITTER_WEB_EXPORTER_REFERENCE.md）
function i18nText(key, substitutions, fallback = "") {
  try {
    const value = chrome.i18n?.getMessage?.(key, substitutions);
    return value || fallback || key;
  } catch {
    return fallback || key;
  }
}

function ensureGraphQLInterceptorInjected() {
  try {
    const existing = document.querySelector('script[data-eagle-x-graphql="1"]');
    if (existing) return;
    const script = document.createElement("script");
    script.setAttribute("data-eagle-x-graphql", "1");
    script.src = chrome.runtime.getURL("injected.js");
    script.onload = function () {
      this.remove();
    };
    (document.head || document.documentElement).appendChild(script);
  } catch (e) {
    console.warn("[Eagle X] 注入 GraphQL 拦截脚本失败:", e);
  }
}

let eagleXGraphqlRequestSeq = 0;

function waitForGraphQLInterceptorReady(maxWaitMs = 1500) {
  const timeout = Math.max(100, Number(maxWaitMs) || 1500);
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const tick = () => {
      const ready =
        document.documentElement?.getAttribute?.("data-eagle-x-graphql-ready") ===
        "1";
      if (ready || Date.now() - startedAt >= timeout) {
        resolve(ready);
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

function isTwitterLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return host === "x.com" || host === "twitter.com" || host.endsWith(".x.com");
}

function isThreadsLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return (
    host === "threads.com" ||
    host === "www.threads.com" ||
    host.endsWith(".threads.com") ||
    host === "threads.net" ||
    host === "www.threads.net" ||
    host.endsWith(".threads.net")
  );
}

function isYouTubeLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtu.be"
  );
}

function isMediumLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return host === "medium.com" || host.endsWith(".medium.com");
}

function isSubstackLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return (
    host === "substack.com" ||
    host.endsWith(".substack.com") ||
    !!document.querySelector("article.newsletter-post .available-content .body.markup") ||
    !!document.querySelector(".available-content .body.markup .header-anchor-post")
  );
}

function isClaudeCookbookLikePage() {
  const host = (location.hostname || "").toLowerCase();
  const path = String(location.pathname || "").toLowerCase();
  return host === "platform.claude.com" && path.startsWith("/cookbook");
}

function isXiaoyuzhouLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return host === "xiaoyuzhoufm.com" || host.endsWith(".xiaoyuzhoufm.com");
}

function isApplePodcastsLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return host === "podcasts.apple.com" || host.endsWith(".podcasts.apple.com");
}

function isSpotifyLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return host === "open.spotify.com" || host.endsWith(".spotify.com");
}

function isRedditLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return host === "reddit.com" || host.endsWith(".reddit.com");
}

function isWeixinMpLikePage() {
  const host = (location.hostname || "").toLowerCase();
  return host === "mp.weixin.qq.com" || host.endsWith(".mp.weixin.qq.com");
}

function isRedditPostPage() {
  if (!isRedditLikePage()) return false;
  return /\/comments\/[a-z0-9]+/i.test(location.pathname || "");
}

// 尽早注入（对齐 twitter-web-exporter 思路），避免错过首屏 GraphQL 响应
if (isTwitterLikePage()) {
  ensureGraphQLInterceptorInjected();
}

function getPostIdFromUrl() {
  const m = location.pathname.match(/\/status\/(\d+)/);
  return m ? m[1] : "";
}

function isPhotoDetailUrl() {
  return /\/status\/\d+\/photo\/\d+/i.test(location.pathname || "");
}

function extractStatusIdFromHref(href) {
  const raw = String(href || "");
  const m = raw.match(/\/status\/(\d+)/i);
  return m ? m[1] : "";
}

function hrefMatchesPostId(href, postId) {
  if (!href || !postId) return false;
  return extractStatusIdFromHref(href) === String(postId);
}

function isElementVisible(el) {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function scoreTweetContext(node, postId) {
  if (!node) return -Infinity;
  let score = 0;
  const root = node;
  if (root.querySelector?.('[data-testid="tweetText"]')) score += 120;
  if (root.querySelector?.('[data-testid="noteContent"]')) score += 60;
  if (root.querySelector?.(`a[href*="/status/${postId}/analytics"]`))
    score += 90;
  if (root.querySelector?.(`a[href*="/status/${postId}/photo/"]`)) score += 80;
  if (root.closest?.('[aria-modal="true"][role="dialog"]')) score += 80;
  if (isElementVisible(root)) score += 30;
  try {
    const rect = root.getBoundingClientRect();
    const center = rect.top + rect.height / 2;
    score -= Math.abs(center - window.innerHeight * 0.5) / 20;
  } catch {}
  return score;
}

function pickTweetArticle(postId) {
  if (!postId) return null;
  const allArticles = Array.from(document.querySelectorAll("article") || []);
  const candidates = allArticles.filter((article) => {
    const links = Array.from(article.querySelectorAll('a[href*="/status/"]'));
    return links.some((a) => hrefMatchesPostId(a.getAttribute("href"), postId));
  });
  if (candidates.length) {
    candidates.sort(
      (a, b) => scoreTweetContext(b, postId) - scoreTweetContext(a, postId),
    );
    return candidates[0] || null;
  }
  const links = Array.from(
    document.querySelectorAll(`a[href*="/status/${postId}"]`) || [],
  ).filter((a) => hrefMatchesPostId(a.getAttribute("href"), postId));
  for (const link of links) {
    const article = link.closest("article");
    if (article) return article;
  }
  return null;
}

function pickDetailTweetContext(postId) {
  if (!postId) return null;
  const links = Array.from(
    document.querySelectorAll(
      `a[href*="/status/${postId}/analytics"], a[href*="/status/${postId}/photo/"], a[href*="/status/${postId}"]`,
    ) || [],
  ).filter((a) => hrefMatchesPostId(a.getAttribute("href"), postId));
  const contexts = [];
  for (const link of links) {
    const ctx =
      link.closest("article") ||
      link.closest('[aria-modal="true"][role="dialog"]') ||
      link.closest('[role="dialog"]') ||
      link.closest('[role="group"]') ||
      link.closest("section") ||
      null;
    if (ctx && !contexts.includes(ctx)) contexts.push(ctx);
  }
  if (!contexts.length) return null;
  contexts.sort(
    (a, b) => scoreTweetContext(b, postId) - scoreTweetContext(a, postId),
  );
  return contexts[0] || null;
}

function extractPbsMediaUrlsFromStyle(scope) {
  const root = scope || document;
  const nodes = Array.from(
    root.querySelectorAll('[style*="pbs.twimg.com/media"]'),
  );
  const re = /url\(["']?(https:\/\/pbs\.twimg\.com\/media\/[^"')]+)["']?\)/gi;
  const urls = [];
  for (const n of nodes) {
    const style = n.getAttribute("style") || "";
    let m;
    while ((m = re.exec(style))) {
      const u = String(m[1] || "").replace(/&amp;/g, "&");
      if (u) urls.push(u);
    }
  }
  return urls;
}

function extractPhotoDetailImages(postId) {
  if (!isPhotoDetailUrl()) return [];
  const urls = [];
  const carousel =
    document.querySelector('[aria-roledescription="carousel"]') ||
    document
      .querySelector('[data-testid="swipe-to-dismiss"]')
      ?.closest('[role="dialog"]');
  const scope = carousel || pickDetailTweetContext(postId) || document;
  const imgUrls = Array.from(
    scope.querySelectorAll('img[src*="pbs.twimg.com/media"]') || [],
  )
    .map((img) => img.getAttribute("src") || img.src || "")
    .filter(Boolean);
  urls.push(...imgUrls, ...extractPbsMediaUrlsFromStyle(scope));
  const seen = new Set();
  const out = [];
  for (const raw of urls) {
    const u = String(raw || "")
      .replace(/&amp;/g, "&")
      .trim();
    if (!u || seen.has(u)) continue;
    seen.add(u);
    out.push({ type: "image", url: u });
  }
  return out;
}

function extractText(article) {
  if (!article) return "";
  const primary =
    article.querySelector('[data-testid="tweetText"]') ||
    article.querySelector('[data-testid="noteContent"]') ||
    article.querySelector(".longform-unstyled") ||
    article.querySelector("div[lang]");
  return normalizeTextFromNode(primary);
}

function normalizeTextFromNode(textNode) {
  if (!textNode) return "";
  const clone = textNode.cloneNode(true);
  const emojiImgs = Array.from(clone.querySelectorAll("img[alt]") || []);
  for (const img of emojiImgs) {
    const alt = img.getAttribute("alt") || "";
    img.replaceWith(document.createTextNode(alt));
  }
  let text = clone.textContent || "";
  const links = Array.from(clone.querySelectorAll('a[href^="http"]') || []);
  for (const a of links) {
    const href = a.getAttribute("href") || "";
    const display = a.textContent || "";
    if (!href) continue;
    if (display && text.includes(display)) {
      text = text.split(display).join(href);
    }
  }
  return text.trim();
}

var cachedBoldClassNamesFromCss = null;

function isBoldFontWeightValue(raw) {
  const value = String(raw || "")
    .toLowerCase()
    .trim();
  if (!value) return false;
  if (value.includes("bold")) return true;
  const m = value.match(/\d{3}/);
  if (!m) return false;
  return Number(m[0]) >= 600;
}

function hasBoldFontWeightInStyleText(styleText) {
  const css = String(styleText || "");
  if (!css) return false;
  const re = /font-weight\s*:\s*([^;]+)/gi;
  let m;
  while ((m = re.exec(css))) {
    if (isBoldFontWeightValue(m[1])) return true;
  }
  return false;
}

function getBoldClassNamesFromDocumentStyles() {
  if (cachedBoldClassNamesFromCss) return cachedBoldClassNamesFromCss;
  const out = new Set(["r-b88u0q"]);
  const styleEls = Array.from(document.querySelectorAll("style") || []);
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  const classRe = /\.([_a-zA-Z][-_a-zA-Z0-9]*)/g;

  for (const styleEl of styleEls) {
    const cssText = String(styleEl?.textContent || "");
    if (!cssText || !/font-weight/i.test(cssText)) continue;
    ruleRe.lastIndex = 0;
    let ruleMatch;
    while ((ruleMatch = ruleRe.exec(cssText))) {
      const selectors = ruleMatch[1] || "";
      const declarations = ruleMatch[2] || "";
      if (!hasBoldFontWeightInStyleText(declarations)) continue;
      classRe.lastIndex = 0;
      let classMatch;
      while ((classMatch = classRe.exec(selectors))) {
        const cls = String(classMatch[1] || "").trim();
        if (cls) out.add(cls);
      }
    }
  }

  cachedBoldClassNamesFromCss = out;
  return out;
}

function serializeFormattedHTML(textNode) {
  if (!textNode) return "";
  const headingRoot = textNode.closest?.(
    ".longform-header-one, .longform-header-two, .longform-header-three, .longform-header-four",
  );
  const quoteRoot = textNode.closest?.(
    ".longform-blockquote, .longform-blockquote-narrow",
  );
  const root = headingRoot || quoteRoot || textNode;
  const allowedTags = new Set([
    "P",
    "DIV",
    "HR",
    "BR",
    "STRONG",
    "B",
    "EM",
    "I",
    "DEL",
    "S",
    "U",
    "CODE",
    "PRE",
    "BLOCKQUOTE",
    "UL",
    "OL",
    "LI",
    "H1",
    "H2",
    "H3",
    "H4",
    "A",
    "SPAN",
  ]);

  const clone = root.cloneNode(true);
  const boldClassNames = getBoldClassNamesFromDocumentStyles();

  // replace emoji imgs with alt text
  const emojiImgs = Array.from(clone.querySelectorAll("img[alt]") || []);
  for (const img of emojiImgs) {
    const alt = img.getAttribute("alt") || "";
    img.replaceWith(document.createTextNode(alt));
  }

  // remove script/style
  const bad = Array.from(clone.querySelectorAll("script, style, iframe"));
  bad.forEach((n) => n.remove());

  function wrapNode(node, tagName) {
    const el = document.createElement(tagName);
    while (node.firstChild) el.appendChild(node.firstChild);
    node.replaceWith(el);
    return el;
  }

  function unwrapNode(node) {
    const parent = node.parentNode;
    if (!parent) return;
    while (node.firstChild) parent.insertBefore(node.firstChild, node);
    parent.removeChild(node);
  }

  const spansToUnwrap = [];

  function hasMeaningfulContent(el) {
    if (!el) return false;
    const text = (el.textContent || "").replace(/\s+/g, "").trim();
    if (text) return true;
    return !!el.querySelector?.("img,video,br,hr,a,code,pre,strong,em,del,s,u");
  }

  function getMeaningfulChildNodes(el) {
    return Array.from(el?.childNodes || []).filter((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        return !!String(child.textContent || "").trim();
      }
      return child.nodeType === Node.ELEMENT_NODE;
    });
  }

  function findInlineOnlyAnchor(node) {
    const allowedWrappers = new Set([
      "STRONG",
      "B",
      "EM",
      "I",
      "U",
      "DEL",
      "S",
      "CODE",
      "SPAN",
    ]);
    const meaningfulChildren = getMeaningfulChildNodes(node);
    if (meaningfulChildren.length !== 1) return null;
    let current = meaningfulChildren[0];
    while (current?.nodeType === Node.ELEMENT_NODE) {
      const tag = String(current.tagName || "").toUpperCase();
      if (tag === "A") return current;
      if (!allowedWrappers.has(tag)) return null;
      const inner = getMeaningfulChildNodes(current);
      if (inner.length !== 1) return null;
      current = inner[0];
    }
    return null;
  }

  function getBoundaryChar(node, fromEnd = false) {
    const text = String(node?.textContent || "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return "";
    return fromEnd ? text[text.length - 1] : text[0];
  }

  function isCjkBoundaryChar(ch) {
    return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(
      ch,
    );
  }

  function isWordishBoundaryChar(ch) {
    return /[\p{L}\p{N}]/u.test(ch);
  }

  function shouldInsertInlineSpace(leftNode, rightNode) {
    const left = getBoundaryChar(leftNode, true);
    const right = getBoundaryChar(rightNode, false);
    if (!left || !right) return false;
    if (isCjkBoundaryChar(left) || isCjkBoundaryChar(right)) return false;
    if (/[([{'"“‘/]/u.test(left)) return false;
    if (/[)\]}.,!?;:%'"”’/]/u.test(right)) return false;
    if (isWordishBoundaryChar(left)) {
      return isWordishBoundaryChar(right) || right === "@" || right === "#";
    }
    if (left === "@" || left === "#") return isWordishBoundaryChar(right);
    return false;
  }

  function appendChildren(target, source) {
    while (source.firstChild) target.appendChild(source.firstChild);
  }

  function classNameIndicatesBold(className) {
    if (!className) return false;
    const tokens = className.split(/\s+/).filter(Boolean);
    return tokens.some((token) => boldClassNames.has(token));
  }

  function collectInlineWrapTags(el) {
    const style = (el?.getAttribute?.("style") || "").toLowerCase();
    const className = (el?.getAttribute?.("class") || "").toLowerCase();
    const wrapTags = [];
    if (
      hasBoldFontWeightInStyleText(style) ||
      classNameIndicatesBold(className)
    ) {
      wrapTags.push("strong");
    }
    if (style.includes("font-style: italic")) wrapTags.push("em");
    if (style.includes("text-decoration") && style.includes("line-through")) {
      wrapTags.push("del");
    }
    if (className.includes("code") || style.includes("monospace")) {
      wrapTags.push("code");
    }
    return wrapTags;
  }

  function normalizeSpan(span) {
    const wrapTags = collectInlineWrapTags(span);

    if (!wrapTags.length) {
      span.removeAttribute("style");
      span.removeAttribute("class");
      spansToUnwrap.push(span);
      return;
    }
    let current = span;
    for (const tag of wrapTags) {
      current = wrapNode(current, tag);
    }
  }

  function normalizeDiv(div) {
    const className = (div.getAttribute("class") || "").toLowerCase();
    const parentTag = (div.parentElement?.tagName || "").toUpperCase();
    const hasBlockChild = !!div.querySelector(
      "h1,h2,h3,h4,blockquote,ul,ol,pre,hr",
    );
    const wrapTags = collectInlineWrapTags(div);

    function replaceDivWithTag(tagName) {
      const next = document.createElement(tagName);
      let current = next;
      for (const tag of wrapTags) {
        const wrapper = document.createElement(tag);
        current.appendChild(wrapper);
        current = wrapper;
      }
      while (div.firstChild) current.appendChild(div.firstChild);
      div.replaceWith(next);
    }

    if (
      parentTag &&
      ["H1", "H2", "H3", "H4", "BLOCKQUOTE", "LI"].includes(parentTag)
    ) {
      unwrapNode(div);
      return;
    }
    if (hasBlockChild) {
      unwrapNode(div);
      return;
    }
    if (className.includes("divider") || className.includes("separator")) {
      const hr = document.createElement("hr");
      div.replaceWith(hr);
      return;
    }
    if (
      className.includes("longform-blockquote") ||
      className.includes("blockquote") ||
      className.includes("quote")
    ) {
      replaceDivWithTag("blockquote");
      return;
    }
    if (className.includes("longform-header-one")) {
      replaceDivWithTag("h1");
      return;
    }
    if (className.includes("longform-header-two")) {
      replaceDivWithTag("h2");
      return;
    }
    if (className.includes("longform-header-three")) {
      replaceDivWithTag("h3");
      return;
    }
    if (className.includes("longform-header-four")) {
      replaceDivWithTag("h4");
      return;
    }
    if (className.includes("longform-unstyled")) {
      replaceDivWithTag("p");
      return;
    }
    if (className.includes("longform-unordered-list-item")) {
      replaceDivWithTag("li");
      return;
    }
    if (className.includes("longform-ordered-list-item")) {
      replaceDivWithTag("li");
      return;
    }
    // default: div -> p with children preserved
    replaceDivWithTag("p");
  }

  // normalize spans/divs before sanitization
  Array.from(clone.querySelectorAll("span")).forEach(normalizeSpan);
  Array.from(clone.querySelectorAll("div")).forEach(normalizeDiv);
  spansToUnwrap.forEach(unwrapNode);

  // fix invalid nested paragraphs like <p>...<p>...</p>...</p>
  // by splitting into sibling paragraphs and preserving inline content.
  let nestedP = clone.querySelector("p p");
  while (nestedP) {
    const parentP = nestedP.parentElement?.closest?.("p");
    if (!parentP) break;
    const parent = parentP.parentNode;
    if (!parent) break;

    const beforeP = document.createElement("p");
    while (parentP.firstChild && parentP.firstChild !== nestedP) {
      beforeP.appendChild(parentP.firstChild);
    }

    // remove nested node from parent p for sibling placement
    if (nestedP.parentNode === parentP) {
      parentP.removeChild(nestedP);
    } else {
      nestedP.remove();
    }

    const afterP = document.createElement("p");
    while (parentP.firstChild) {
      afterP.appendChild(parentP.firstChild);
    }

    const inlineOnlyAnchor = findInlineOnlyAnchor(nestedP);

    // Link-only paragraphs created by div->p normalization should stay inline
    // when they are clearly embedded in a sentence.
    if (
      inlineOnlyAnchor &&
      hasMeaningfulContent(beforeP) &&
      hasMeaningfulContent(afterP)
    ) {
      const mergedP = document.createElement("p");
      appendChildren(mergedP, beforeP);
      if (shouldInsertInlineSpace(mergedP, nestedP)) {
        mergedP.appendChild(document.createTextNode(" "));
      }
      appendChildren(mergedP, nestedP);
      if (shouldInsertInlineSpace(mergedP, afterP)) {
        mergedP.appendChild(document.createTextNode(" "));
      }
      appendChildren(mergedP, afterP);
      parent.replaceChild(mergedP, parentP);
      nestedP = clone.querySelector("p p");
      continue;
    }

    const frag = document.createDocumentFragment();
    if (hasMeaningfulContent(beforeP)) frag.appendChild(beforeP);
    frag.appendChild(nestedP);
    if (hasMeaningfulContent(afterP)) frag.appendChild(afterP);
    parent.replaceChild(frag, parentP);

    nestedP = clone.querySelector("p p");
  }

  const walker = document.createTreeWalker(
    clone,
    NodeFilter.SHOW_ELEMENT,
    null,
    false,
  );
  function sanitizeAllowedElementAttrs(el, tag) {
    if (!el || !tag) return;
    if (tag === "A") {
      const href = el.getAttribute("href") || "";
      if (!/^https?:\/\//i.test(href)) {
        el.removeAttribute("href");
        el.removeAttribute("target");
        el.removeAttribute("rel");
      } else {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noreferrer");
      }
      const attrs = Array.from(el.attributes || []);
      for (const attr of attrs) {
        const name = attr?.name || "";
        if (name === "href" || name === "target" || name === "rel") continue;
        el.removeAttribute(name);
      }
      return;
    }
    const attrs = Array.from(el.attributes || []);
    for (const attr of attrs) {
      el.removeAttribute(attr?.name || "");
    }
  }
  sanitizeAllowedElementAttrs(clone, clone.tagName);
  const toReplace = [];
  let node;
  while ((node = walker.nextNode())) {
    const tag = node.tagName;
    if (!allowedTags.has(tag)) {
      toReplace.push(node);
      continue;
    }
    sanitizeAllowedElementAttrs(node, tag);
  }

  for (const n of toReplace) {
    unwrapNode(n);
  }

  const outerTags = new Set([
    "H1",
    "H2",
    "H3",
    "H4",
    "BLOCKQUOTE",
    "UL",
    "OL",
    "LI",
    "PRE",
    "HR",
  ]);
  let html = (
    outerTags.has(clone.tagName) ? clone.outerHTML : clone.innerHTML
  ).trim();
  // If there are no block tags, wrap lines into paragraphs
  if (!/(<p|<h1|<h2|<h3|<h4|<blockquote|<ul|<ol|<li)/i.test(html)) {
    const parts = [];
    const rawLines = html.split(/\r?\n/);
    for (const line of rawLines) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (!parts.length || parts[parts.length - 1] === "<p><br /></p>")
          continue;
        parts.push("<p><br /></p>");
        continue;
      }
      parts.push(`<p>${trimmed}</p>`);
    }
    if (parts[parts.length - 1] === "<p><br /></p>") {
      parts.pop();
    }
    const lines = parts.join("");
    html = lines || html;
  }
  return html;
}

function findNoteRoot() {
  const main = document.querySelector("main");
  return (
    main?.querySelector('[data-testid="noteContent"]') ||
    main?.querySelector(".longform-unstyled") ||
    document.querySelector('[data-testid="noteContent"]') ||
    document.querySelector(".longform-unstyled") ||
    null
  );
}

function findLongestTextNode(root) {
  const scope = root || document;
  const candidates = Array.from(scope.querySelectorAll("div[lang]"));
  let best = null;
  let bestLen = 0;
  for (const el of candidates) {
    const t = normalizeTextFromNode(el);
    if (t.length > bestLen) {
      bestLen = t.length;
      best = el;
    }
  }
  return best;
}

function extractAuthor(article) {
  const userLink = article?.querySelector('a[role="link"][href^="/"]');
  if (!userLink) return "";
  let href = userLink.getAttribute("href") || "";
  while (href.startsWith("/")) href = href.slice(1);
  const handle = href.split("/")[0];
  return handle ? `@${handle}` : "";
}

function expandArticle(article) {
  if (!article) return;
  const buttons = Array.from(
    article.querySelectorAll('[role="button"], button'),
  );
  const moreBtn = buttons.find((b) => {
    const t = (b.innerText || "").toLowerCase();
    return (
      t.includes("show more") ||
      t.includes("more") ||
      t.includes("显示更多") ||
      t.includes("展开") ||
      t.includes("更多")
    );
  });
  if (moreBtn) moreBtn.click();
}

function extractBlocks(root, postId = "") {
  if (!root) return [];
  const blocks = [];
  const seen = new Set();
  const textSelectors =
    '[data-testid="tweetText"], [data-testid="noteContent"], .longform-unstyled';
  let order = 0;
  const longformSelector =
    ".longform-header-one,.longform-header-two,.longform-header-three,.longform-header-four," +
    ".longform-header-one-narrow,.longform-header-two-narrow,.longform-header-three-narrow,.longform-header-four-narrow," +
    ".longform-blockquote,.longform-blockquote-narrow," +
    ".longform-unstyled,.longform-unstyled-narrow," +
    "ul.public-DraftStyleDefault-ul,ol.public-DraftStyleDefault-ol," +
    ".public-DraftStyleDefault-block";

  function isTextNode(node) {
    if (
      node.matches?.('[data-testid="tweetText"]') &&
      node.closest?.('[role="link"]')
    ) {
      return false;
    }
    if (
      node.closest?.(
        "h1.longform-header-one, h2.longform-header-two, h3.longform-header-three, h4.longform-header-four",
      ) &&
      !node.matches?.(
        "h1.longform-header-one, h2.longform-header-two, h3.longform-header-three, h4.longform-header-four",
      )
    ) {
      return false;
    }
    if (
      node.closest?.("blockquote.longform-blockquote") &&
      !node.matches?.("blockquote.longform-blockquote")
    ) {
      return false;
    }
    if (node.matches?.("h1,h2,h3,h4,blockquote,ul,ol,pre,hr")) return true;
    if (node.matches?.(textSelectors)) {
      // Avoid capturing entire longform container if it has rich blocks
      if (node.querySelector?.("h1,h2,h3,h4,blockquote,ul,ol,pre,hr"))
        return false;
      return true;
    }
    const longformRoot = node.closest?.(
      '[data-testid="noteContent"], .longform-unstyled',
    );
    if (longformRoot) {
      if (node.matches?.("div[lang]")) return false;
      if (node.matches?.("h1,h2,h3,h4,blockquote,ul,ol,pre,hr")) return true;
      if (
        node.matches?.(".public-DraftStyleDefault-block") &&
        !node.closest?.("h1,h2,h3,h4,blockquote,ul,ol,li,pre")
      ) {
        return true;
      }
    }
    if (node.matches?.("div[lang]")) {
      if (node.closest?.('[role="link"]')) return false;
      // avoid duplicates if already inside a known text container
      if (node.closest?.(textSelectors)) return false;
      const t = (node.innerText || "").trim();
      return t.length > 0;
    }
    return false;
  }

  function blockTop(node) {
    try {
      const rect = node.getBoundingClientRect();
      return rect.top + window.scrollY;
    } catch {
      return order++;
    }
  }

  function isMediaInsideForeignStatusContext(node) {
    if (!node) return false;
    const localContexts = [
      node.closest?.('div[role="link"]'),
      node.closest?.('[data-testid="tweet"]'),
      node.closest?.('[data-testid="cellInnerDiv"]'),
    ].filter(Boolean);
    for (const ctx of localContexts) {
      const urls = collectNormalizedStatusUrls(ctx);
      if (!urls.length) continue;
      const hasForeign = urls.some((u) => !statusUrlMatchesPostId(u, postId));
      const hasSelf = postId
        ? urls.some((u) => statusUrlMatchesPostId(u, postId))
        : false;
      if (hasForeign && !hasSelf) return true;
    }

    const containers = [];
    let cur = node;
    for (let i = 0; i < 16 && cur; i += 1) {
      containers.push(cur);
      cur = cur.parentElement;
    }
    for (const c of containers) {
      const urls = collectNormalizedStatusUrls(c);
      if (!urls.length) continue;
      const hasForeign = urls.some((u) => !statusUrlMatchesPostId(u, postId));
      const hasSelf = postId
        ? urls.some((u) => statusUrlMatchesPostId(u, postId))
        : false;
      if (hasForeign && !hasSelf) return true;
    }
    return false;
  }

  function extractLongformBlocks(scopeRoot, referenceRoot) {
    const list = [];
    const scope = scopeRoot || referenceRoot || document.body || document;
    const candidates = Array.from(scope.querySelectorAll(longformSelector));
    if (
      referenceRoot?.matches?.(longformSelector) &&
      !candidates.includes(referenceRoot)
    ) {
      candidates.unshift(referenceRoot);
    }

    for (const el of candidates) {
      // skip draft blocks that belong to longform containers (use outer container)
      if (el.matches?.(".public-DraftStyleDefault-block")) {
        if (
          el.closest?.(
            ".longform-unstyled,.longform-unstyled-narrow,.longform-header-one,.longform-header-two,.longform-header-three,.longform-header-four,.longform-blockquote,.longform-blockquote-narrow,ul.public-DraftStyleDefault-ul,ol.public-DraftStyleDefault-ol,li",
          )
        ) {
          continue;
        }
      }
      // skip list items if we already capture the ul/ol
      if (
        el.closest?.(
          "ul.public-DraftStyleDefault-ul, ol.public-DraftStyleDefault-ol",
        ) &&
        !el.matches?.(
          "ul.public-DraftStyleDefault-ul, ol.public-DraftStyleDefault-ol",
        )
      ) {
        continue;
      }
      const html = serializeFormattedHTML(el);
      const t = normalizeTextFromNode(el);
      if (html || t) {
        list.push({
          type: "html",
          html,
          text: t,
          top: blockTop(el),
          order: order++,
        });
      }
    }

    // Some longform code snippets are rendered as standalone <pre> blocks
    // outside the usual Draft block class list.
    const preNodes = Array.from(scope.querySelectorAll("pre") || []);
    for (const pre of preNodes) {
      const html = serializeFormattedHTML(pre);
      const t = normalizeTextFromNode(pre);
      if (html || t) {
        list.push({
          type: "html",
          html,
          text: t,
          top: blockTop(pre),
          order: order++,
        });
      }
    }

    // include media inside longform
    const imgs = Array.from(
      scope.querySelectorAll('img[src*="pbs.twimg.com/media"]') || [],
    );
    for (const img of imgs) {
      if (isMediaInsideForeignStatusContext(img)) continue;
      const url = img.getAttribute("src") || "";
      if (url) {
        list.push({ type: "image", url, top: blockTop(img), order: order++ });
      }
    }
    const vids = Array.from(scope.querySelectorAll("video") || []);
    for (const v of vids) {
      if (isMediaInsideForeignStatusContext(v)) continue;
      const url = v.currentSrc || v.src || "";
      if (url) {
        list.push({
          type: url.includes(".m3u8") ? "hls" : "video",
          url,
          top: blockTop(v),
          order: order++,
        });
      }
    }

    return list;
  }

  function resolveNoteRoot(rootNode) {
    const base = rootNode.matches?.(
      '[data-testid="noteContent"], .longform-unstyled',
    )
      ? rootNode
      : rootNode.querySelector?.(
          '[data-testid="noteContent"], .longform-unstyled',
        );
    if (!base) return null;

    let el = base;
    for (let i = 0; i < 6 && el; i += 1) {
      const count = el.querySelectorAll(longformSelector).length;
      if (count >= 2) return el;
      el = el.parentElement;
    }
    return base;
  }

  function dedupeSorted(list) {
    const sorted = list.sort((a, b) => a.top - b.top || a.order - b.order);
    const deduped = [];
    for (const b of sorted) {
      const t = (b.text || "").trim();
      const prev = deduped[deduped.length - 1];
      if (
        prev &&
        (b.type === "text" || b.type === "html") &&
        (prev.type === "text" || prev.type === "html") &&
        t &&
        t === (prev.text || "").trim() &&
        Math.abs((b.top || 0) - (prev.top || 0)) < 6
      ) {
        continue;
      }
      deduped.push(b);
    }
    return deduped;
  }

  const noteRoot = resolveNoteRoot(root);
  if (noteRoot) {
    const scope =
      noteRoot.closest?.("article") ||
      noteRoot.parentElement ||
      document.body ||
      document;
    let primary = dedupeSorted(extractLongformBlocks(scope, noteRoot));
    if (primary.length <= 1 && scope !== document.body) {
      const fallback = dedupeSorted(
        extractLongformBlocks(document.body, noteRoot),
      );
      if (fallback.length > primary.length) primary = fallback;
    }
    return primary;
  }

  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT,
    {
      acceptNode(node) {
        if (isTextNode(node)) return NodeFilter.FILTER_ACCEPT;
        if (node.matches?.('img[src*="pbs.twimg.com/media"]'))
          return NodeFilter.FILTER_ACCEPT;
        if (node.tagName === "VIDEO") return NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_SKIP;
      },
    },
    false,
  );
  let node;
  while ((node = walker.nextNode())) {
    if (seen.has(node)) continue;
    seen.add(node);
    if (isTextNode(node)) {
      const html = serializeFormattedHTML(node);
      const t = normalizeTextFromNode(node);
      if (html || t) {
        blocks.push({
          type: "html",
          html,
          text: t,
          top: blockTop(node),
          order: order++,
        });
      }
    } else if (node.matches?.('img[src*="pbs.twimg.com/media"]')) {
      if (isMediaInsideForeignStatusContext(node)) continue;
      const url = node.getAttribute("src") || "";
      if (url)
        blocks.push({
          type: "image",
          url,
          top: blockTop(node),
          order: order++,
        });
    } else if (node.tagName === "VIDEO") {
      if (isMediaInsideForeignStatusContext(node)) continue;
      const url = node.currentSrc || node.src || "";
      if (url)
        blocks.push({
          type: url.includes(".m3u8") ? "hls" : "video",
          url,
          top: blockTop(node),
          order: order++,
        });
    }
  }

  const sorted = blocks.sort((a, b) => a.top - b.top || a.order - b.order);
  const deduped = [];
  for (const b of sorted) {
    const t = (b.text || "").trim();
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      (b.type === "text" || b.type === "html") &&
      (prev.type === "text" || prev.type === "html") &&
      t &&
      t === (prev.text || "").trim() &&
      Math.abs((b.top || 0) - (prev.top || 0)) < 6
    ) {
      continue;
    }
    deduped.push(b);
  }
  return deduped;
}

function extractCardLink(root) {
  if (!root) return "";
  // 找到卡片区域中的链接（去重）
  const card = root.querySelector('.css-175oi2r a[href^="http"]');
  if (!card) return "";
  return card.getAttribute("href") || "";
}

function isLikelyLongformBlocks(blocks) {
  const list = Array.isArray(blocks) ? blocks : [];
  const textLikeCount = list.filter(
    (b) => b && (b.type === "text" || b.type === "html"),
  ).length;
  const htmlCount = list.filter((b) => b && b.type === "html").length;
  return textLikeCount >= 6 || htmlCount >= 4;
}

function blocksAlreadyContainUrl(blocks, targetUrl) {
  const url = String(targetUrl || "").trim();
  if (!url) return false;
  const list = Array.isArray(blocks) ? blocks : [];
  return list.some((b) => {
    if (!b) return false;
    const bucket = `${b.url || ""}\n${b.text || ""}\n${b.html || ""}`;
    return typeof bucket === "string" && bucket.includes(url);
  });
}

function normalizeXStatusUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s, location.origin);
    const host = (u.hostname || "").toLowerCase();
    if (host !== "x.com" && host !== "twitter.com" && !host.endsWith(".x.com"))
      return "";
    const m = u.pathname.match(/^\/([^/]+)\/status\/(\d+)/);
    if (!m) return "";
    const user = m[1];
    const id = m[2];
    return `https://x.com/${user}/status/${id}`;
  } catch {
    return "";
  }
}

function collectNormalizedStatusUrls(node) {
  if (!node) return [];
  const links = Array.from(
    node.querySelectorAll?.('a[href*="/status/"]') || [],
  );
  const urls = links
    .map((a) => normalizeXStatusUrl(a.getAttribute("href") || ""))
    .filter(Boolean);
  return Array.from(new Set(urls));
}

function statusUrlMatchesPostId(url, postId) {
  if (!url || !postId) return false;
  return String(url).includes(`/status/${postId}`);
}

function pickQuoteCandidateContainer(anchor) {
  if (!anchor) return null;
  return (
    anchor.closest?.('div[role="link"]') ||
    anchor.closest?.('[data-testid="tweet"]') ||
    anchor.closest?.('[data-testid="cellInnerDiv"]') ||
    anchor.closest?.("article") ||
    anchor.parentElement ||
    null
  );
}

function isQuoteCardContainer(node) {
  if (!node?.matches) return false;
  return node.matches(
    'div[role="link"], [data-testid="tweet"], [data-testid="cellInnerDiv"]',
  );
}

function nodeTop(node, fallback = Number.MAX_SAFE_INTEGER) {
  if (!node) return fallback;
  try {
    const rect = node.getBoundingClientRect();
    return rect.top + window.scrollY;
  } catch {
    return fallback;
  }
}

function extractQuotedPostCandidatesFromDom(article, postId) {
  if (!article) return [];
  const links = Array.from(
    article.querySelectorAll('a[href*="/status/"]') || [],
  );
  const byContainer = new Map();
  for (const a of links) {
    const href = a.getAttribute("href") || "";
    if (!href) continue;
    if (
      /\/analytics$/i.test(href) ||
      /\/quotes$/i.test(href) ||
      /\/photo\/\d+/i.test(href) ||
      /\/video\/\d+/i.test(href)
    ) {
      continue;
    }
    const url = normalizeXStatusUrl(href);
    if (!url) continue;
    if (postId && url.includes(`/status/${postId}`)) continue;

    const top = nodeTop(a);
    const container = pickQuoteCandidateContainer(a) || a;
    const prev = byContainer.get(container);
    if (!prev || top < prev.top) {
      byContainer.set(container, { url, top, node: a, container });
    }
  }
  const byDepth = Array.from(byContainer.values()).sort(
    (a, b) => a.top - b.top,
  );
  const flattened = [];
  for (const c of byDepth) {
    if (
      flattened.some(
        (p) =>
          isQuoteCardContainer(p.container) &&
          p.container !== c.container &&
          p.container?.contains?.(c.container),
      )
    ) {
      continue;
    }
    flattened.push(c);
  }
  const byUrl = new Map();
  for (const c of flattened) {
    const prev = byUrl.get(c.url);
    if (!prev || c.top < prev.top) byUrl.set(c.url, c);
  }
  return Array.from(byUrl.values()).sort((a, b) => a.top - b.top);
}

function extractQuotedPostUrlFromDom(article, postId) {
  const candidates = extractQuotedPostCandidatesFromDom(article, postId);
  return candidates[0]?.url || "";
}

function extractQuotedPostPreviewFromDom(article, postId, quotedUrl) {
  if (!article) return null;
  const quoteHandle = (() => {
    const m = String(quotedUrl || "").match(/x\.com\/([^/]+)\/status\/\d+/i);
    return m ? `@${m[1]}` : "";
  })();
  const candidates = Array.from(
    article.querySelectorAll('div[role="link"]') || [],
  );
  for (const el of candidates) {
    const nameNode = el.querySelector('[data-testid="User-Name"]');
    const textNode = el.querySelector('[data-testid="tweetText"]');
    if (!nameNode || !textNode) continue;
    if (el.querySelector(`a[href*="/status/${postId}"]`)) continue;

    const fullNameText = (nameNode.textContent || "").trim();
    const handleMatch = fullNameText.match(/@\w+/);
    const handle = handleMatch ? handleMatch[0] : quoteHandle;
    if (
      quoteHandle &&
      handle &&
      handle.toLowerCase() !== quoteHandle.toLowerCase()
    ) {
      continue;
    }
    const author = (fullNameText || "").replace(/@\w+.*/, "").trim();
    const text = normalizeTextFromNode(textNode);
    if (!text) continue;
    const timeText = (el.querySelector("time")?.textContent || "").trim();
    const avatarUrl = (
      el.querySelector('img[src*="profile_images"]')?.getAttribute("src") || ""
    ).trim();
    return {
      author,
      handle,
      time: timeText,
      text,
      avatarUrl,
    };
  }
  return null;
}

function extractImages(article) {
  const imgs = Array.from(
    article?.querySelectorAll('img[src*="pbs.twimg.com/media"]') || [],
  );
  return imgs
    .map((img) => img.src)
    .filter(Boolean)
    .map((url) => ({ type: "image", url }));
}

function extractVideos(article) {
  const vids = Array.from(article?.querySelectorAll("video") || []);
  return vids
    .map((v) => v.currentSrc || v.src)
    .filter(Boolean)
    .map((url) => ({
      type: url.includes(".m3u8") ? "hls" : "video",
      url,
    }));
}

function isPlayableTweetVideoUrl(url) {
  const raw = String(url || "").trim();
  if (!raw || raw.startsWith("blob:")) return false;
  let u;
  try {
    u = new URL(raw, location.href);
  } catch {
    return false;
  }
  const host = (u.hostname || "").toLowerCase();
  const path = (u.pathname || "").toLowerCase();
  const isPlayableExt = path.includes(".mp4") || path.includes(".m3u8");
  if (!isPlayableExt) return false;
  // Exclude site/common assets like abs.twimg.com/sticky/videos/*
  const isTweetVideoHost = host === "video.twimg.com";
  const isTweetVideoPath =
    path.includes("/ext_tw_video/") ||
    path.includes("/amplify_video/") ||
    path.includes("/tweet_video/");
  return isTweetVideoHost || isTweetVideoPath;
}

function toVideoPair(url) {
  if (!isPlayableTweetVideoUrl(url)) return null;
  const raw = String(url || "");
  return raw.toLowerCase().includes(".m3u8")
    ? { mp4: "", hls: raw }
    : { mp4: raw, hls: "" };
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

/** 从单个 media 得到最佳视频 URL（优先 MP4，否则 HLS），用于与 getMediaOriginalUrl 行为一致 */
function getMediaOriginalUrl(media) {
  if (!media) return "";
  const type = (
    media.type ||
    media.media_type ||
    media.mediaType ||
    ""
  ).toLowerCase();
  if (type !== "video" && type !== "animated_gif" && type !== "animatedgif") {
    return media.media_url_https || media.mediaUrlHttps || media.url || "";
  }
  const variants = getVariantsFromMedia(media);
  const { mp4, hls } = getBestVideoUrlsFromVariants(variants);
  return mp4 || hls || media.media_url_https || media.mediaUrlHttps || "";
}

function extractVideoUrlsFromSyndication(json) {
  if (!json) return [];
  const mediaList =
    json.mediaDetails ||
    json.media_details ||
    json?.extended_entities?.media ||
    json?.entities?.media ||
    json?.media ||
    [];
  if (!Array.isArray(mediaList)) return [];
  const results = [];
  for (const m of mediaList) {
    if (!m) continue;
    const type = (m.type || m.media_type || m.mediaType || "").toLowerCase();
    if (type !== "video" && type !== "animated_gif" && type !== "animatedgif")
      continue;
    const variants = getVariantsFromMedia(m);
    const { mp4, hls } = getBestVideoUrlsFromVariants(variants);
    if (mp4 || hls) {
      results.push({ mp4, hls });
    }
  }
  return results;
}

function extractVideoUrlsFromPerformance() {
  const entries = performance.getEntriesByType("resource") || [];
  const urls = entries.map((e) => e.name).filter((u) => typeof u === "string");
  const uniq = Array.from(new Set(urls));
  const result = uniq.map((u) => toVideoPair(u)).filter(Boolean);
  if (result.length > 0) {
    console.log(
      `[Eagle X] 从 Performance API 获取到 ${result.length} 个视频 URL`,
    );
  }
  return result;
}

function extractVideoUrlsFromMeta() {
  const metas = Array.from(
    document.querySelectorAll("meta[property], meta[name]"),
  );
  const urls = metas
    .map((m) => m.getAttribute("content") || "")
    .filter((u) => typeof u === "string");
  const uniq = Array.from(new Set(urls));
  const result = uniq.map((u) => toVideoPair(u)).filter(Boolean);
  if (result.length > 0) {
    console.log(`[Eagle X] 从 Meta 标签获取到 ${result.length} 个视频 URL`);
  }
  return result;
}

function extractVideoUrlsFromHtml() {
  // 从页面 HTML 中直接提取视频 URL（最后手段）
  const html = document.documentElement.outerHTML;
  const videoPatterns = [
    /https?:\/\/video\.twimg\.com\/[^"'\\s>]+?\.(mp4|m3u8)[^"'\\s>]*/gi,
    /https?:\/\/video\.twimg\.com\/ext_tw_video\/[^"'\\s>]+/gi,
  ];
  const urls = new Set();
  for (const pattern of videoPatterns) {
    const matches = html.match(pattern) || [];
    matches.forEach((m) => urls.add(m));
  }
  const result = Array.from(urls)
    .map((u) => toVideoPair(u))
    .filter(Boolean);
  if (result.length > 0) {
    console.log(`[Eagle X] 从 HTML 源码提取到 ${result.length} 个视频 URL`);
  }
  return result;
}

function extractVideoUrlsFromEmbeddedJson() {
  // 从内嵌脚本中的转义 URL 提取（例如 https:\/\/video.twimg.com\/...）
  const scripts = Array.from(document.querySelectorAll("script") || []);
  const urls = new Set();
  const escapedRe =
    /https?:\\\/\\\/(?:video\.twimg\.com|[^\\/"'\s>]*twimg\.com)\\\/[^"'\\\s>]+/gi;
  const plainRe =
    /https?:\/\/(?:video\.twimg\.com|[^/"'\s>]*twimg\.com)\/[^"'\s>]+/gi;

  for (const s of scripts) {
    const txt = s.textContent || "";
    if (!txt) continue;
    const decodedTxt = txt
      .replace(/\\u002f/gi, "/")
      .replace(/\\u003a/gi, ":")
      .replace(/\\u0026/gi, "&")
      .replace(/\\\//g, "/");

    const escapedMatches = txt.match(escapedRe) || [];
    for (const m of escapedMatches) {
      const url = m.replace(/\\\//g, "/");
      if (isPlayableTweetVideoUrl(url)) {
        urls.add(url);
      }
    }

    const plainMatches = txt.match(plainRe) || [];
    for (const u of plainMatches) {
      if (isPlayableTweetVideoUrl(u)) {
        urls.add(u);
      }
    }

    const decodedMatches = decodedTxt.match(plainRe) || [];
    for (const u of decodedMatches) {
      if (isPlayableTweetVideoUrl(u)) {
        urls.add(u);
      }
    }
  }

  const result = Array.from(urls)
    .map((u) => toVideoPair(u))
    .filter(Boolean);
  if (result.length > 0) {
    console.log(`[Eagle X] 从嵌入脚本提取到 ${result.length} 个视频 URL`);
  }
  return result;
}

async function triggerVideoLoad() {
  const videos = Array.from(document.querySelectorAll("video") || []);
  if (!videos.length) return;
  const sorted = videos
    .map((v) => {
      let score = 0;
      try {
        const rect = v.getBoundingClientRect();
        score = Math.abs(rect.top + rect.height / 2 - window.innerHeight / 2);
      } catch {}
      return { v, score };
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, 6)
    .map((x) => x.v);

  for (const v of sorted) {
    try {
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      if (typeof v.load === "function") v.load();
      const p = v.play();
      if (p && typeof p.then === "function") {
        await Promise.race([p, new Promise((r) => setTimeout(r, 900))]);
      } else {
        await new Promise((r) => setTimeout(r, 900));
      }
    } catch {
      // ignore autoplay restrictions
    }
    try {
      v.pause();
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
}

function isExpectedSyndicationMiss(errorMessage) {
  const msg = String(errorMessage || "").toLowerCase();
  if (!msg) return false;
  return (
    msg.includes("empty payload") ||
    msg.includes("http 404") ||
    msg.includes("http 204") ||
    msg.includes("invalid postid")
  );
}

async function resolveVideoUrlsFromSyndication(postId) {
  if (!postId) return [];
  try {
    // 通过 background script 代理请求（绕过 CORS）
    const result = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: "EAGLE_X_FETCH_SYNDICATION", postId },
        (response) => {
          if (chrome.runtime.lastError) {
            console.warn(`[Eagle X] 消息传递失败:`, chrome.runtime.lastError);
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false, error: "no response" });
          }
        },
      );
    });

    if (!result.ok) {
      if (!isExpectedSyndicationMiss(result.error)) {
        console.warn(`[Eagle X] Syndication API 请求失败: ${result.error}`);
      }
      return [];
    }

    const json = result.data;
    const urls = extractVideoUrlsFromSyndication(json);
    if (urls.length > 0) {
      console.log(
        `[Eagle X] 从 Syndication API 获取到 ${urls.length} 个视频 URL`,
      );
    }
    return urls;
  } catch (e) {
    console.warn(`[Eagle X] Syndication API 请求异常:`, e);
    return [];
  }
}

async function resolveQuoteEmbedHtmlFromOEmbed(url) {
  const target = normalizeXStatusUrl(url);
  if (!target) return "";
  try {
    const result = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: "EAGLE_X_FETCH_OEMBED", url: target },
        (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false, error: "no response" });
          }
        },
      );
    });
    if (!result.ok) return "";
    const html = String(result?.data?.html || "").trim();
    return html || "";
  } catch {
    return "";
  }
}

/** 向页面内注入脚本请求当前推文的视频 URL（GraphQL 拦截缓存），超时返回 [] */
function resolveVideoUrlsFromGraphQL(postId, timeoutMs) {
  const timeout = timeoutMs ?? 800;
  return new Promise((resolve) => {
    if (!postId) {
      resolve([]);
      return;
    }
    const VIDEO_URLS = "EAGLE_X_VIDEO_URLS";

    const handler = (ev) => {
      if (ev.data?.type !== VIDEO_URLS || ev.data?.postId !== postId) return;
      window.removeEventListener("message", handler);
      resolve(Array.isArray(ev.data.urls) ? ev.data.urls : []);
    };

    window.addEventListener("message", handler);
    window.postMessage({ type: "EAGLE_X_GET_VIDEO_URLS", postId }, "*");

    setTimeout(() => {
      window.removeEventListener("message", handler);
      resolve([]);
    }, timeout);
  });
}

/** 带重试的 GraphQL 视频 URL 获取（先短超时，若无结果再等 300ms 请求一次） */
async function resolveVideoUrlsFromGraphQLWithRetry(postId) {
  let urls = await resolveVideoUrlsFromGraphQL(postId, 500);
  if (urls.length > 0) return urls;
  await new Promise((r) => setTimeout(r, 300));
  urls = await resolveVideoUrlsFromGraphQL(postId, 800);
  return urls;
}

function resolveQuoteUrlFromGraphQL(postId, timeoutMs) {
  const timeout = timeoutMs ?? 800;
  return new Promise((resolve) => {
    if (!postId) {
      resolve("");
      return;
    }
    const QUOTE_URL = "EAGLE_X_QUOTE_URL";

    const handler = (ev) => {
      if (ev.data?.type !== QUOTE_URL || ev.data?.postId !== postId) return;
      window.removeEventListener("message", handler);
      resolve(String(ev.data?.url || ""));
    };

    window.addEventListener("message", handler);
    window.postMessage({ type: "EAGLE_X_GET_QUOTE_URL", postId }, "*");

    setTimeout(() => {
      window.removeEventListener("message", handler);
      resolve("");
    }, timeout);
  });
}

async function resolveQuoteUrlFromGraphQLWithRetry(postId) {
  let url = await resolveQuoteUrlFromGraphQL(postId, 500);
  if (url) return url;
  await new Promise((r) => setTimeout(r, 300));
  url = await resolveQuoteUrlFromGraphQL(postId, 800);
  return url;
}

function fetchBookmarkPageFromGraphQL({ cursor = "", count = 100, timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    ensureGraphQLInterceptorInjected();
    const requestId = `bookmark_page_${Date.now()}_${++eagleXGraphqlRequestSeq}`;
    const RESPONSE_TYPE = "EAGLE_X_BOOKMARKS_PAGE";
    const timeout = Math.max(2000, Number(timeoutMs) || 20000);
    let settled = false;
    let timer = 0;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("message", handler);
      resolve(result);
    };

    const handler = (ev) => {
      if (
        ev.source !== window ||
        ev.data?.type !== RESPONSE_TYPE ||
        ev.data?.requestId !== requestId
      ) {
        return;
      }
      finish(
        ev.data?.ok
          ? {
              ok: true,
              items: Array.isArray(ev.data?.items) ? ev.data.items : [],
              nextCursor: String(ev.data?.nextCursor || ""),
            }
          : {
              ok: false,
              error: String(ev.data?.error || "bookmark timeline fetch failed"),
            },
      );
    };

    window.addEventListener("message", handler);
    waitForGraphQLInterceptorReady().then(() => {
      window.postMessage(
        {
          type: "EAGLE_X_FETCH_BOOKMARKS_PAGE",
          requestId,
          cursor: String(cursor || ""),
          count: Math.max(1, Math.min(100, Number(count) || 100)),
        },
        "*",
      );
    });

    timer = setTimeout(() => {
      finish({
        ok: false,
        error: "bookmark timeline request timed out",
      });
    }, timeout);
  });
}

function applyResolvedVideoUrls(media, blocks, videoUrls) {
  if (!videoUrls?.length) {
    // 即使没有获取到真实 URL，也要标记 blob URL，以便后续处理
    (media || []).forEach((m) => {
      if (
        m &&
        (m.type === "video" || m.type === "hls") &&
        String(m.url || "").startsWith("blob:")
      ) {
        // 保留 blob URL 但标记为需要处理
        m._needsResolve = true;
      }
    });
    (blocks || []).forEach((b) => {
      if (
        b &&
        (b.type === "video" || b.type === "hls") &&
        String(b.url || "").startsWith("blob:")
      ) {
        b._needsResolve = true;
      }
    });
    return;
  }

  // 收集所有需要替换的 blob URL
  const blobItems = [];
  (media || []).forEach((m) => {
    if (
      m &&
      (m.type === "video" || m.type === "hls") &&
      String(m.url || "").startsWith("blob:")
    ) {
      blobItems.push({ target: m, isMedia: true });
    }
  });
  (blocks || []).forEach((b) => {
    if (
      b &&
      (b.type === "video" || b.type === "hls") &&
      String(b.url || "").startsWith("blob:")
    ) {
      blobItems.push({ target: b, isMedia: false });
    }
  });

  // 为每个 blob URL 分配一个真实 URL（循环使用）
  blobItems.forEach((item, idx) => {
    const videoUrl = videoUrls[idx % videoUrls.length];
    const realUrl = videoUrl.mp4 || videoUrl.hls;
    if (realUrl) {
      item.target.url = realUrl;
      item.target.type = realUrl.includes(".m3u8") ? "hls" : "video";
    }
  });

  // 同时处理非 blob 的 URL（确保类型正确）
  (media || []).forEach((m) => {
    if (
      m &&
      (m.type === "video" || m.type === "hls") &&
      !String(m.url || "").startsWith("blob:")
    ) {
      // 确保类型与 URL 匹配
      if (m.url.includes(".m3u8")) {
        m.type = "hls";
      } else if (m.url.includes("video.twimg.com")) {
        m.type = "video";
      }
    }
  });
}

function getBoundingRect(article) {
  if (!article?.getBoundingClientRect) return null;
  return buildCaptureRectFromClientRect(article.getBoundingClientRect());
}

function buildCaptureRectFromClientRect(rect) {
  if (!rect) return null;
  const CAPTURE_TOP_GAP = 53;
  const y = Math.max(0, rect.y - CAPTURE_TOP_GAP);
  const extraTop = Math.max(0, rect.y - y);
  const targetHeight = rect.height + extraTop;
  const maxHeight = Math.min(
    targetHeight,
    Math.floor(window.innerHeight * 0.9),
  );
  return {
    x: rect.x,
    y,
    width: rect.width,
    height: maxHeight,
    dpr: window.devicePixelRatio || 1,
    viewportWidth:
      window.innerWidth || document.documentElement.clientWidth || 0,
    viewportHeight:
      window.innerHeight || document.documentElement.clientHeight || 0,
  };
}

async function ensureArticleVisibleForCapture(article) {
  if (!article) return;
  const topSafe = 53;
  const bottomSafe = 16;
  const rect = article.getBoundingClientRect();
  const viewportHeight =
    window.innerHeight || document.documentElement.clientHeight || 0;
  if (!viewportHeight) return;

  const topOverflow = rect.top < topSafe;
  const bottomOverflow = rect.bottom > viewportHeight - bottomSafe;
  if (!topOverflow && !bottomOverflow) return;

  const targetTop = Math.max(0, window.scrollY + rect.top - topSafe);
  window.scrollTo({ top: targetTop, behavior: "auto" });
  await new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function firstSentence(text) {
  const t = (text || "").trim();
  if (!t) return "";
  // avoid lookbehind for compatibility
  const idx = t.search(/[。！？.!?]/);
  if (idx === -1) return t;
  return t.slice(0, idx + 1).trim();
}

function firstSentences(text, count = 1) {
  const t = String(text || "").trim();
  if (!t) return "";
  let seen = 0;
  for (let i = 0; i < t.length; i += 1) {
    if (!/[。！？.!?]/.test(t[i])) continue;
    seen += 1;
    if (seen >= count) return t.slice(0, i + 1).trim();
  }
  return t;
}

function shortTitle(text) {
  const s = cleanTitle(firstSentence(text).replace(/\s+/g, " ").trim());
  if (s.length <= 50) return s;
  return `${s.slice(0, 50)}...`;
}

function shortThreadsTitle(text) {
  const s = cleanTitle(firstSentences(text, 2).replace(/\s+/g, " ").trim());
  if (!s) return "";
  if (s.length <= 70) return s;
  return `${s.slice(0, 70)}...`;
}

function cleanTitle(text) {
  return (text || "")
    .replace(/^\(\d+\)\s*/, "")
    .replace(/^（\d+）\s*/, "")
    .trim();
}

function isInvalidTemplateTitle(raw) {
  const t = cleanTitle(String(raw || "").trim());
  if (!t) return true;
  return (
    /^\{\{\s*[^{}]+\s*\}\}$/.test(t) || /^\$\{\s*[^{}]+\s*\}$/.test(t)
  );
}

function splitSingleBoundaryBilingualTitle(text) {
  const t = (text || "").trim();
  if (!t || t.includes("\n")) return t;
  const hasLatin = /[A-Za-z]/.test(t);
  const hasCjk = /[\u4e00-\u9fff]/.test(t);
  if (!hasLatin || !hasCjk) return t;
  const boundaries =
    t.match(/[A-Za-z0-9][\u4e00-\u9fff]|[\u4e00-\u9fff][A-Za-z0-9]/g) || [];
  if (boundaries.length !== 1) return t;
  return t
    .replace(/([A-Za-z0-9])([\u4e00-\u9fff])/, "$1\n$2")
    .replace(/([\u4e00-\u9fff])([A-Za-z0-9])/, "$1\n$2");
}

function extractArticleTitle(root) {
  const titleNode =
    root?.querySelector?.('[data-testid="twitter-article-title"]') ||
    document.querySelector('[data-testid="twitter-article-title"]');
  if (!titleNode) return "";
  const clone = titleNode.cloneNode(true);
  // Preserve visual line breaks from DOM (e.g. translated <font><br>...</font>)
  Array.from(clone.querySelectorAll("br")).forEach((br) =>
    br.replaceWith(document.createTextNode("\n")),
  );
  let t = (clone.textContent || "").trim();
  t = t
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  t = splitSingleBoundaryBilingualTitle(t);
  return cleanTitle(t);
}

function extractYouTubeVideoId() {
  const normalizeId = (raw) =>
    String(raw || "")
      .trim()
      .replace(/[^\w-]/g, "");

  const host = (location.hostname || "").toLowerCase();
  const pathname = location.pathname || "";
  const params = new URLSearchParams(location.search || "");
  if (host === "youtu.be") {
    const id = normalizeId(pathname.replace(/^\/+/, "").split("/")[0] || "");
    if (id) return id;
  }
  if (pathname === "/watch") {
    const id = normalizeId(params.get("v") || "");
    if (id) return id;
  }
  if (pathname.startsWith("/shorts/")) {
    const id = normalizeId(
      pathname.replace("/shorts/", "").split("/")[0] || "",
    );
    if (id) return id;
  }
  if (pathname.startsWith("/live/")) {
    const id = normalizeId(pathname.replace("/live/", "").split("/")[0] || "");
    if (id) return id;
  }
  const fromUrl = normalizeId(params.get("v") || "");
  if (fromUrl) return fromUrl;

  const shortlink = String(
    document.querySelector("link[rel='shortlinkUrl']")?.getAttribute("href") ||
      "",
  ).trim();
  if (shortlink) {
    try {
      const u = new URL(shortlink);
      const fromShortlink = normalizeId(u.searchParams.get("v") || "");
      if (fromShortlink) return fromShortlink;
    } catch {}
  }

  const moviePlayer = document.getElementById("movie_player");
  try {
    const fromPlayerApi = normalizeId(moviePlayer?.getVideoData?.()?.video_id);
    if (fromPlayerApi) return fromPlayerApi;
  } catch {}

  const fromWatchFlexy = normalizeId(
    document.querySelector("ytd-watch-flexy")?.getAttribute("video-id") || "",
  );
  if (fromWatchFlexy) return fromWatchFlexy;

  const fromPlayerResponse = normalizeId(
    getYouTubeInitialPlayerResponse()?.videoDetails?.videoId || "",
  );
  if (fromPlayerResponse) return fromPlayerResponse;

  return "";
}

function extractYouTubeSiParam() {
  const params = new URLSearchParams(location.search || "");
  const fromUrl = params.get("si") || "";
  if (fromUrl) return fromUrl;
  const shortlink = document.querySelector("link[rel='shortlinkUrl']");
  const href = String(shortlink?.getAttribute("href") || "").trim();
  if (!href) return "";
  try {
    const u = new URL(href);
    return u.searchParams.get("si") || "";
  } catch {
    return "";
  }
}

function extractYouTubeTitle() {
  const selectors = [
    "ytd-watch-metadata h1 yt-formatted-string",
    "h1.ytd-watch-metadata yt-formatted-string",
    "h1.title yt-formatted-string",
    "h1.title",
    "meta[property='og:title']",
    "meta[name='title']",
  ];
  for (const sel of selectors) {
    const node = document.querySelector(sel);
    if (!node) continue;
    const t =
      node.tagName === "META"
        ? node.getAttribute("content") || ""
        : node.textContent || "";
    const clean = cleanTitle(String(t || "").trim());
    if (clean) return clean;
  }
  return cleanTitle(document.title.replace(/\s*-\s*YouTube\s*$/i, "").trim());
}

function extractYouTubeAuthor() {
  const selectors = [
    "#owner #channel-name a",
    "ytd-watch-metadata #owner a",
    "ytd-channel-name a",
    "meta[name='author']",
  ];
  for (const sel of selectors) {
    const node = document.querySelector(sel);
    if (!node) continue;
    const value =
      node.tagName === "META"
        ? node.getAttribute("content") || ""
        : node.textContent || "";
    const t = String(value || "").trim();
    if (t) return t;
  }
  return "";
}

var cachedYouTubeInitialPlayerResponse = undefined;
var cachedYouTubeInitialPlayerResponseKey = "";
var cachedYouTubeInitialData = undefined;
var cachedYouTubeInitialDataKey = "";
var cachedYouTubeInitialCommand = undefined;
var cachedYouTubeInitialCommandKey = "";

function findYouTubeInitialPlayerResponseInScripts(expectedVideoId) {
  const wantedId = String(expectedVideoId || "").trim();
  let fallback = null;
  const scripts = Array.from(document.querySelectorAll("script") || []);
  for (const script of scripts) {
    const text = String(script.textContent || script.innerText || "");
    if (!text || !text.includes("ytInitialPlayerResponse")) continue;
    const keyIndex = text.indexOf("ytInitialPlayerResponse");
    if (keyIndex < 0) continue;
    const braceIndex = text.indexOf("{", keyIndex);
    if (braceIndex < 0) continue;
    try {
      const parsed = parseJsonObjectFromText(text, braceIndex);
      if (!parsed?.videoDetails) continue;
      const parsedId = String(parsed.videoDetails.videoId || "").trim();
      if (wantedId) {
        if (parsedId && parsedId === wantedId) {
          return parsed;
        }
        continue;
      }
      if (!fallback) fallback = parsed;
    } catch {}
  }
  return wantedId ? null : fallback;
}

function getYouTubeInitialPlayerResponse() {
  const pageKey = `${location.pathname || ""}${location.search || ""}`;

  const fromGlobal =
    globalThis?.ytInitialPlayerResponse &&
    typeof globalThis.ytInitialPlayerResponse === "object"
      ? globalThis.ytInitialPlayerResponse
      : null;
  if (fromGlobal?.videoDetails) {
    cachedYouTubeInitialPlayerResponse = fromGlobal;
    cachedYouTubeInitialPlayerResponseKey = pageKey;
    return fromGlobal;
  }

  if (
    cachedYouTubeInitialPlayerResponse !== undefined &&
    cachedYouTubeInitialPlayerResponseKey === pageKey
  ) {
    return cachedYouTubeInitialPlayerResponse;
  }

  const parsed = findYouTubeInitialPlayerResponseInScripts("");
  if (parsed?.videoDetails) {
    cachedYouTubeInitialPlayerResponse = parsed;
    cachedYouTubeInitialPlayerResponseKey = pageKey;
    return parsed;
  }

  cachedYouTubeInitialPlayerResponse = null;
  cachedYouTubeInitialPlayerResponseKey = pageKey;
  return null;
}

function getYouTubeInitialData() {
  const pageKey = `${location.pathname || ""}${location.search || ""}`;
  const fromGlobal =
    globalThis?.ytInitialData && typeof globalThis.ytInitialData === "object"
      ? globalThis.ytInitialData
      : null;
  if (fromGlobal && typeof fromGlobal === "object") {
    cachedYouTubeInitialData = fromGlobal;
    cachedYouTubeInitialDataKey = pageKey;
    return fromGlobal;
  }
  if (
    cachedYouTubeInitialData !== undefined &&
    cachedYouTubeInitialDataKey === pageKey
  ) {
    return cachedYouTubeInitialData;
  }

  const scripts = Array.from(document.querySelectorAll("script") || []);
  const markers = [
    "var ytInitialData =",
    "window['ytInitialData'] =",
    'window["ytInitialData"] =',
    "ytInitialData =",
  ];
  for (const script of scripts) {
    const text = String(script.textContent || script.innerText || "");
    if (!text || !text.includes("ytInitialData")) continue;
    for (const marker of markers) {
      const markerIndex = text.indexOf(marker);
      if (markerIndex < 0) continue;
      const braceIndex = text.indexOf("{", markerIndex + marker.length);
      if (braceIndex < 0) continue;
      try {
        const parsed = parseJsonObjectFromText(text, braceIndex);
        if (parsed && typeof parsed === "object") {
          cachedYouTubeInitialData = parsed;
          cachedYouTubeInitialDataKey = pageKey;
          return parsed;
        }
      } catch {}
    }
  }

  cachedYouTubeInitialData = null;
  cachedYouTubeInitialDataKey = pageKey;
  return null;
}

function getYouTubeInitialCommand() {
  const pageKey = `${location.pathname || ""}${location.search || ""}`;
  const fromGlobal =
    globalThis?.ytCommand && typeof globalThis.ytCommand === "object"
      ? globalThis.ytCommand
      : null;
  if (fromGlobal && typeof fromGlobal === "object") {
    cachedYouTubeInitialCommand = fromGlobal;
    cachedYouTubeInitialCommandKey = pageKey;
    return fromGlobal;
  }

  if (
    cachedYouTubeInitialCommand !== undefined &&
    cachedYouTubeInitialCommandKey === pageKey
  ) {
    return cachedYouTubeInitialCommand;
  }

  const scripts = Array.from(document.querySelectorAll("script") || []);
  const markers = [
    "window['ytCommand'] =",
    'window["ytCommand"] =',
    "var ytCommand =",
    "ytCommand =",
  ];
  for (const script of scripts) {
    const text = String(script.textContent || script.innerText || "");
    if (!text || !text.includes("ytCommand")) continue;
    for (const marker of markers) {
      const markerIndex = text.indexOf(marker);
      if (markerIndex < 0) continue;
      const braceIndex = text.indexOf("{", markerIndex + marker.length);
      if (braceIndex < 0) continue;
      try {
        const parsed = parseJsonObjectFromText(text, braceIndex);
        if (parsed && typeof parsed === "object") {
          cachedYouTubeInitialCommand = parsed;
          cachedYouTubeInitialCommandKey = pageKey;
          return parsed;
        }
      } catch {}
    }
  }

  cachedYouTubeInitialCommand = null;
  cachedYouTubeInitialCommandKey = pageKey;
  return null;
}

function getYouTubeInitialCommandVideoId() {
  const cmd = getYouTubeInitialCommand();
  return String(cmd?.watchEndpoint?.videoId || "")
    .trim()
    .replace(/[^\w-]/g, "");
}

function getYouTubePlayerResponseForVideo(videoId) {
  const wantedId = String(videoId || "").trim();
  const parsed = getYouTubeInitialPlayerResponse();
  if (!parsed?.videoDetails) {
    if (!wantedId) return null;
    return findYouTubeInitialPlayerResponseInScripts(wantedId);
  }

  const currentId = String(parsed.videoDetails.videoId || "").trim();
  if (!wantedId) return parsed;
  if (currentId && currentId === wantedId) return parsed;

  const matchedFromScripts =
    findYouTubeInitialPlayerResponseInScripts(wantedId);
  if (matchedFromScripts?.videoDetails) return matchedFromScripts;

  // 保底返回一个完整 playerResponse，优先完整文案而不是截断 DOM。
  return parsed;
}

function getMatchedYouTubePlayerResponseForVideo(videoId) {
  const wantedId = String(videoId || "").trim();
  if (!wantedId) return getYouTubeInitialPlayerResponse();
  const parsed = getYouTubeInitialPlayerResponse();
  const currentId = String(parsed?.videoDetails?.videoId || "").trim();
  if (currentId && currentId === wantedId) return parsed;
  const matchedFromScripts =
    findYouTubeInitialPlayerResponseInScripts(wantedId);
  if (matchedFromScripts?.videoDetails) return matchedFromScripts;
  return null;
}

function looksLikeTruncatedYouTubeDescription(text) {
  const t = String(text || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!t) return false;
  const compact = t.replace(/[ \t]+/g, " ");
  if (
    /(?:\.\.\.|…)\s*(?:more|read more|show more|更多|展开|顯示更多|显示更多)\b/i.test(
      compact,
    )
  ) {
    return true;
  }
  if (
    /\n(?:\.\.\.|…)\s*(?:more|read more|show more|更多|展开|顯示更多|显示更多)\b/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/\.\.\.\s*more\b/i.test(compact)) return true;
  if (/(?:^|\n)\s*(?:\.\.\.|…)\s*(?:$|\n)/.test(t)) return true;
  return false;
}

function readYouTubeTextObject(obj) {
  if (!obj) return "";
  if (typeof obj === "string") return obj.trim();
  if (typeof obj?.simpleText === "string") {
    return String(obj.simpleText).trim();
  }
  if (Array.isArray(obj?.runs)) {
    return obj.runs
      .map((run) => String(run?.text || ""))
      .join("")
      .trim();
  }
  return "";
}

function extractYouTubeDescriptionFromPlayerResponse(videoId) {
  const playerResponse = getMatchedYouTubePlayerResponseForVideo(videoId);
  if (!playerResponse) return "";
  const candidates = [
    playerResponse?.videoDetails?.shortDescription,
    readYouTubeTextObject(
      playerResponse?.microformat?.playerMicroformatRenderer?.description,
    ),
  ];
  for (const candidate of candidates) {
    const t = String(candidate || "")
      .replace(/\r\n?/g, "\n")
      .trim();
    if (t) return t;
  }
  return "";
}

function extractYouTubeDescriptionFromInitialData(videoId) {
  const wantedId = String(videoId || "")
    .trim()
    .replace(/[^\w-]/g, "");
  const commandVideoId = getYouTubeInitialCommandVideoId();
  if (wantedId) {
    // 只接受与当前 URL/videoId 一致的 structured description，避免播放列表串内容。
    if (!commandVideoId || commandVideoId !== wantedId) return "";
  }

  const data = getYouTubeInitialData();
  if (!data || typeof data !== "object") return "";

  const candidates = [];
  const pushText = (raw) => {
    const t = String(raw || "")
      .replace(/\r\n?/g, "\n")
      .trim();
    if (!t) return;
    if (!candidates.includes(t)) candidates.push(t);
  };

  const panels = Array.isArray(data?.engagementPanels)
    ? data.engagementPanels
    : [];
  for (const panel of panels) {
    const renderer = panel?.engagementPanelSectionListRenderer;
    const targetId = String(renderer?.targetId || "").toLowerCase();
    const panelIdentifier = String(
      renderer?.panelIdentifier || "",
    ).toLowerCase();
    if (
      !targetId.includes("description") &&
      !panelIdentifier.includes("description")
    ) {
      continue;
    }
    const items = Array.isArray(
      renderer?.content?.structuredDescriptionContentRenderer?.items,
    )
      ? renderer.content.structuredDescriptionContentRenderer.items
      : [];
    for (const item of items) {
      const body = item?.expandableVideoDescriptionBodyRenderer;
      if (body) {
        pushText(body?.attributedDescriptionBodyText?.content);
        pushText(readYouTubeTextObject(body?.descriptionBodyText));
        pushText(readYouTubeTextObject(body?.description));
      }
      const header = item?.videoDescriptionHeaderRenderer;
      if (header) {
        pushText(readYouTubeTextObject(header?.description));
      }
    }
  }

  if (candidates.length) {
    candidates.sort((a, b) => b.length - a.length);
    return candidates[0];
  }
  return "";
}

function extractYouTubeDescription(videoId) {
  function isNoDescriptionPlaceholder(text) {
    const t = String(text || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (!t) return false;
    return t.includes("no description has been added to this video.");
  }

  function trimYouTubeAskSection(text) {
    const input = String(text || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/\r\n?/g, "\n");
    if (!input) return "";

    const askBlockRe =
      /(?:^|\n)\s*Ask\s*(?:\n|\s+)+Get answers,\s*explore topics,\s*and more\b/i;
    const askBlockMatch = input.match(askBlockRe);
    if (askBlockMatch && Number.isInteger(askBlockMatch.index)) {
      return input
        .slice(0, askBlockMatch.index)
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }

    const askHintRe = /(?:^|\n)\s*Get answers,\s*explore topics,\s*and more\b/i;
    const askHintMatch = input.match(askHintRe);
    if (!askHintMatch || !Number.isInteger(askHintMatch.index)) {
      // 兜底：有时仅出现 Ask questions 按钮文案
      const askQuestionOnlyMatch = input.match(/(?:^|\n)\s*Ask questions\b/i);
      if (
        !askQuestionOnlyMatch ||
        !Number.isInteger(askQuestionOnlyMatch.index)
      ) {
        return input.trim();
      }
      return input
        .slice(0, askQuestionOnlyMatch.index)
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }

    let cutAt = askHintMatch.index;
    const before = input.slice(0, cutAt);
    const askLineMatch = before.match(/\n[ \t]*Ask[ \t]*$/i);
    if (askLineMatch && Number.isInteger(askLineMatch.index)) {
      cutAt = askLineMatch.index;
    }

    return input
      .slice(0, cutAt)
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function trimYouTubeNonDescriptionTail(text) {
    const input = String(text || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/\r\n?/g, "\n");
    if (!input) return "";

    const matches = [];
    const collect = (re) => {
      const m = input.match(re);
      if (!m || !Number.isInteger(m.index)) return;
      let idx = m.index;
      if (idx > 0 && input[idx] === "\n") idx += 1;
      matches.push(idx);
    };

    // 推荐/信息面板：Shorts remixing this video
    collect(/(?:^|\n)\s*Shorts\s+remixing\s+this\s+video\b/i);
    collect(/\bShorts\s+remixing\s+this\s+video\b/i);
    collect(/(?:^|\n)\s*使用此影片重新混音的\s*Shorts\b/i);
    collect(/(?:^|\n)\s*以这部视频为素材制作的\s*Shorts\b/i);

    // 音乐信息面板：Music + N songs
    collect(/(?:^|\n)\s*Music\s*\n\s*\d+\s+songs?\b/i);
    collect(/\bMusic\s+\d+\s+songs?\b/i);
    collect(/(?:^|\n)\s*音乐\s*\n\s*\d+\s*首歌\b/i);
    collect(/\b音乐\s+\d+\s*首歌\b/i);

    // Ask 面板（视频结尾常见）
    collect(
      /(?:^|\n)\s*Ask\s*(?:\n|\s+)+Get answers,\s*explore topics,\s*and more\b/i,
    );
    collect(/\bAsk\s+Get answers,\s*explore topics,\s*and more\b/i);
    collect(/(?:^|\n)\s*Ask questions\b/i);
    collect(/\bAsk questions\b/i);
    collect(/(?:^|\n)\s*Get answers,\s*explore topics,\s*and more\b/i);

    // 展开/收起控件之后通常已不是正文
    collect(/(?:^|\n)\s*Show\s+less\s*$/im);
    collect(/(?:^|\s)Show\s+less(?:\s|$)/i);
    collect(/(?:^|\n)\s*收起\s*$/im);

    if (!matches.length) {
      return input.replace(/\n{3,}/g, "\n\n").trim();
    }

    const cutAt = Math.max(0, Math.min(...matches));
    return input
      .slice(0, cutAt)
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function normalizeYouTubeDescriptionText(text) {
    const normalized = trimYouTubeNonDescriptionTail(
      trimYouTubeAskSection(text),
    );
    return isNoDescriptionPlaceholder(normalized) ? "" : normalized;
  }

  function hasNoDescriptionPlaceholderInDom() {
    const selectors = [
      "ytd-text-inline-expander#description-inline-expander #plain-snippet-text",
      "ytd-watch-metadata #description-inline-expander",
      "ytd-watch-metadata #description",
      "#description-inline-expander",
    ];
    for (const sel of selectors) {
      const node = document.querySelector(sel);
      if (!node) continue;
      const text = String(node.innerText || node.textContent || "");
      if (isNoDescriptionPlaceholder(text)) return true;
    }
    return false;
  }

  if (hasNoDescriptionPlaceholderInDom()) return "";

  let bestDomText = "";
  const playerFullText = normalizeYouTubeDescriptionText(
    extractYouTubeDescriptionFromPlayerResponse(videoId),
  );
  const initialDataFullText = normalizeYouTubeDescriptionText(
    extractYouTubeDescriptionFromInitialData(videoId),
  );
  const bestFullText =
    initialDataFullText.length > playerFullText.length
      ? initialDataFullText
      : playerFullText;
  const selectors = [
    "ytd-text-inline-expander#description-inline-expander #plain-snippet-text",
    "ytd-watch-metadata #description-inline-expander",
    "ytd-watch-metadata #description",
    "#description-inline-expander",
  ];
  for (const sel of selectors) {
    const node = document.querySelector(sel);
    if (!node) continue;
    const value =
      node.tagName === "META"
        ? node.getAttribute("content") || ""
        : readYouTubeDescriptionNodeText(node);
    const t = normalizeYouTubeDescriptionText(value);
    if (!t) continue;
    if (!bestDomText) bestDomText = t;
    if (!looksLikeTruncatedYouTubeDescription(t)) {
      if (bestFullText && t.length + 24 < bestFullText.length) {
        return bestFullText;
      }
      return t;
    }
  }

  if (bestFullText) return bestFullText;

  const ogDesc = normalizeYouTubeDescriptionText(
    getMetaContentByKeys(["og:description", "description"]) || "",
  );
  if (ogDesc && !looksLikeTruncatedYouTubeDescription(ogDesc)) return ogDesc;

  if (bestDomText) return bestDomText;
  if (ogDesc) return ogDesc;
  return "";
}

function readYouTubeDescriptionNodeText(node) {
  if (!node) return "";
  const clone = node.cloneNode(true);
  const removableSelectors = [
    "ytd-video-description-infocards-section-renderer",
    "tp-yt-paper-button#expand",
    "tp-yt-paper-button#expand-sizer",
    "tp-yt-paper-button#collapse",
    "tp-yt-paper-button#collapse-sizer",
    "#expand",
    "#expand-sizer",
    "#collapse",
    "#collapse-sizer",
  ];
  Array.from(clone.querySelectorAll(removableSelectors.join(","))).forEach(
    (el) => el.remove(),
  );
  return String(clone.innerText || clone.textContent || "").trim();
}

function decodeHtmlEntities(text) {
  const raw = String(text || "");
  if (!raw) return "";
  const textarea = document.createElement("textarea");
  textarea.innerHTML = raw;
  return String(textarea.value || "").trim();
}

function normalizeYouTubeCaptionLine(text) {
  return decodeHtmlEntities(
    String(text || "")
      .replace(/<[^>]*>/g, " ")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function parseYouTubeCaptionFromJson3(raw) {
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw);
    const events = Array.isArray(parsed?.events) ? parsed.events : [];
    const lines = [];
    let prev = "";
    for (const evt of events) {
      const segs = Array.isArray(evt?.segs) ? evt.segs : [];
      if (!segs.length) continue;
      const line = normalizeYouTubeCaptionLine(
        segs.map((seg) => String(seg?.utf8 || "")).join(""),
      );
      if (!line || line === prev) continue;
      lines.push(line);
      prev = line;
    }
    return lines.join("\n").trim();
  } catch {
    return "";
  }
}

function parseYouTubeCaptionFromXml(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  try {
    const doc = new DOMParser().parseFromString(text, "text/xml");
    if (!doc || doc.querySelector("parsererror")) return "";
    const nodes = Array.from(doc.getElementsByTagName("text") || []);
    if (!nodes.length) return "";
    const lines = [];
    let prev = "";
    for (const node of nodes) {
      const line = normalizeYouTubeCaptionLine(node.textContent || "");
      if (!line || line === prev) continue;
      lines.push(line);
      prev = line;
    }
    return lines.join("\n").trim();
  } catch {
    return "";
  }
}

function parseYouTubeCaptionFromVtt(raw) {
  const text = String(raw || "").replace(/\r\n?/g, "\n");
  if (!text || !/WEBVTT/i.test(text)) return "";
  const lines = [];
  let prev = "";
  for (const lineRaw of text.split("\n")) {
    const line = String(lineRaw || "").trim();
    if (!line) continue;
    if (/^WEBVTT\b/i.test(line)) continue;
    if (/^(NOTE|STYLE|REGION)\b/i.test(line)) continue;
    if (/^\d+$/.test(line)) continue;
    if (/-->/i.test(line)) continue;
    const normalized = normalizeYouTubeCaptionLine(line);
    if (!normalized || normalized === prev) continue;
    lines.push(normalized);
    prev = normalized;
  }
  return lines.join("\n").trim();
}

function trimYouTubeTranscriptText(text, maxChars = 40000) {
  const normalized = String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalized) return "";
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trim()}\n…`;
}

function pickYouTubeCaptionTrack(videoId) {
  const playerResponse = getMatchedYouTubePlayerResponseForVideo(videoId);
  const tracks = Array.isArray(
    playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks,
  )
    ? playerResponse.captions.playerCaptionsTracklistRenderer.captionTracks
    : [];
  if (!tracks.length) return null;

  const langHints = [];
  const htmlLang = String(document.documentElement?.lang || "")
    .trim()
    .toLowerCase();
  if (htmlLang) langHints.push(htmlLang);
  for (const lang of Array.isArray(navigator?.languages)
    ? navigator.languages
    : []) {
    const normalized = String(lang || "")
      .trim()
      .toLowerCase();
    if (normalized && !langHints.includes(normalized))
      langHints.push(normalized);
  }
  const primaryHint = langHints[0] || "";

  let bestTrack = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  tracks.forEach((track, index) => {
    const languageCode = String(track?.languageCode || "")
      .trim()
      .toLowerCase();
    const kind = String(track?.kind || "")
      .trim()
      .toLowerCase();
    const vssId = String(track?.vssId || "")
      .trim()
      .toLowerCase();
    const isAsr = kind === "asr" || vssId.startsWith("a.");
    let score = isAsr ? 10 : 40;
    if (languageCode && primaryHint) {
      if (languageCode === primaryHint) score += 50;
      else if (primaryHint.startsWith(languageCode)) score += 25;
      else if (languageCode.startsWith(primaryHint)) score += 25;
    }
    if (!track?.isTranslatable) score += 1;
    score -= index * 0.01;
    if (score > bestScore) {
      bestScore = score;
      bestTrack = track;
    }
  });
  return bestTrack;
}

function getYouTubeCaptionTrackFetchUrls(track) {
  const base = String(track?.baseUrl || "").trim();
  if (!base) return [];
  try {
    const urls = [];
    const u = new URL(base);
    urls.push(u.toString());

    const json3 = new URL(u.toString());
    json3.searchParams.set("fmt", "json3");
    urls.push(json3.toString());

    const vtt = new URL(u.toString());
    vtt.searchParams.set("fmt", "vtt");
    urls.push(vtt.toString());

    return Array.from(new Set(urls));
  } catch {
    return [base];
  }
}

function parseYouTubeCaptionPayload(raw) {
  const json3 = parseYouTubeCaptionFromJson3(raw);
  if (json3) return json3;
  const xml = parseYouTubeCaptionFromXml(raw);
  if (xml) return xml;
  return parseYouTubeCaptionFromVtt(raw);
}

function isLikelyYouTubeTranscriptTriggerText(text) {
  const t = String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!t) return false;
  if (/\b(show|view|open)\s+transcript\b/i.test(t)) return true;
  if (/\btranscript\b/i.test(t) && /\b(show|view|open)\b/i.test(t)) return true;
  if (/(显示|展开|查看).*(字幕|文字稿|逐字稿|转录|文稿)/.test(t)) return true;
  if (/(字幕|文字稿|逐字稿|转录|文稿).*(显示|展开|查看)/.test(t)) return true;
  return false;
}

function readYouTubeTranscriptFromDom() {
  const textSelectors = [
    "ytd-transcript-segment-renderer yt-formatted-string.segment-text",
    "ytd-transcript-segment-renderer .segment-text",
    "ytd-transcript-segment-renderer [id='segment-text']",
  ];
  const seen = new Set();
  const lines = [];
  for (const sel of textSelectors) {
    const nodes = Array.from(document.querySelectorAll(sel) || []);
    for (const node of nodes) {
      const line = normalizeYouTubeCaptionLine(
        node.textContent || node.innerText || "",
      );
      if (!line || seen.has(line)) continue;
      seen.add(line);
      lines.push(line);
    }
    if (lines.length) break;
  }
  return lines.join("\n").trim();
}

function clickYouTubeTranscriptButtonIfNeeded() {
  const existingTranscript = readYouTubeTranscriptFromDom();
  if (existingTranscript) return true;
  const selectors = [
    "button[aria-label*='transcript' i]",
    "button[aria-label*='字幕' i]",
    "button[aria-label*='文字稿' i]",
    "button[aria-label*='转录' i]",
    "ytd-video-description-transcript-section-renderer button",
    "ytd-watch-flexy button",
  ];
  const clicked = [];
  for (const sel of selectors) {
    const buttons = Array.from(document.querySelectorAll(sel) || []);
    for (const btn of buttons) {
      if (!(btn instanceof HTMLElement)) continue;
      const label = [
        btn.getAttribute("aria-label") || "",
        btn.getAttribute("title") || "",
        btn.innerText || btn.textContent || "",
      ]
        .join(" ")
        .trim();
      if (!isLikelyYouTubeTranscriptTriggerText(label)) continue;
      try {
        btn.click();
        clicked.push(btn);
      } catch {}
    }
    if (clicked.length) break;
  }
  return clicked.length > 0;
}

async function waitForYouTubeTranscriptReady(maxWaitMs = 2600) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    const text = readYouTubeTranscriptFromDom();
    if (text) return text;
    await new Promise((r) => setTimeout(r, 140));
  }
  return "";
}

async function extractYouTubeTranscriptFromDom() {
  let text = readYouTubeTranscriptFromDom();
  if (text) return text;
  const clicked = clickYouTubeTranscriptButtonIfNeeded();
  if (!clicked) return "";
  text = await waitForYouTubeTranscriptReady(3200);
  return text;
}

async function extractYouTubeTranscript(videoId) {
  const track = pickYouTubeCaptionTrack(videoId);
  if (track?.baseUrl) {
    const urls = getYouTubeCaptionTrackFetchUrls(track);
    for (const url of urls) {
      try {
        const res = await fetch(url, {
          method: "GET",
          credentials: "include",
        });
        if (!res.ok) continue;
        const raw = await res.text();
        const parsed = trimYouTubeTranscriptText(
          parseYouTubeCaptionPayload(raw),
        );
        if (parsed) return parsed;
      } catch {}
    }
  }
  return trimYouTubeTranscriptText(await extractYouTubeTranscriptFromDom());
}

function extractYouTubeVideoIdFromThumbnailUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  const m =
    s.match(/\/(?:vi|vi_webp|an_webp)\/([^/?#]+)/i) ||
    s.match(/[?&]vi=([^&]+)/i);
  return m?.[1] ? decodeURIComponent(m[1]) : "";
}

function extractYouTubeThumbnail(videoId) {
  const wantedId = String(videoId || "").trim();
  const fromPlayer = getMatchedYouTubePlayerResponseForVideo(wantedId);
  const playerThumbs =
    fromPlayer?.videoDetails?.thumbnail?.thumbnails ||
    fromPlayer?.microformat?.playerMicroformatRenderer?.thumbnail?.thumbnails ||
    [];
  if (Array.isArray(playerThumbs) && playerThumbs.length) {
    const last = String(
      playerThumbs[playerThumbs.length - 1]?.url || "",
    ).trim();
    if (last) return last;
  }

  if (wantedId) {
    return `https://i.ytimg.com/vi/${encodeURIComponent(wantedId)}/maxresdefault.jpg`;
  }
  const selectors = [
    "meta[property='og:image']",
    "meta[name='twitter:image']",
    "link[itemprop='thumbnailUrl']",
  ];
  for (const sel of selectors) {
    const node = document.querySelector(sel);
    if (!node) continue;
    const value =
      node.tagName === "LINK"
        ? node.getAttribute("href") || ""
        : node.getAttribute("content") || "";
    const t = String(value || "").trim();
    if (wantedId) {
      const idInThumb = extractYouTubeVideoIdFromThumbnailUrl(t);
      if (idInThumb && idInThumb !== wantedId) continue;
    }
    if (t) return t;
  }
  return "";
}

function expandYouTubeDescriptionIfNeeded() {
  const selectors = [
    "tp-yt-paper-button#expand",
    "tp-yt-paper-button#expand-sizer",
    "#description-inline-expander #expand",
    "ytd-text-inline-expander #expand",
    "ytd-text-inline-expander #expand-sizer",
    "button[aria-label*='show more' i]",
    "button[aria-label*='read more' i]",
    "button[aria-label*='more' i]",
  ];
  for (const sel of selectors) {
    const btn = document.querySelector(sel);
    if (!btn) continue;
    try {
      btn.click();
      btn.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
      return true;
    } catch {}
  }
  return false;
}

function readCurrentYouTubeDomDescriptionText() {
  const selectors = [
    "ytd-text-inline-expander#description-inline-expander #plain-snippet-text",
    "ytd-watch-metadata #description-inline-expander",
    "ytd-watch-metadata #description",
    "#description-inline-expander",
  ];
  for (const sel of selectors) {
    const node = document.querySelector(sel);
    if (!node) continue;
    const value = readYouTubeDescriptionNodeText(node);
    if (value) return value;
  }
  return "";
}

async function waitForYouTubeDescriptionReady(maxWaitMs = 1200) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    const text = readCurrentYouTubeDomDescriptionText();
    if (text && !looksLikeTruncatedYouTubeDescription(text)) return true;
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

async function captureYouTubePost() {
  const videoId = extractYouTubeVideoId();
  if (!videoId) {
    return {
      ok: false,
      error: i18nText(
        "content_error_youtube_video_id_missing",
        undefined,
        "YouTube video ID not detected.",
      ),
    };
  }
  const expanded = expandYouTubeDescriptionIfNeeded();
  if (expanded) {
    await waitForYouTubeDescriptionReady(1400);
  }
  const title = extractYouTubeTitle();
  const author = extractYouTubeAuthor();
  const description = extractYouTubeDescription(videoId);
  const transcript = await extractYouTubeTranscript(videoId);
  const transcriptDivider = "───────────────────────────";
  const transcriptText = transcript ? `【字幕】\n${transcript}` : "";
  const transcriptBody =
    transcriptText && description
      ? `\n${transcriptDivider}\n\n${transcriptText}`
      : transcriptText;
  const thumbnailUrl = extractYouTubeThumbnail(videoId);
  const si = extractYouTubeSiParam();
  const canonical =
    location.href ||
    `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  const embedUrlObj = new URL(
    `https://www.youtube.com/embed/${encodeURIComponent(videoId)}`,
  );
  if (si) embedUrlObj.searchParams.set("si", si);
  embedUrlObj.searchParams.set("controls", "1");
  embedUrlObj.searchParams.set("fs", "1");
  embedUrlObj.searchParams.set("playsinline", "1");
  embedUrlObj.searchParams.set("rel", "0");
  const embedUrl = embedUrlObj.toString();
  const blocks = [
    {
      type: "embed",
      provider: "youtube",
      url: embedUrl,
      videoUrl: canonical,
      top: 0,
      order: 0,
    },
  ];
  if (description) {
    blocks.push({
      type: "text",
      text: description,
      top: 1,
      order: 1,
    });
  }
  if (transcriptBody) {
    blocks.push({
      type: "text",
      text: transcriptBody,
      top: blocks.length,
      order: blocks.length,
    });
  }

  const mergedText =
    description && transcriptText
      ? `${description}\n\n${transcriptDivider}\n\n${transcriptText}`
      : description || transcriptText;

  const payload = {
    sourceSite: "youtube",
    url: canonical,
    postId: videoId,
    title: title || canonical,
    text: mergedText || title || canonical,
    author,
    thumbnailUrl,
    media: [],
    blocks,
    rect: null,
  };
  return { ok: true, payload };
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanMediumTitle(text) {
  return String(text || "")
    .replace(/\s+\|\s+Medium\s*$/i, "")
    .trim();
}

function normalizeUrlForCompare(raw) {
  try {
    const u = new URL(raw, location.origin);
    u.hash = "";
    u.search = "";
    const p = (u.pathname || "").replace(/\/+$/, "");
    return `${u.hostname.toLowerCase()}${p}`.toLowerCase();
  } catch {
    return String(raw || "")
      .trim()
      .toLowerCase();
  }
}

function extractMediumPostIdFromUrl(raw) {
  const s = String(raw || "");
  const m1 = s.match(/\/p\/([a-f0-9]{12})(?:[/?#]|$)/i);
  if (m1) return m1[1];
  const m2 = s.match(/-([a-f0-9]{12})(?:[/?#]|$)/i);
  return m2 ? m2[1] : "";
}

function getMediumCanonicalUrl() {
  const canonical = document
    .querySelector('link[rel="canonical"]')
    ?.getAttribute("href");
  if (canonical) return canonical;
  try {
    const u = new URL(location.href);
    u.hash = "";
    return u.toString();
  } catch {
    return location.href;
  }
}

function getMediumTitle() {
  const og = document
    .querySelector('meta[property="og:title"]')
    ?.getAttribute("content");
  if (og) return cleanMediumTitle(og);
  const metaTitle = document
    .querySelector('meta[name="title"]')
    ?.getAttribute("content");
  if (metaTitle) return cleanMediumTitle(metaTitle);
  const h1 =
    document.querySelector("article h1") || document.querySelector("h1");
  if (h1?.textContent) return cleanMediumTitle(h1.textContent);
  return cleanMediumTitle(document.title || "");
}

function getMediumAuthor() {
  const author = document
    .querySelector('meta[name="author"]')
    ?.getAttribute("content");
  if (author) return String(author).trim();
  const byline = document.querySelector('article a[href*="/@"]');
  const t = String(byline?.textContent || "").trim();
  if (t) return t;
  return "";
}

function getMediumThumbnailUrl() {
  return (
    document
      .querySelector('meta[property="og:image"]')
      ?.getAttribute("content") ||
    document
      .querySelector('meta[name="twitter:image:src"]')
      ?.getAttribute("content") ||
    document
      .querySelector('meta[name="twitter:image"]')
      ?.getAttribute("content") ||
    ""
  );
}

function parseJsonObjectFromText(text, startIndex) {
  if (!text) return null;
  let i = startIndex || 0;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  if (text[i] !== "{") return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  let end = -1;
  for (let k = i; k < text.length; k += 1) {
    const ch = text[k];
    if (inStr) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        end = k + 1;
        break;
      }
    }
  }
  if (end < 0) return null;
  try {
    return JSON.parse(text.slice(i, end));
  } catch {
    return null;
  }
}

function extractMediumApolloState() {
  const marker = "window.__APOLLO_STATE__";
  const scripts = Array.from(document.querySelectorAll("script") || []);
  for (const script of scripts) {
    const txt = script.textContent || "";
    const markerIdx = txt.indexOf(marker);
    if (markerIdx < 0) continue;
    const eqIdx = txt.indexOf("=", markerIdx);
    if (eqIdx < 0) continue;
    const obj = parseJsonObjectFromText(txt, eqIdx + 1);
    if (obj && typeof obj === "object") return obj;
  }
  return null;
}

function pickMediumApolloPost(apollo, currentUrl, currentPostId) {
  if (!apollo || typeof apollo !== "object") return null;
  const currentNorm = normalizeUrlForCompare(currentUrl || "");
  const keys = Object.keys(apollo).filter((k) => k.startsWith("Post:"));
  if (!keys.length) return null;
  let best = null;
  for (const key of keys) {
    const post = apollo[key];
    if (!post || typeof post !== "object") continue;
    const contentKey = Object.keys(post).find((k) => {
      if (!k.startsWith("content(")) return false;
      const paras = post[k]?.bodyModel?.paragraphs;
      return Array.isArray(paras) && paras.length > 0;
    });
    if (!contentKey) continue;

    const parasLen = post[contentKey]?.bodyModel?.paragraphs?.length || 0;
    const postId = String(post.id || "");
    const mediumUrl = post.mediumUrl || post.canonicalUrl || "";
    const mediumNorm = normalizeUrlForCompare(mediumUrl);
    const slug = String(post.uniqueSlug || "");

    let score = parasLen;
    if (currentPostId && postId === currentPostId) score += 500;
    if (currentNorm && mediumNorm && currentNorm === mediumNorm) score += 400;
    if (currentNorm && slug && currentNorm.includes(slug.toLowerCase()))
      score += 120;
    if (post.title) score += 20;

    if (!best || score > best.score) {
      best = { key, post, contentKey, score };
    }
  }
  return best;
}

function extractMediumImageIdFromUrl(rawUrl) {
  const s = decodeURIComponent(String(rawUrl || ""));
  const m = s.match(/([0-9]\*[^/?#\s]+\.(?:png|jpe?g|gif|webp|svg))/i);
  return m ? m[1] : "";
}

function buildMediumImageIdToUrlMap() {
  const map = new Map();
  const imgs = Array.from(document.querySelectorAll("img") || []);
  for (const img of imgs) {
    const urls = [];
    const current = img.currentSrc || "";
    const src = img.getAttribute("src") || img.src || "";
    if (current) urls.push(current);
    if (src && !urls.includes(src)) urls.push(src);
    const srcset = img.getAttribute("srcset") || "";
    if (srcset) {
      for (const part of srcset.split(",")) {
        const u = part.trim().split(/\s+/)[0];
        if (u && !urls.includes(u)) urls.push(u);
      }
    }
    for (const u of urls) {
      const id = extractMediumImageIdFromUrl(u);
      if (id && !map.has(id)) map.set(id, u);
    }
  }
  return map;
}

function mediumMarkupPriority(type) {
  const t = String(type || "").toUpperCase();
  if (t === "A") return 10;
  if (t === "STRONG" || t === "B") return 20;
  if (t === "EM" || t === "I") return 30;
  if (t === "CODE") return 40;
  if (t === "DEL" || t === "S") return 50;
  if (t === "U") return 60;
  return 100;
}

function mediumMarkupWrapper(markup) {
  const type = String(markup?.type || "").toUpperCase();
  if (type === "A") {
    const href = String(markup?.href || "").trim();
    if (!/^https?:\/\//i.test(href)) return null;
    return {
      open: `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer">`,
      close: "</a>",
    };
  }
  if (type === "STRONG" || type === "B")
    return { open: "<strong>", close: "</strong>" };
  if (type === "EM" || type === "I") return { open: "<em>", close: "</em>" };
  if (type === "CODE") return { open: "<code>", close: "</code>" };
  if (type === "DEL" || type === "S") return { open: "<del>", close: "</del>" };
  if (type === "U") return { open: "<u>", close: "</u>" };
  return null;
}

function renderMediumMarkupHtml(text, markups) {
  const source = String(text || "");
  if (!source) return "";
  const n = source.length;
  const list = (Array.isArray(markups) ? markups : [])
    .map((m, idx) => ({
      type: String(m?.type || "").toUpperCase(),
      href: String(m?.href || ""),
      start: Number.isFinite(m?.start) ? Math.max(0, Math.floor(m.start)) : 0,
      end: Number.isFinite(m?.end) ? Math.min(n, Math.floor(m.end)) : 0,
      idx,
    }))
    .filter((m) => m.end > m.start);
  if (!list.length) return escapeHtml(source).replace(/\n/g, "<br>");

  const points = new Set([0, n]);
  for (const m of list) {
    points.add(m.start);
    points.add(m.end);
  }
  const sorted = Array.from(points).sort((a, b) => a - b);
  let html = "";
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const segStart = sorted[i];
    const segEnd = sorted[i + 1];
    if (segEnd <= segStart) continue;
    const segmentText = source.slice(segStart, segEnd);
    if (!segmentText) continue;

    const active = list
      .filter((m) => m.start <= segStart && m.end >= segEnd)
      .sort((a, b) => {
        const pa = mediumMarkupPriority(a.type);
        const pb = mediumMarkupPriority(b.type);
        if (pa !== pb) return pa - pb;
        const la = a.end - a.start;
        const lb = b.end - b.start;
        if (la !== lb) return lb - la;
        return a.idx - b.idx;
      });

    let wrapped = escapeHtml(segmentText).replace(/\n/g, "<br>");
    const wrappers = [];
    for (const m of active) {
      const w = mediumMarkupWrapper(m);
      if (!w) continue;
      wrappers.push(w);
      wrapped = `${w.open}${wrapped}`;
    }
    for (let k = wrappers.length - 1; k >= 0; k -= 1) {
      wrapped += wrappers[k].close;
    }
    html += wrapped;
  }
  return html;
}

function resolveMediumImageUrlFromParagraph(paragraph, apollo, imageMap) {
  const metaRef = paragraph?.metadata?.__ref || "";
  if (metaRef && apollo?.[metaRef]) {
    const id = String(apollo[metaRef]?.id || "");
    if (id) {
      const fromDom = imageMap.get(id);
      if (fromDom) return fromDom;
      return `https://miro.medium.com/v2/resize:fit:2000/${id}`;
    }
  }
  const href = String(paragraph?.href || "").trim();
  if (/^https?:\/\//i.test(href)) return href;
  return "";
}

function extractMediumIframeUrlFromParagraph(paragraph) {
  const candidates = [
    paragraph?.iframe?.mediaResource?.href,
    paragraph?.iframe?.href,
    paragraph?.iframe?.iframeSrc,
    paragraph?.href,
  ];
  for (const v of candidates) {
    const s = String(v || "").trim();
    if (/^https?:\/\//i.test(s)) return s;
  }
  return "";
}

function extractYouTubeIdFromAnyUrl(raw) {
  try {
    const u = new URL(raw, location.href);
    const host = (u.hostname || "").toLowerCase();
    const pathname = u.pathname || "";
    if (host === "youtu.be") {
      return pathname.replace(/^\/+/, "").split("/")[0] || "";
    }
    if (
      host === "youtube.com" ||
      host === "www.youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtube-nocookie.com" ||
      host === "www.youtube-nocookie.com"
    ) {
      if (pathname === "/watch") return u.searchParams.get("v") || "";
      if (pathname.startsWith("/shorts/"))
        return pathname.split("/shorts/")[1]?.split("/")[0] || "";
      if (pathname.startsWith("/live/"))
        return pathname.split("/live/")[1]?.split("/")[0] || "";
      if (pathname.startsWith("/embed/"))
        return pathname.split("/embed/")[1]?.split("/")[0] || "";
      if (pathname.startsWith("/v/"))
        return pathname.split("/v/")[1]?.split("/")[0] || "";
    }
  } catch {}
  return "";
}

function toMediumEmbedBlock(url, top, order) {
  const raw = String(url || "").trim();
  if (!raw) return null;
  const ytId = extractYouTubeIdFromAnyUrl(raw);
  if (ytId) {
    return {
      type: "embed",
      provider: "youtube",
      url: `https://www.youtube.com/embed/${encodeURIComponent(ytId)}`,
      videoUrl: raw,
      top,
      order,
    };
  }
  return {
    type: "link",
    url: raw,
    top,
    order,
  };
}

function blockTopOfElement(el, fallbackOrder) {
  try {
    const rect = el.getBoundingClientRect();
    return rect.top + window.scrollY;
  } catch {
    return fallbackOrder || 0;
  }
}

function sanitizeMediumHtmlNode(node, keepOuterTag = true) {
  if (!node) return "";
  const allowed = new Set([
    "P",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "BLOCKQUOTE",
    "UL",
    "OL",
    "LI",
    "PRE",
    "CODE",
    "STRONG",
    "B",
    "EM",
    "I",
    "U",
    "DEL",
    "S",
    "A",
    "BR",
    "HR",
    "SPAN",
  ]);
  const clone = node.cloneNode(true);
  const bad = clone.querySelectorAll(
    "script,style,iframe,video,source,picture,img,button,input,textarea,form,nav,aside,header,footer",
  );
  bad.forEach((n) => n.remove());

  function unwrap(el) {
    const p = el.parentNode;
    if (!p) return;
    while (el.firstChild) p.insertBefore(el.firstChild, el);
    p.removeChild(el);
  }

  function sanitizeAllowedElementAttrs(el, tag) {
    if (!el || !tag) return;
    if (tag === "A") {
      const href = el.getAttribute("href") || "";
      if (!/^https?:\/\//i.test(href)) {
        el.removeAttribute("href");
        el.removeAttribute("target");
        el.removeAttribute("rel");
      } else {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noreferrer");
      }
      const attrs = Array.from(el.attributes || []);
      for (const attr of attrs) {
        const name = attr.name || "";
        if (name === "href" || name === "target" || name === "rel") continue;
        el.removeAttribute(name);
      }
      return;
    }
    const attrs = Array.from(el.attributes || []);
    for (const attr of attrs) {
      el.removeAttribute(attr.name || "");
    }
  }

  const walker = document.createTreeWalker(
    clone,
    NodeFilter.SHOW_ELEMENT,
    null,
    false,
  );
  sanitizeAllowedElementAttrs(clone, clone.tagName);
  const toUnwrap = [];
  let cur;
  while ((cur = walker.nextNode())) {
    const tag = cur.tagName;
    if (!allowed.has(tag)) {
      toUnwrap.push(cur);
      continue;
    }
    sanitizeAllowedElementAttrs(cur, tag);
  }
  for (const el of toUnwrap) unwrap(el);
  return (keepOuterTag ? clone.outerHTML : clone.innerHTML).trim();
}

function extractMediumBlocksFromApollo(apollo, picked) {
  if (!apollo || !picked?.post || !picked?.contentKey) return [];
  const paragraphs = (
    picked.post[picked.contentKey]?.bodyModel?.paragraphs || []
  )
    .map((ref) => apollo?.[ref?.__ref])
    .filter(Boolean);
  if (!paragraphs.length) return [];

  const imageMap = buildMediumImageIdToUrlMap();
  const blocks = [];
  let order = 0;
  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = paragraphs[i];
    const type = String(p?.type || "P").toUpperCase();
    if (type === "ULI" || type === "OLI") {
      const listTag = type === "OLI" ? "ol" : "ul";
      const items = [];
      const itemTexts = [];
      let j = i;
      while (j < paragraphs.length) {
        const q = paragraphs[j];
        const qt = String(q?.type || "").toUpperCase();
        if (qt !== type) break;
        const qText = String(q?.text || "");
        itemTexts.push(qText);
        items.push(
          `<li>${renderMediumMarkupHtml(qText, q?.markups || []) || "&nbsp;"}</li>`,
        );
        j += 1;
      }
      i = j - 1;
      if (items.length) {
        blocks.push({
          type: "html",
          html: `<${listTag}>${items.join("")}</${listTag}>`,
          text: itemTexts.join("\n"),
          top: order,
          order: order++,
        });
      }
      continue;
    }

    if (type === "IMG") {
      const imgUrl = resolveMediumImageUrlFromParagraph(p, apollo, imageMap);
      if (imgUrl) {
        blocks.push({
          type: "image",
          url: imgUrl,
          alt: String(apollo[p?.metadata?.__ref]?.alt || ""),
          top: order,
          order: order++,
        });
      }
      continue;
    }

    if (type === "IFRAME" || p?.iframe) {
      const iframeUrl = extractMediumIframeUrlFromParagraph(p);
      const block = toMediumEmbedBlock(iframeUrl, order, order);
      if (block) {
        block.order = order++;
        blocks.push(block);
      }
      continue;
    }

    const text = String(p?.text || "");
    if (!text && type !== "HR") continue;
    const inner = renderMediumMarkupHtml(text, p?.markups || []);
    let html = "";
    if (type === "BQ") {
      html = `<blockquote><p>${inner}</p></blockquote>`;
    } else if (
      type === "H1" ||
      type === "H2" ||
      type === "H3" ||
      type === "H4"
    ) {
      html = `<${type.toLowerCase()}>${inner}</${type.toLowerCase()}>`;
    } else if (type === "PRE") {
      html = `<pre>${inner}</pre>`;
    } else if (type === "HR") {
      html = "<hr>";
    } else {
      html = `<p>${inner}</p>`;
    }
    blocks.push({
      type: "html",
      html,
      text,
      top: order,
      order: order++,
    });
  }
  return blocks;
}

function pickMediumArticleRoot(title) {
  const candidates = Array.from(document.querySelectorAll("article") || []);
  if (!candidates.length) {
    return document.querySelector("main") || document.body || null;
  }
  const titleNorm = String(title || "")
    .trim()
    .toLowerCase();
  let best = null;
  for (const article of candidates) {
    const h1Text = String(article.querySelector("h1")?.textContent || "")
      .trim()
      .toLowerCase();
    const textLen = String(
      article.innerText || article.textContent || "",
    ).trim().length;
    let score = Math.min(textLen, 15000) / 10;
    if (h1Text) score += 150;
    if (titleNorm && h1Text === titleNorm) score += 800;
    if (article.querySelector("p")) score += 50;
    if (article.querySelector("figure")) score += 20;
    if (!best || score > best.score) best = { article, score };
  }
  return best?.article || candidates[0] || null;
}

function extractMediumBlocksFromDom(root) {
  if (!root) return [];
  const blocks = [];
  const seenImageUrls = new Set();
  let order = 0;
  const h1 = root.querySelector("h1");
  const startNode = h1 || root.firstElementChild || root;

  const accepted = new Set([
    "P",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "BLOCKQUOTE",
    "PRE",
    "UL",
    "OL",
    "HR",
    "FIGURE",
    "IFRAME",
  ]);

  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT,
    {
      acceptNode(node) {
        const tag = String(node.tagName || "").toUpperCase();
        if (!accepted.has(tag)) return NodeFilter.FILTER_SKIP;
        if (startNode && startNode !== root) {
          const pos = startNode.compareDocumentPosition(node);
          if (pos & Node.DOCUMENT_POSITION_PRECEDING)
            return NodeFilter.FILTER_SKIP;
        }
        if (node.closest("header, nav, aside, footer"))
          return NodeFilter.FILTER_SKIP;
        if (
          node.closest(
            "button, [role='button'], [aria-label*='share' i], [aria-label*='listen' i], [aria-label*='clap' i], [aria-label*='response' i], [data-testid*='clap' i], [data-testid*='response' i]",
          )
        ) {
          return NodeFilter.FILTER_SKIP;
        }
        if (tag === "P" && node.closest("blockquote,li,figcaption"))
          return NodeFilter.FILTER_SKIP;
        if (tag === "IFRAME" && node.closest("figure"))
          return NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      },
    },
    false,
  );

  let node;
  while ((node = walker.nextNode())) {
    const tag = String(node.tagName || "").toUpperCase();
    const top = blockTopOfElement(node, order);
    if (tag === "FIGURE") {
      const imgs = Array.from(node.querySelectorAll("img") || []);
      for (const img of imgs) {
        const src =
          img.currentSrc ||
          img.getAttribute("src") ||
          img.getAttribute("data-src") ||
          "";
        if (!/^https?:\/\//i.test(src) || seenImageUrls.has(src)) continue;
        seenImageUrls.add(src);
        blocks.push({
          type: "image",
          url: src,
          alt: String(img.getAttribute("alt") || ""),
          top,
          order: order++,
        });
      }
      const iframe = node.querySelector("iframe");
      if (iframe) {
        const src = String(
          iframe.getAttribute("src") || iframe.src || "",
        ).trim();
        const embed = toMediumEmbedBlock(src, top, order);
        if (embed) {
          embed.order = order++;
          blocks.push(embed);
        }
      }
      const caption = node.querySelector("figcaption");
      if (caption) {
        const html = sanitizeMediumHtmlNode(caption, false);
        const text = String(
          caption.innerText || caption.textContent || "",
        ).trim();
        if (html && text) {
          blocks.push({
            type: "html",
            html: `<p>${html}</p>`,
            text,
            top,
            order: order++,
          });
        }
      }
      continue;
    }

    if (tag === "IFRAME") {
      const src = String(node.getAttribute("src") || node.src || "").trim();
      const embed = toMediumEmbedBlock(src, top, order);
      if (embed) {
        embed.order = order++;
        blocks.push(embed);
      }
      continue;
    }

    const html = sanitizeMediumHtmlNode(node, true);
    const text = String(node.innerText || node.textContent || "").trim();
    if (!html) continue;
    if (!text && tag !== "HR") continue;
    blocks.push({
      type: "html",
      html,
      text,
      top,
      order: order++,
    });
  }
  return blocks;
}

function stripHtmlToText(html) {
  if (!html) return "";
  const div = document.createElement("div");
  div.innerHTML = String(html);
  return String(div.innerText || div.textContent || "").trim();
}

function normalizeTextForCompare(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isMediumUiNoiseText(textNorm) {
  switch (String(textNorm || "")) {
    case "listen":
    case "share":
    case "more":
    case "follow":
    case "following":
    case "clap":
    case "claps":
    case "response":
    case "responses":
      return true;
    default:
      return false;
  }
}

function getHtmlRootTagName(html) {
  const m = String(html || "")
    .trim()
    .match(/^<([a-z0-9-]+)/i);
  return m ? String(m[1]).toLowerCase() : "";
}

function looksLikeMediumCounterText(text) {
  const t = String(text || "").trim();
  if (!t) return false;
  if (/^\d{1,3}$/.test(t)) return true;
  if (/^\d{1,3}(?:,\d{3})+$/.test(t)) return true;
  if (/^\d{1,3}(?:\.\d+)?[kKmMbB]$/.test(t)) return true;
  if (/^\d{1,3}\s*(?:clap|claps|response|responses)$/i.test(t)) return true;
  return false;
}

function isMediumUiNoiseBlock(block) {
  const blockType = String(block?.type || "").toLowerCase();
  if (blockType && blockType !== "html" && blockType !== "text") return false;
  const rootTag = getHtmlRootTagName(block?.html);
  if (rootTag === "hr") return false;
  const textRaw = String(
    block?.text || stripHtmlToText(block?.html) || "",
  ).trim();
  if (!textRaw) return true;
  const textNorm = normalizeTextForCompare(textRaw).replace(/[.!?:;,]+$/g, "");
  if (!textNorm) return true;
  const canTreatAsToolbarText =
    !rootTag || rootTag === "p" || rootTag === "span";
  if (canTreatAsToolbarText && isMediumUiNoiseText(textNorm)) return true;
  if (canTreatAsToolbarText && looksLikeMediumCounterText(textRaw)) return true;
  return false;
}

function trimMediumBlocks(blocks, title) {
  const out = (Array.isArray(blocks) ? blocks : []).filter(
    (b) => !isMediumUiNoiseBlock(b),
  );
  const titleNorm = normalizeTextForCompare(title);
  while (out.length) {
    const first = out[0];
    const firstType = String(first?.type || "").toLowerCase();
    const isTextLike = firstType === "html" || firstType === "text";
    if (!isTextLike) break;
    const text = normalizeTextForCompare(
      first?.text || stripHtmlToText(first?.html),
    );
    if (!text) {
      out.shift();
      continue;
    }
    if (titleNorm && text === titleNorm && isTextLike) {
      out.shift();
      continue;
    }
    break;
  }
  return out;
}

function pickWeixinContentRoot() {
  return (
    document.querySelector("#js_content") ||
    document.querySelector(".rich_media_content") ||
    document.querySelector("#img-content .rich_media_content") ||
    document.querySelector("article")
  );
}

function getWeixinTitle() {
  const title = cleanTitle(
    String(
      document.querySelector("#activity-name span")?.textContent ||
        document.querySelector("#activity-name")?.textContent ||
        document.querySelector(".rich_media_title")?.textContent ||
        getMetaContentByKeys(["og:title", "twitter:title", "title"]) ||
        "",
    ).trim(),
  );
  if (title) return title;
  return cleanGenericDocumentTitle(document.title || "");
}

function getWeixinAuthor() {
  const fromName = normalizeGenericAuthor(
    document.querySelector("#js_name")?.textContent || "",
  );
  if (!isBadGenericAuthorText(fromName)) return fromName;
  return "";
}

function blockTextForCompare(block) {
  return normalizeTextForCompare(
    String(block?.text || stripHtmlToText(block?.html) || "").trim(),
  );
}

function isWeixinTailNoiseBlock(block) {
  const html = String(block?.html || "");
  if (
    /(adv_keyword_search|jump_wx_qrcode_desc|ad_control-tips|weui-msg__title|opr-title|weui-btn-area)/i.test(
      html,
    )
  ) {
    return true;
  }

  const text = blockTextForCompare(block);
  if (!text) return false;
  if (/^搜索「.*」网络结果$/.test(text)) return true;
  if (text === "暂无留言") return true;
  if (text === "scan to follow") return true;
  if (text.includes("微信扫一扫可打开此内容")) return true;
  if (text.includes("当前内容可能存在未经审核的第三方商业营销信息"))
    return true;
  if (text === "确认提交投诉") return true;
  if (text.startsWith("你可以补充投诉原因")) return true;
  return false;
}

function trimWeixinBlocks(blocks, title, thumbnailUrl) {
  let out = Array.isArray(blocks) ? blocks.slice() : [];
  if (!out.length) return out;

  const titleNorm = normalizeTextForCompare(title);
  const thumbNorm = normalizeUrlForCompare(thumbnailUrl || "");

  while (out.length) {
    const first = out[0];
    if (!first) {
      out.shift();
      continue;
    }
    const type = String(first.type || "").toLowerCase();
    const html = String(first.html || "");
    const textNorm = blockTextForCompare(first);

    const isCoverImage =
      type === "image" &&
      (!!String(first.alt || "")
        .toLowerCase()
        .includes("cover") ||
        (thumbNorm && normalizeUrlForCompare(first.url || "") === thumbNorm));
    if (isCoverImage) {
      out.shift();
      continue;
    }

    const isTitleBlock =
      (type === "html" || type === "text") &&
      (/activity-name|rich_media_title/i.test(html) ||
        (titleNorm && textNorm === titleNorm));
    if (isTitleBlock) {
      out.shift();
      continue;
    }

    if ((type === "html" || type === "text") && !textNorm) {
      out.shift();
      continue;
    }
    break;
  }

  const tailStart = out.findIndex((b) => isWeixinTailNoiseBlock(b));
  if (tailStart >= 0) {
    out = out.slice(0, tailStart);
  }

  return out.filter((b) => !isWeixinTailNoiseBlock(b));
}

function collectTextFromBlocks(blocks) {
  return (Array.isArray(blocks) ? blocks : [])
    .map((b) => String(b?.text || stripHtmlToText(b?.html) || "").trim())
    .filter(Boolean)
    .join("\n\n");
}

function collectMediaFromBlocks(blocks) {
  const media = [];
  const seen = new Set();
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b?.url) continue;
    if (b.type !== "image" && b.type !== "video" && b.type !== "hls") continue;
    const u = String(b.url || "").trim();
    if (!/^https?:\/\//i.test(u) || seen.has(u)) continue;
    seen.add(u);
    media.push({ type: b.type, url: u });
  }
  return media;
}

async function captureMediumPost() {
  const canonical = getMediumCanonicalUrl();
  const postId = extractMediumPostIdFromUrl(canonical || location.href);
  const title = getMediumTitle();
  let author = getMediumAuthor();
  const thumbnailUrl = getMediumThumbnailUrl();

  const articleRoot = pickMediumArticleRoot(title);
  const rectTarget =
    articleRoot?.tagName === "ARTICLE"
      ? articleRoot
      : articleRoot?.closest?.("article") || articleRoot;
  if (rectTarget) {
    await ensureArticleVisibleForCapture(rectTarget);
  }

  let blocks = [];
  const apollo = extractMediumApolloState();
  const picked = pickMediumApolloPost(
    apollo,
    canonical || location.href,
    postId,
  );
  if (picked) {
    blocks = extractMediumBlocksFromApollo(apollo, picked);
    if (!author) {
      author = String(apollo?.[picked.post?.creator?.__ref]?.name || "").trim();
    }
  }
  if (!blocks.length) {
    blocks = extractMediumBlocksFromDom(articleRoot || document.body);
  }
  blocks = trimMediumBlocks(blocks, title);

  const text = collectTextFromBlocks(blocks);
  if (!blocks.length && !text) {
    return {
      ok: false,
      error: i18nText(
        "content_error_medium_body_missing",
        undefined,
        "Medium article body not found.",
      ),
    };
  }
  const media = collectMediaFromBlocks(blocks);
  const payload = {
    sourceSite: "medium",
    url: canonical || location.href,
    postId: postId || "",
    title: title || shortTitle(text) || cleanTitle(document.title || ""),
    text: text || "",
    author: author || "",
    thumbnailUrl,
    media,
    blocks,
    rect: rectTarget ? getBoundingRect(rectTarget) : null,
  };
  return { ok: true, payload };
}

function pickSubstackContentRoot() {
  return (
    document.querySelector(".available-content .body.markup") ||
    document.querySelector("article .available-content .body.markup") ||
    document.querySelector(".available-content .markup") ||
    null
  );
}

function getSubstackTitle() {
  const title = cleanTitle(
    String(
      document.querySelector("article .post-title")?.textContent ||
        document.querySelector("h1.post-title")?.textContent ||
        getMetaContentByKeys(["og:title", "twitter:title", "title"]) ||
        "",
    ).trim(),
  );
  if (title) return title;
  return cleanGenericDocumentTitle(document.title || "");
}

function getSubstackSubtitle() {
  const subtitle = cleanTitle(
    String(
      document.querySelector("article .subtitle")?.textContent ||
        document.querySelector("h3.subtitle")?.textContent ||
        getMetaContentByKeys(["og:description", "twitter:description", "description"]) ||
        "",
    ).trim(),
  );
  return subtitle || "";
}

function getSubstackAuthor() {
  const selectors = [
    'meta[name="author"]',
    'article a[href*="substack.com/@"]',
    'article [aria-label="Post header"] a[href*="substack.com/@"]',
  ];
  for (const sel of selectors) {
    const nodes = Array.from(document.querySelectorAll(sel) || []);
    for (const node of nodes) {
      const text = normalizeGenericAuthor(
        node.getAttribute?.("content") || node.textContent || "",
      );
      if (text) return text;
    }
  }
  return "";
}

function sanitizeSubstackHtmlNode(node, keepOuterTag = true) {
  if (!node) return "";
  const clone = node.cloneNode(true);
  const bad = clone.querySelectorAll(
    ".header-anchor-parent,.header-anchor,.button-wrapper,[data-component-name='ButtonCreateButton'],button,[aria-label='Link']",
  );
  bad.forEach((n) => n.remove());
  return sanitizeGenericHtmlNode(clone, keepOuterTag);
}

function isSubstackCtaNode(node) {
  if (!node) return false;
  if (
    node.matches?.(
      ".button-wrapper,[data-component-name='ButtonCreateButton']",
    )
  ) {
    return true;
  }
  const hrefs = Array.from(node.querySelectorAll?.("a[href]") || [])
    .map((a) => String(a.getAttribute("href") || a.href || "").trim())
    .filter(Boolean);
  if (!hrefs.length) return false;
  const hasSubscribeHref = hrefs.some((href) => /\/subscribe(?:[/?#]|$)/i.test(href));
  if (!hasSubscribeHref) return false;
  const text = normalizeTextForCompare(node.textContent || "");
  return text === "subscribe now" || text === "subscribe";
}

function isSubstackNoiseBlock(block) {
  const type = String(block?.type || "").toLowerCase();
  if (type && type !== "html" && type !== "text") return false;
  const text = blockTextForCompare(block);
  if (!text) return false;
  return text === "subscribe now" || text === "subscribe";
}

function isLikelyImageUrl(rawUrl) {
  const url = toAbsoluteHttpUrl(rawUrl || "");
  if (!url) return false;
  const lower = url.toLowerCase();
  if (
    /\.(?:png|jpe?g|gif|webp|svg|avif)(?:[?#]|$)/i.test(lower) ||
    /substackcdn\.com\/image\/fetch\//i.test(lower) ||
    /substack-post-media\.s3\.amazonaws\.com\//i.test(lower)
  ) {
    return true;
  }
  return false;
}

function extractSubstackImageUrlFromFigure(node) {
  if (!node) return "";
  const link = node.querySelector("a[href]");
  const href = toAbsoluteHttpUrl(link?.getAttribute("href") || link?.href || "");
  if (href && isLikelyImageUrl(href)) return href;

  const img = node.querySelector("img");
  if (!img) return "";

  const attrsRaw = String(img.getAttribute("data-attrs") || "").trim();
  if (attrsRaw) {
    try {
      const parsed = JSON.parse(decodeHtmlEntities(attrsRaw));
      const candidates = [
        parsed?.srcNoWatermark,
        parsed?.src,
        parsed?.href,
        parsed?.internalRedirect,
      ];
      for (const candidate of candidates) {
        const abs = toAbsoluteHttpUrl(candidate || "");
        if (abs) return abs;
      }
    } catch {}
  }

  return getImageUrlFromNode(img);
}

function extractSubstackBlocksFromDom(root) {
  if (!root) return [];
  const blocks = [];
  const seenImages = new Set();
  const seenVideos = new Set();
  const seenEmbeds = new Set();
  let order = 0;
  let unresolvedVideoCount = 0;

  function pushResolvedVideo(url, typeHint, top) {
    const info = classifyVideoUrl(url, typeHint);
    if (!info) return false;
    if (info.kind === "youtube") {
      if (seenEmbeds.has(info.embedUrl)) return true;
      seenEmbeds.add(info.embedUrl);
      blocks.push({
        type: "embed",
        provider: "youtube",
        url: info.embedUrl,
        videoUrl: info.videoUrl,
        top,
        order: order++,
      });
      return true;
    }
    const key = `${info.kind}:${info.url}`;
    if (seenVideos.has(key)) return true;
    seenVideos.add(key);
    blocks.push({
      type: info.kind === "hls" ? "hls" : "video",
      url: info.url,
      top,
      order: order++,
    });
    return true;
  }

  function pushVideoUnavailable(top) {
    unresolvedVideoCount += 1;
    blocks.push({
      type: "text",
      text: "<视频地址未获取>",
      top,
      order: order++,
    });
  }

  const accepted = new Set([
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "P",
    "BLOCKQUOTE",
    "UL",
    "OL",
    "PRE",
    "TABLE",
    "HR",
    "FIGURE",
    "IMG",
    "VIDEO",
    "IFRAME",
  ]);

  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT,
    {
      acceptNode(node) {
        const tag = String(node.tagName || "").toUpperCase();
        if (!accepted.has(tag)) return NodeFilter.FILTER_SKIP;
        if (
          node.closest(
            ".header-anchor-parent,.header-anchor,.button-wrapper,[data-component-name='ButtonCreateButton'],header,footer,nav,aside,form,[role='navigation']",
          )
        ) {
          return NodeFilter.FILTER_SKIP;
        }
        if (tag === "P" && node.closest("blockquote,li,figcaption")) {
          return NodeFilter.FILTER_SKIP;
        }
        if (tag === "IMG" && node.closest("figure")) {
          return NodeFilter.FILTER_SKIP;
        }
        if (tag === "IFRAME" && node.closest("figure")) {
          return NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    },
    false,
  );

  let node;
  while ((node = walker.nextNode())) {
    const tag = String(node.tagName || "").toUpperCase();
    const top = blockTopOfElement(node, order);

    if (isSubstackCtaNode(node)) continue;

    if (tag === "FIGURE") {
      const figureImg = node.querySelector("img");
      const figureImgUrl = extractSubstackImageUrlFromFigure(node);
      if (figureImgUrl && !seenImages.has(figureImgUrl)) {
        seenImages.add(figureImgUrl);
        blocks.push({
          type: "image",
          url: figureImgUrl,
          alt: String(figureImg?.getAttribute("alt") || ""),
          top,
          order: order++,
        });
      }

      const video = node.querySelector("video");
      if (video) {
        const candidates = [
          video.getAttribute("src") || "",
          video.currentSrc || "",
          video.src || "",
          video.getAttribute("data-src") || "",
        ];
        let resolved = false;
        for (const c of candidates) {
          if (pushResolvedVideo(c, video.getAttribute("type") || "", top)) {
            resolved = true;
            break;
          }
        }
        if (!resolved) {
          const sources = Array.from(video.querySelectorAll("source") || []);
          for (const s of sources) {
            if (
              pushResolvedVideo(s.getAttribute("src") || "", s.type || "", top)
            ) {
              resolved = true;
              break;
            }
          }
        }
        if (!resolved) pushVideoUnavailable(top);
      }

      const iframe = node.querySelector("iframe");
      if (iframe) {
        const src = iframe.getAttribute("src") || iframe.src || "";
        if (!pushResolvedVideo(src, iframe.getAttribute("type") || "", top)) {
          if (isLikelyVideoIframe(iframe)) pushVideoUnavailable(top);
        }
      }

      const caption = node.querySelector("figcaption");
      if (caption) {
        const html = sanitizeSubstackHtmlNode(caption, false);
        const text = stripHtmlToText(html);
        if (html && text) {
          blocks.push({
            type: "html",
            html: `<p>${html}</p>`,
            text,
            top,
            order: order++,
          });
        }
      }
      continue;
    }

    if (tag === "IMG") {
      if (node.closest("figure")) continue;
      const src = getImageUrlFromNode(node);
      if (!src || seenImages.has(src)) continue;
      seenImages.add(src);
      blocks.push({
        type: "image",
        url: src,
        alt: String(node.getAttribute("alt") || ""),
        top,
        order: order++,
      });
      continue;
    }

    if (tag === "VIDEO") {
      const candidates = [
        node.getAttribute("src") || "",
        node.currentSrc || "",
        node.src || "",
        node.getAttribute("data-src") || "",
      ];
      let resolved = false;
      for (const c of candidates) {
        if (pushResolvedVideo(c, node.getAttribute("type") || "", top)) {
          resolved = true;
          break;
        }
      }
      if (!resolved) {
        const sources = Array.from(node.querySelectorAll("source") || []);
        for (const s of sources) {
          if (
            pushResolvedVideo(s.getAttribute("src") || "", s.type || "", top)
          ) {
            resolved = true;
            break;
          }
        }
      }
      if (!resolved) pushVideoUnavailable(top);
      continue;
    }

    if (tag === "IFRAME") {
      const src = node.getAttribute("src") || node.src || "";
      const resolved = pushResolvedVideo(
        src,
        node.getAttribute("type") || "",
        top,
      );
      if (!resolved && isLikelyVideoIframe(node)) {
        pushVideoUnavailable(top);
      }
      continue;
    }

    const html = sanitizeSubstackHtmlNode(node, true);
    const text = stripHtmlToText(html);
    if (!html) continue;
    if (!text && tag !== "HR") continue;
    blocks.push({
      type: "html",
      html,
      text,
      top,
      order: order++,
    });
  }

  let out = blocks.filter((b) => !isSubstackNoiseBlock(b));
  if (unresolvedVideoCount > 1) {
    const seenText = new Set();
    out = out.filter((b) => {
      if (b?.type !== "text") return true;
      if (b.text !== "<视频地址未获取>") return true;
      if (seenText.has(b.text)) return false;
      seenText.add(b.text);
      return true;
    });
  }
  return out;
}

async function captureSubstackPost() {
  const canonical = getGenericCanonicalUrl();
  const title = getSubstackTitle();
  const subtitle = getSubstackSubtitle();
  const author = getSubstackAuthor();
  const thumbnailUrl = getGenericThumbnailUrl();
  const contentRoot = pickSubstackContentRoot();
  const rectTarget = contentRoot?.closest?.("article") || contentRoot;

  if (!contentRoot) {
    return {
      ok: false,
      error: i18nText(
        "content_error_substack_root_missing",
        undefined,
        "Substack content container not found.",
      ),
    };
  }

  if (rectTarget) {
    await ensureArticleVisibleForCapture(rectTarget);
  }

  const blocks = extractSubstackBlocksFromDom(contentRoot);
  const text = collectTextFromBlocks(blocks);
  if (!blocks.length && !text) {
    return {
      ok: false,
      error: i18nText(
        "content_error_substack_body_missing",
        undefined,
        "Substack body could not be extracted.",
      ),
    };
  }

  const slugMatch = String(canonical || location.href).match(/\/p\/([^/?#]+)/i);
  const payload = {
    sourceSite: "substack",
    url: canonical || location.href,
    postId: slugMatch ? slugMatch[1] : "",
    title: title || shortTitle(text) || cleanTitle(document.title || ""),
    subtitle,
    text: text || "",
    author: author || getGenericWebsiteName(),
    thumbnailUrl,
    media: collectMediaFromBlocks(blocks),
    blocks,
    rect: rectTarget ? getBoundingRect(rectTarget) : null,
  };
  return { ok: true, payload };
}

function extractXiaoyuzhouEpisodeId(rawUrl) {
  const raw = String(rawUrl || "");
  const m = raw.match(/\/episode\/([a-z0-9]+)/i);
  return m ? m[1] : "";
}

function normalizeXiaoyuzhouShowNotes(raw) {
  let text = String(raw || "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text) return "";
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return text;
}

function collectXiaoyuzhouJsonLdNodes(value, out) {
  if (!value) return;
  if (Array.isArray(value)) {
    for (const item of value) collectXiaoyuzhouJsonLdNodes(item, out);
    return;
  }
  if (typeof value !== "object") return;
  out.push(value);
  if (value["@graph"]) {
    collectXiaoyuzhouJsonLdNodes(value["@graph"], out);
  }
}

function getXiaoyuzhouPodcastEpisodeSchema() {
  const scripts = Array.from(
    document.querySelectorAll('script[type="application/ld+json"]') || [],
  );
  for (const script of scripts) {
    const raw = String(script.textContent || script.innerText || "").trim();
    if (!raw) continue;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const nodes = [];
    collectXiaoyuzhouJsonLdNodes(parsed, nodes);
    for (const node of nodes) {
      const types = Array.isArray(node?.["@type"])
        ? node["@type"]
        : [node?.["@type"]];
      const isEpisode = types.some(
        (t) => String(t || "").toLowerCase() === "podcastepisode",
      );
      if (isEpisode) return node;
    }
  }
  return null;
}

function getXiaoyuzhouAuthor(schema) {
  const fromSchema = String(schema?.partOfSeries?.name || "").trim();
  if (fromSchema) return fromSchema;
  const fromOg = String(
    getMetaContentByKeys(["og:description", "description"]) || "",
  ).trim();
  const m = fromOg.match(/听《([^》]+)》上小宇宙/);
  if (m?.[1]) return String(m[1]).trim();
  const fromDom = String(
    document.querySelector(".podcast-title .name")?.textContent || "",
  ).trim();
  if (fromDom) return fromDom;
  return "";
}

function getXiaoyuzhouShowNotesFromDom() {
  const node =
    document.querySelector(".sn-content") ||
    document.querySelector('[class*="sn-content"]');
  const text = String(node?.innerText || node?.textContent || "").trim();
  return normalizeXiaoyuzhouShowNotes(text);
}

function getXiaoyuzhouNextData() {
  const script = document.querySelector(
    '#__NEXT_DATA__[type="application/json"]',
  );
  const raw = String(script?.textContent || script?.innerText || "").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getXiaoyuzhouShownotesHtml(nextData) {
  return String(nextData?.props?.pageProps?.episode?.shownotes || "").trim();
}

function extractPlainTextFromHtmlString(rawHtml) {
  const html = String(rawHtml || "").trim();
  if (!html) return "";
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return normalizeXiaoyuzhouShowNotes(tpl.content.textContent || "");
}

function parseXiaoyuzhouTimestampSeconds(raw) {
  const input = String(raw || "").trim();
  if (!input) return NaN;
  const parts = input.split(":").map((part) => Number(part));
  if (parts.some((part) => !Number.isFinite(part) || part < 0)) return NaN;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return NaN;
}

function buildXiaoyuzhouBlocksFromShownotesHtml(rawHtml, startTop = 0) {
  const html = String(rawHtml || "").trim();
  if (!html) {
    return { blocks: [], media: [], text: "" };
  }

  const root = document.createElement("div");
  root.innerHTML = html;

  const blocks = [];
  const media = [];
  const seenImageUrls = new Set();
  let order = Math.max(0, Number(startTop) || 0);

  function nextPosition() {
    const pos = order;
    order += 1;
    return pos;
  }

  function pushImage(rawUrl) {
    const url = toAbsoluteHttpUrl(rawUrl || "");
    if (!url || seenImageUrls.has(url)) return;
    seenImageUrls.add(url);
    const pos = nextPosition();
    blocks.push({
      type: "image",
      url,
      top: pos,
      order: pos,
    });
    media.push({
      type: "image",
      url,
    });
  }

  function pushRichBlock(node) {
    if (!node) return;
    const html = serializeFormattedHTML(node);
    const text = normalizeTextFromNode(node).trim();
    if (!html && !text) return;
    const pos = nextPosition();
    blocks.push({
      type: "html",
      html,
      text,
      top: pos,
      order: pos,
    });
  }

  for (const child of Array.from(root.children || [])) {
    if (!child) continue;
    const tag = String(child.tagName || "").toUpperCase();
    if (!tag) continue;

    if (tag === "IMG") {
      pushImage(child.getAttribute("src") || child.src || "");
      continue;
    }

    if (
      tag === "SPAN" &&
      !child.querySelector("img[src]") &&
      !child.querySelector("a.timestamp") &&
      !normalizeTextFromNode(child).trim()
    ) {
      continue;
    }

    const imageNodes = Array.from(child.querySelectorAll("img[src]") || []);
    if (imageNodes.length) {
      imageNodes.forEach((img) => {
        pushImage(img.getAttribute("src") || img.src || "");
      });
      const cloneWithoutImages = child.cloneNode(true);
      cloneWithoutImages
        .querySelectorAll("img")
        .forEach((img) => img.remove());
      if (normalizeTextFromNode(cloneWithoutImages).trim()) {
        pushRichBlock(cloneWithoutImages);
      }
      continue;
    }

    const timestampNode =
      tag === "P"
        ? child.querySelector("a.timestamp[data-timestamp], a.timestamp")
        : null;
    if (timestampNode) {
      const label = String(timestampNode.textContent || "").trim();
      const dataTimestamp = Number(timestampNode.getAttribute("data-timestamp"));
      const seconds = Number.isFinite(dataTimestamp)
        ? Math.max(0, Math.floor(dataTimestamp))
        : parseXiaoyuzhouTimestampSeconds(label);
      const clone = child.cloneNode(true);
      clone.querySelectorAll("a.timestamp").forEach((anchor) => anchor.remove());
      const descText = normalizeTextFromNode(clone)
        .replace(/^[\s\u00a0:：\-–—]+/u, "")
        .trim();
      const descHtml = serializeFormattedHTML(clone);
      const pos = nextPosition();
      blocks.push({
        type: "timestamp",
        label,
        seconds: Number.isFinite(seconds) ? seconds : 0,
        text: descText,
        html: descHtml,
        top: pos,
        order: pos,
      });
      continue;
    }

    pushRichBlock(child);
  }

  return {
    blocks,
    media,
    text: extractPlainTextFromHtmlString(html),
  };
}

function getXiaoyuzhouAudioUrl(schema) {
  const fromSchema = toAbsoluteHttpUrl(
    schema?.associatedMedia?.contentUrl ||
      schema?.audio?.contentUrl ||
      schema?.contentUrl ||
      "",
  );
  if (fromSchema) return fromSchema;
  return toAbsoluteHttpUrl(getMetaContentByKeys(["og:audio"]) || "");
}

async function captureXiaoyuzhouEpisode() {
  const schema = getXiaoyuzhouPodcastEpisodeSchema();
  const nextData = getXiaoyuzhouNextData();
  const canonical = getGenericCanonicalUrl();
  const sourceUrl =
    toAbsoluteHttpUrl(schema?.url || "") || canonical || location.href;
  const title = cleanTitle(
    String(schema?.name || getMetaContentByKeys(["og:title"]) || "").trim(),
  );
  const author = getXiaoyuzhouAuthor(schema);
  const audioUrl = getXiaoyuzhouAudioUrl(schema);
  const shownotesHtml = getXiaoyuzhouShownotesHtml(nextData);
  const shownotesParsed = buildXiaoyuzhouBlocksFromShownotesHtml(
    shownotesHtml,
    audioUrl ? 1 : 0,
  );
  const showNotes =
    shownotesParsed.text ||
    normalizeXiaoyuzhouShowNotes(String(schema?.description || "").trim()) ||
    getXiaoyuzhouShowNotesFromDom();
  const thumbnailUrl = toAbsoluteHttpUrl(
    getMetaContentByKeys(["og:image", "twitter:image", "twitter:image:src"]) ||
      "",
  );
  if (!title && !showNotes && !audioUrl) {
    return {
      ok: false,
      error: i18nText(
        "content_error_xiaoyuzhou_episode_missing",
        undefined,
        "Xiaoyuzhou episode information not detected.",
      ),
    };
  }

  const mediaType = String(audioUrl).toLowerCase().includes(".m3u8")
    ? "hls"
    : "video";
  const blocks = [];
  const media = [];
  if (audioUrl) {
    blocks.push({ type: mediaType, url: audioUrl, top: 0, order: 0 });
    media.push({ type: mediaType, url: audioUrl });
  }
  if (shownotesParsed.blocks.length) {
    blocks.push(...shownotesParsed.blocks);
    media.push(...shownotesParsed.media);
  } else if (showNotes) {
    blocks.push({
      type: "text",
      text: showNotes,
      top: audioUrl ? 1 : 0,
      order: audioUrl ? 1 : 0,
    });
  }

  const payload = {
    sourceSite: "xiaoyuzhou",
    url: sourceUrl,
    postId: extractXiaoyuzhouEpisodeId(sourceUrl || location.href),
    title: title || shortTitle(showNotes) || cleanTitle(document.title || ""),
    text: showNotes || title || sourceUrl,
    author: author || "",
    thumbnailUrl,
    media,
    blocks,
    rect: null,
  };
  return { ok: true, payload };
}

function collectApplePodcastJsonLdNodes(value, out) {
  if (!value) return;
  if (Array.isArray(value)) {
    for (const item of value) collectApplePodcastJsonLdNodes(item, out);
    return;
  }
  if (typeof value !== "object") return;
  out.push(value);
  if (value["@graph"]) {
    collectApplePodcastJsonLdNodes(value["@graph"], out);
  }
}

function getApplePodcastEpisodeSchema() {
  const scripts = Array.from(
    document.querySelectorAll('script[type="application/ld+json"]') || [],
  );
  for (const script of scripts) {
    const raw = String(script.textContent || script.innerText || "").trim();
    if (!raw) continue;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const nodes = [];
    collectApplePodcastJsonLdNodes(parsed, nodes);
    for (const node of nodes) {
      const types = Array.isArray(node?.["@type"])
        ? node["@type"]
        : [node?.["@type"]];
      const isEpisode = types.some(
        (t) => String(t || "").toLowerCase() === "podcastepisode",
      );
      if (isEpisode) return node;
    }
  }
  return null;
}

function cleanApplePodcastDocumentTitle(raw) {
  const t = cleanTitle(
    String(raw || "")
      .replace(/\u00a0/g, " ")
      .trim(),
  );
  if (!t) return "";
  return String(t)
    .replace(/\s*-\s*Apple\s*播客\s*$/i, "")
    .replace(/\s*-\s*Apple\s*Podcasts\s*$/i, "")
    .replace(/\s*-\s*[^-]+?\s*-\s*Apple\s*(?:播客|Podcasts)\s*$/i, "")
    .trim();
}

function extractApplePodcastEpisodeId(rawUrl) {
  const fromMeta = String(
    getMetaContentByKeys(["apple:content_id"]) || "",
  ).trim();
  if (fromMeta) return fromMeta;
  try {
    const u = new URL(String(rawUrl || location.href || ""), location.href);
    const i = String(u.searchParams.get("i") || "").trim();
    if (i) return i;
  } catch {}
  return "";
}

function normalizeApplePodcastShowNotes(raw) {
  const text = String(raw || "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text;
}

function getApplePodcastAuthor(schema) {
  const fromSchema = String(schema?.partOfSeries?.name || "").trim();
  if (fromSchema) return fromSchema;
  const fromSubTitle = String(
    document.querySelector('[data-testid="product-subtitles"] a')
      ?.textContent || "",
  ).trim();
  if (fromSubTitle) return fromSubTitle;
  const fromMeta = String(
    document.querySelector(".lcd-meta__secondary")?.textContent || "",
  )
    .replace(/\u00a0/g, " ")
    .trim();
  if (fromMeta) {
    const beforeDate = fromMeta.split("—")[0].trim();
    if (beforeDate) return beforeDate;
  }
  return "";
}

function normalizeApplePodcastAudioUrl(rawUrl) {
  const abs = toAbsoluteHttpUrl(rawUrl);
  if (!abs) return "";
  let decoded = abs;
  try {
    decoded = decodeURIComponent(abs);
  } catch {}
  const marker = "/media.xyzcdn.net/";
  const markerIndex = decoded.indexOf(marker);
  if (markerIndex >= 0) {
    const tail = decoded.slice(markerIndex + 1);
    const tailMatch = tail.match(
      /^media\.xyzcdn\.net\/[^"'\\\s]+?\.(?:m4a|mp3|aac|m4b|wav|ogg|oga|opus|flac|m3u8)(?:\?[^"'\\\s]*)?/i,
    );
    if (tailMatch?.[0]) return `https://${tailMatch[0]}`;
  }
  const directMatch = decoded.match(
    /https?:\/\/media\.xyzcdn\.net\/[^"'\\\s]+?\.(?:m4a|mp3|aac|m4b|wav|ogg|oga|opus|flac|m3u8)(?:\?[^"'\\\s]*)?/i,
  );
  if (directMatch?.[0]) return directMatch[0];
  return abs;
}

function unescapeApplePodcastScriptString(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s
    .replace(/\\u002f/gi, "/")
    .replace(/\\u0026/gi, "&")
    .replace(/\\u003a/gi, ":")
    .replace(/\\u003d/gi, "=")
    .replace(/\\u003f/gi, "?")
    .replace(/\\u0025/gi, "%")
    .replace(/\\\//g, "/")
    .replace(/&amp;/gi, "&");
  return s.trim();
}

function getApplePodcastAudioUrlFromInlineScripts() {
  const scripts = Array.from(
    document.querySelectorAll("script:not([src])") || [],
  );
  const patterns = [
    /"streamUrl"\s*:\s*"([^"]+)"/gi,
    /"actionUrl"\s*:\s*"([^"]+)"/gi,
    /"assetUrl"\s*:\s*"([^"]+)"/gi,
  ];
  const candidates = [];
  for (const script of scripts) {
    const raw = String(script.textContent || script.innerText || "");
    if (!raw) continue;
    for (const re of patterns) {
      re.lastIndex = 0;
      let m = null;
      while ((m = re.exec(raw))) {
        const v = unescapeApplePodcastScriptString(m?.[1] || "");
        if (!v) continue;
        candidates.push(v);
      }
    }
  }
  for (const v of candidates) {
    const normalized = normalizeApplePodcastAudioUrl(v);
    if (
      normalized &&
      /\.(m4a|mp3|aac|m4b|wav|ogg|oga|opus|flac|m3u8)(?:$|[?#])/i.test(
        normalized,
      )
    ) {
      return normalized;
    }
  }
  return "";
}

function getApplePodcastAudioUrlFromPerformance() {
  let entries = [];
  try {
    entries = performance.getEntriesByType("resource") || [];
  } catch {
    entries = [];
  }
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const name = String(entries[i]?.name || "").trim();
    if (!name) continue;
    const normalized = normalizeApplePodcastAudioUrl(name);
    if (
      normalized &&
      /\.(m4a|mp3|aac|m4b|wav|ogg|oga|opus|flac|m3u8)(?:$|[?#])/i.test(
        normalized,
      )
    ) {
      return normalized;
    }
  }
  return "";
}

function getApplePodcastAudioUrl(schema) {
  const candidates = [
    document.querySelector("audio#apple-music-player")?.getAttribute("src"),
    document
      .querySelector("audio#apple-music-player source")
      ?.getAttribute("src"),
    document.querySelector("audio[src]")?.getAttribute("src"),
    getApplePodcastAudioUrlFromInlineScripts(),
    getApplePodcastAudioUrlFromPerformance(),
    schema?.associatedMedia?.contentUrl,
    schema?.audio?.contentUrl,
    schema?.contentUrl,
    schema?.url,
  ];
  for (const value of candidates) {
    const normalized = normalizeApplePodcastAudioUrl(value || "");
    if (
      normalized &&
      /\.(m4a|mp3|aac|m4b|wav|ogg|oga|opus|flac|m3u8)(?:$|[?#])/i.test(
        normalized,
      )
    ) {
      return normalized;
    }
  }
  return "";
}

function triggerApplePodcastPlayProbe() {
  const selectors = [
    ".primary-actions__button--play button[data-testid='button-base']",
    ".primary-actions__button--play button",
    "button[data-testid='button-base']",
    "button[aria-label*='播放' i]",
    "button[aria-label*='play' i]",
  ];
  for (const sel of selectors) {
    const btn = document.querySelector(sel);
    if (!btn) continue;
    const disabled =
      btn.hasAttribute("disabled") ||
      btn.getAttribute("aria-disabled") === "true";
    if (disabled) continue;
    try {
      btn.click();
      btn.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
      return true;
    } catch {}
  }
  return false;
}

async function probeApplePodcastAudioUrlByPlayback(schema, maxWaitMs = 2600) {
  const clicked = triggerApplePodcastPlayProbe();
  if (!clicked) return "";
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    const url = getApplePodcastAudioUrl(schema);
    if (url) {
      try {
        const audio = document.querySelector(
          "audio#apple-music-player, audio[src]",
        );
        if (audio && typeof audio.pause === "function") audio.pause();
      } catch {}
      return url;
    }
    await new Promise((resolve) => setTimeout(resolve, 130));
  }
  try {
    const audio = document.querySelector(
      "audio#apple-music-player, audio[src]",
    );
    if (audio && typeof audio.pause === "function") audio.pause();
  } catch {}
  return "";
}

function getApplePodcastShowNotesFromDom() {
  const paragraphRoot = document.querySelector('[data-testid="paragraphs"]');
  if (paragraphRoot) {
    const parts = Array.from(paragraphRoot.querySelectorAll("p") || [])
      .map((p) => String(p.innerText || p.textContent || "").trim())
      .filter(Boolean);
    const fromParagraphs = normalizeApplePodcastShowNotes(parts.join("\n"));
    if (fromParagraphs) return fromParagraphs;
  }
  return "";
}

async function captureApplePodcastEpisode() {
  const schema = getApplePodcastEpisodeSchema();
  const canonical = getGenericCanonicalUrl();
  const sourceUrl =
    toAbsoluteHttpUrl(schema?.url || "") || canonical || location.href;
  const title =
    cleanTitle(
      String(
        schema?.name ||
          getMetaContentByKeys(["apple:title", "og:title", "twitter:title"]) ||
          "",
      ).trim(),
    ) || cleanApplePodcastDocumentTitle(document.title || "");
  const author = getApplePodcastAuthor(schema);
  const showNotes =
    getApplePodcastShowNotesFromDom() ||
    normalizeApplePodcastShowNotes(String(schema?.description || "").trim()) ||
    normalizeApplePodcastShowNotes(
      String(
        getMetaContentByKeys(["apple:description", "description"]) || "",
      ).trim(),
    );
  let audioUrl = getApplePodcastAudioUrl(schema);
  if (!audioUrl) {
    audioUrl = await probeApplePodcastAudioUrlByPlayback(schema, 2600);
  }
  const thumbnailUrl = toAbsoluteHttpUrl(
    getMetaContentByKeys(["og:image", "twitter:image", "twitter:image:src"]) ||
      schema?.thumbnailUrl ||
      "",
  );
  if (!title && !showNotes && !audioUrl) {
    return {
      ok: false,
      error: i18nText(
        "content_error_apple_podcast_episode_missing",
        undefined,
        "Apple Podcasts episode information not detected.",
      ),
    };
  }

  const mediaType = String(audioUrl).toLowerCase().includes(".m3u8")
    ? "hls"
    : "audio";
  const blocks = [];
  const media = [];
  if (audioUrl) {
    blocks.push({ type: mediaType, url: audioUrl, top: 0, order: 0 });
    media.push({ type: mediaType, url: audioUrl });
  }
  if (showNotes) {
    blocks.push({
      type: "text",
      text: showNotes,
      top: audioUrl ? 1 : 0,
      order: audioUrl ? 1 : 0,
    });
  }

  const payload = {
    sourceSite: "applepodcasts",
    url: sourceUrl,
    postId: extractApplePodcastEpisodeId(sourceUrl || location.href),
    title:
      title ||
      shortTitle(showNotes) ||
      cleanApplePodcastDocumentTitle(document.title || ""),
    text: showNotes || title || sourceUrl,
    author: author || "",
    thumbnailUrl,
    media,
    blocks,
    rect: null,
  };
  return { ok: true, payload };
}

function extractSpotifyEpisodeId(rawUrl) {
  try {
    const u = new URL(String(rawUrl || location.href || ""), location.href);
    const host = (u.hostname || "").toLowerCase();
    if (!(host === "open.spotify.com" || host.endsWith(".spotify.com")))
      return "";
    const parts = (u.pathname || "")
      .split("/")
      .filter(Boolean)
      .map((x) => String(x || "").trim());
    const embedIdx = parts.indexOf("embed");
    if (
      embedIdx >= 0 &&
      parts[embedIdx + 1] === "episode" &&
      parts[embedIdx + 2]
    ) {
      return parts[embedIdx + 2];
    }
    const idx = parts.indexOf("episode");
    if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
  } catch {}
  return "";
}

function extractSpotifyTrackId(rawUrl) {
  try {
    const u = new URL(String(rawUrl || location.href || ""), location.href);
    const host = (u.hostname || "").toLowerCase();
    if (!(host === "open.spotify.com" || host.endsWith(".spotify.com")))
      return "";
    const parts = (u.pathname || "")
      .split("/")
      .filter(Boolean)
      .map((x) => String(x || "").trim());
    const embedIdx = parts.indexOf("embed");
    if (
      embedIdx >= 0 &&
      parts[embedIdx + 1] === "track" &&
      parts[embedIdx + 2]
    ) {
      return parts[embedIdx + 2];
    }
    const idx = parts.indexOf("track");
    if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
  } catch {}
  return "";
}

function extractSpotifyItemFromUrl(rawUrl) {
  const fromTrack = extractSpotifyTrackId(rawUrl);
  if (fromTrack) return { kind: "track", id: fromTrack };
  const fromEpisode = extractSpotifyEpisodeId(rawUrl);
  if (fromEpisode) return { kind: "episode", id: fromEpisode };
  return { kind: "", id: "" };
}

function getCurrentSpotifyEpisodeId() {
  const fromHref = extractSpotifyEpisodeId(location.href || "");
  if (fromHref) return fromHref;
  try {
    const parts = String(location.pathname || "")
      .split("/")
      .filter(Boolean)
      .map((x) => String(x || "").trim());
    const idx = parts.indexOf("episode");
    if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
  } catch {}
  return "";
}

function getCurrentSpotifyItem() {
  const fromHref = extractSpotifyItemFromUrl(location.href || "");
  if (fromHref.id) return fromHref;
  try {
    const parts = String(location.pathname || "")
      .split("/")
      .filter(Boolean)
      .map((x) => String(x || "").trim());
    const trackIdx = parts.indexOf("track");
    if (trackIdx >= 0 && parts[trackIdx + 1]) {
      return { kind: "track", id: parts[trackIdx + 1] };
    }
    const episodeIdx = parts.indexOf("episode");
    if (episodeIdx >= 0 && parts[episodeIdx + 1]) {
      return { kind: "episode", id: parts[episodeIdx + 1] };
    }
  } catch {}
  return { kind: "", id: "" };
}

function buildSpotifyItemUrl(kind, idValue) {
  const type = String(kind || "")
    .trim()
    .toLowerCase();
  const id = String(idValue || "").trim();
  if (!id) return "";
  if (type !== "episode" && type !== "track") return "";
  return `https://open.spotify.com/${type}/${encodeURIComponent(id)}`;
}

function buildSpotifyEmbedUrl(kind, idValue) {
  const type = String(kind || "episode")
    .trim()
    .toLowerCase();
  const id = String(idValue || "").trim();
  if (!id) return "";
  if (type !== "episode" && type !== "track") return "";
  try {
    const u = new URL(
      `https://open.spotify.com/embed/${type}/${encodeURIComponent(id)}`,
    );
    u.searchParams.set("utm_source", "generator");
    return u.toString();
  } catch {
    return "";
  }
}

function normalizeSpotifyShowNotes(raw) {
  return String(raw || "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n?\s*(?:\u2026|\.{3})\s*show more\s*$/i, "")
    .replace(/\n?\s*show more\s*$/i, "")
    .replace(/\n?\s*show less\s*$/i, "")
    .trim();
}

function getSpotifyEpisodeTitle() {
  const selectors = [
    '[data-testid="episodeTitle"]',
    '[data-testid="entityTitle"]',
    "main h1",
  ];
  for (const sel of selectors) {
    const t = cleanTitle(
      String(document.querySelector(sel)?.textContent || "").trim(),
    );
    if (t) return t;
  }
  const fallback = cleanTitle(document.title || "");
  return String(fallback || "")
    .replace(/\s*\|\s*Podcast on Spotify\s*$/i, "")
    .replace(/\s*-\s*[^-]+?\s*\|\s*Podcast on Spotify\s*$/i, "")
    .trim();
}

function getSpotifyEpisodeAuthor() {
  const selectors = [
    '[data-testid="entityAuthor"] [data-testid="showTitle"]',
    '[data-testid="showTitle"]',
    '[data-testid="entitySubTitle"]',
    '[data-testid="entityAuthor"]',
  ];
  for (const sel of selectors) {
    const t = String(document.querySelector(sel)?.textContent || "").trim();
    if (t) return t;
  }
  const title = String(document.title || "").trim();
  const songArtistMatch = title.match(
    /song and lyrics by\s+(.+?)\s*\|\s*spotify\s*$/i,
  );
  if (songArtistMatch?.[1]) return String(songArtistMatch[1]).trim();
  const m = title.match(/-\s*([^|]+?)\s*\|\s*Podcast on Spotify/i);
  return m?.[1] ? String(m[1]).trim() : "";
}

function parseBestSpotifyImageFromSrcset(srcset) {
  const raw = String(srcset || "").trim();
  if (!raw) return "";
  const items = raw
    .split(",")
    .map((part) => {
      const s = String(part || "").trim();
      if (!s) return null;
      const segs = s.split(/\s+/).filter(Boolean);
      const url = toAbsoluteHttpUrl(segs[0] || "");
      if (!url) return null;
      const widthToken = segs.find((x) => /w$/i.test(x));
      const width = Number.parseInt(
        String(widthToken || "").replace(/w$/i, ""),
        10,
      );
      return {
        url,
        width: Number.isFinite(width) ? width : 0,
      };
    })
    .filter(Boolean);
  if (!items.length) return "";
  const prefer = items.find((x) => /ab6765630000ba8a/i.test(x.url));
  if (prefer?.url) return prefer.url;
  items.sort((a, b) => Number(b.width || 0) - Number(a.width || 0));
  return items[0]?.url || "";
}

function getSpotifyThumbnailUrl(itemKind = "") {
  const kind = String(itemKind || "")
    .trim()
    .toLowerCase();
  const episodeRoot = document.querySelector('[data-testid="episode"]');
  const roots = [episodeRoot, document.querySelector("main"), document];
  const candidates = [];
  const push = (url, width = 0) => {
    const u = toAbsoluteHttpUrl(url || "");
    if (!u) return;
    if (candidates.some((x) => x.url === u)) return;
    candidates.push({ url: u, width: Number(width) || 0 });
  };
  const collectFromImage = (img, pushFn) => {
    if (!img || typeof pushFn !== "function") return;
    const srcset = String(img.getAttribute("srcset") || "").trim();
    if (srcset) {
      const parts = srcset.split(",");
      for (const part of parts) {
        const segs = String(part || "")
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        const widthToken = segs.find((x) => /w$/i.test(x));
        const width = Number.parseInt(
          String(widthToken || "").replace(/w$/i, ""),
          10,
        );
        pushFn(segs[0] || "", Number.isFinite(width) ? width : 0);
      }
    }
    pushFn(img.getAttribute("src") || img.src || "", 0);
  };

  // Episode 页优先取主卡片封面，避免误取推荐区或播放器其它图片
  if (kind === "episode" && episodeRoot) {
    const episodeCandidates = [];
    const pushEpisode = (url, width = 0) => {
      const u = toAbsoluteHttpUrl(url || "");
      if (!u) return;
      if (episodeCandidates.some((x) => x.url === u)) return;
      episodeCandidates.push({ url: u, width: Number(width) || 0 });
    };
    const episodeImgs = Array.from(
      episodeRoot.querySelectorAll(
        [
          'img[src*="i.scdn.co/image/ab676563"]',
          'img[srcset*="ab676563"]',
          'div[draggable="false"] > img[loading="eager"][src*="i.scdn.co/image/"]',
        ].join(","),
      ) || [],
    );
    for (const img of episodeImgs) {
      collectFromImage(img, pushEpisode);
    }
    if (episodeCandidates.length) {
      const bestEpisode = parseBestSpotifyImageFromSrcset(
        episodeCandidates
          .map((x) => `${x.url} ${x.width ? `${x.width}w` : ""}`.trim())
          .join(", "),
      );
      if (bestEpisode) return bestEpisode;
      const podcast = episodeCandidates.find((x) => /ab676563/i.test(x.url));
      if (podcast?.url) return podcast.url;
      episodeCandidates.sort(
        (a, b) => Number(b.width || 0) - Number(a.width || 0),
      );
      if (episodeCandidates[0]?.url) return episodeCandidates[0].url;
    }
  }

  for (const root of roots) {
    if (!root) continue;
    const imgs = Array.from(
      root.querySelectorAll?.('img[data-testid="entity-image"]') || [],
    );
    for (const img of imgs) {
      collectFromImage(img, push);
    }
  }
  if (kind === "track") {
    const album = candidates.find((x) => /ab67616d/i.test(x.url));
    if (album?.url) return album.url;
  }
  if (kind === "episode") {
    const podcast = candidates.find((x) => /ab676563/i.test(x.url));
    if (podcast?.url) return podcast.url;
  }
  const bestFromSrcset = parseBestSpotifyImageFromSrcset(
    candidates
      .map((x) => `${x.url} ${x.width ? `${x.width}w` : ""}`.trim())
      .join(", "),
  );
  if (bestFromSrcset) return bestFromSrcset;
  if (candidates.length) {
    candidates.sort((a, b) => Number(b.width || 0) - Number(a.width || 0));
    if (candidates[0]?.url) return candidates[0].url;
  }
  return toAbsoluteHttpUrl(
    getMetaContentByKeys(["og:image", "twitter:image", "twitter:image:src"]) ||
      "",
  );
}

function getSpotifyDescriptionContainer() {
  const episodeRoot = document.querySelector('[data-testid="episode"]');
  if (!episodeRoot) return null;
  const direct = episodeRoot.querySelector(
    '[data-testid="episodeDescription"]',
  );
  if (direct) return direct;
  const heading = Array.from(
    episodeRoot.querySelectorAll("h2,div,span") || [],
  ).find((el) =>
    /^episode description$/i.test(String(el.textContent || "").trim()),
  );
  if (heading?.nextElementSibling) return heading.nextElementSibling;
  const showMoreBtn = episodeRoot.querySelector("button[aria-expanded]");
  if (showMoreBtn?.parentElement) {
    return showMoreBtn.parentElement;
  }
  const actionBar = episodeRoot.querySelector('[data-testid="action-bar"]');
  const actionWrap = actionBar?.closest?.(".contentSpacing");
  if (actionWrap?.nextElementSibling) return actionWrap.nextElementSibling;
  return null;
}

function getSpotifyShowNotesFromDom() {
  const container = getSpotifyDescriptionContainer();
  if (!container) return "";
  let text = normalizeSpotifyShowNotes(
    String(container.innerText || container.textContent || "").trim(),
  );
  text = text
    .replace(/\n(?:See all episodes|More episodes like this)\b[\s\S]*$/i, "")
    .trim();
  return normalizeSpotifyShowNotes(text);
}

function expandSpotifyDescriptionIfNeeded() {
  const episodeRoot = document.querySelector('[data-testid="episode"]');
  if (!episodeRoot) return false;
  const buttons = Array.from(
    episodeRoot.querySelectorAll('button[aria-expanded="false"]') || [],
  );
  let clicked = false;
  for (const btn of buttons) {
    const text = String(
      btn.innerText || btn.textContent || btn.getAttribute("aria-label") || "",
    )
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (text && !/show more|more|更多|展开|顯示更多|显示更多/i.test(text)) {
      continue;
    }
    try {
      btn.click();
      btn.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
      clicked = true;
    } catch {}
  }
  return clicked;
}

async function waitForSpotifyDescriptionReady(maxWaitMs = 1400) {
  const startedAt = Date.now();
  let best = "";
  while (Date.now() - startedAt < maxWaitMs) {
    const text = getSpotifyShowNotesFromDom();
    if (text) best = text;
    if (best && !/(?:\u2026|\.{3})\s*show more$/i.test(best)) return best;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return best;
}

async function captureSpotifyEpisode() {
  const canonical = getGenericCanonicalUrl();
  const current = getCurrentSpotifyItem();
  const fromCanonical = extractSpotifyItemFromUrl(
    toAbsoluteHttpUrl(canonical || "") || "",
  );
  const spotifyKind = String(current.kind || fromCanonical.kind || "")
    .trim()
    .toLowerCase();
  const spotifyId = String(current.id || fromCanonical.id || "").trim();
  if (!spotifyId || (spotifyKind !== "episode" && spotifyKind !== "track")) {
    return {
      ok: false,
      error: i18nText(
        "content_error_spotify_resource_missing",
        undefined,
        "Spotify resource ID not detected.",
      ),
    };
  }
  const sourceUrl =
    buildSpotifyItemUrl(spotifyKind, spotifyId) || location.href;
  const embedUrl = buildSpotifyEmbedUrl(spotifyKind, spotifyId);
  if (spotifyKind === "episode") {
    const expanded = expandSpotifyDescriptionIfNeeded();
    if (expanded) {
      await waitForSpotifyDescriptionReady(1600);
    }
  }

  const title = getSpotifyEpisodeTitle();
  const author = getSpotifyEpisodeAuthor();
  let showNotes = "";
  if (spotifyKind === "episode") {
    showNotes = getSpotifyShowNotesFromDom();
    if (!showNotes) {
      const metaDesc = normalizeSpotifyShowNotes(
        String(
          getMetaContentByKeys([
            "description",
            "og:description",
            "twitter:description",
          ]) || "",
        ).trim(),
      );
      if (metaDesc && !/^listen to\b/i.test(metaDesc)) {
        showNotes = metaDesc;
      }
    }
  }
  const thumbnailUrl = getSpotifyThumbnailUrl(spotifyKind);

  if (!title && !showNotes && !embedUrl) {
    return {
      ok: false,
      error: i18nText(
        "content_error_spotify_episode_missing",
        undefined,
        "Spotify episode information not detected.",
      ),
    };
  }

  const blocks = [];
  if (embedUrl) {
    blocks.push({
      type: "embed",
      provider: "spotify",
      url: embedUrl,
      episodeUrl: sourceUrl,
      top: 0,
      order: 0,
    });
  }
  if (showNotes) {
    blocks.push({
      type: "text",
      text: showNotes,
      top: embedUrl ? 1 : 0,
      order: embedUrl ? 1 : 0,
    });
  }

  const payload = {
    sourceSite: "spotify",
    url: sourceUrl,
    postId: spotifyId || "",
    title:
      title ||
      shortTitle(showNotes) ||
      cleanTitle(document.title || "") ||
      sourceUrl,
    text: showNotes || title || sourceUrl,
    author: author || "",
    thumbnailUrl: thumbnailUrl || "",
    media: [],
    blocks,
    rect: null,
  };
  return { ok: true, payload };
}

function parseThreadsPostUrl(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw, location.href);
    const host = (u.hostname || "").toLowerCase();
    if (
      host !== "threads.com" &&
      host !== "www.threads.com" &&
      !host.endsWith(".threads.com") &&
      host !== "threads.net" &&
      host !== "www.threads.net" &&
      !host.endsWith(".threads.net")
    ) {
      return null;
    }
    const m = (u.pathname || "").match(/^\/@([^/]+)\/post\/([^/?#]+)/i);
    if (!m) return null;
    const vanity = decodeURIComponent(String(m[1] || "").trim());
    const shortcode = decodeURIComponent(String(m[2] || "").trim());
    if (!vanity || !shortcode) return null;
    return {
      vanity,
      handle: `@${vanity}`,
      shortcode,
      canonicalUrl: `https://www.threads.com/@${vanity}/post/${shortcode}`,
    };
  } catch {
    return null;
  }
}

function resolveThreadsExternalUrl(rawUrl) {
  const abs = toAbsoluteHttpUrl(rawUrl);
  if (!abs) return "";
  try {
    const u = new URL(abs);
    const host = (u.hostname || "").toLowerCase();
    if (host === "l.threads.com" || host.endsWith(".l.threads.com")) {
      const encoded =
        u.searchParams.get("u") || u.searchParams.get("url") || "";
      if (encoded) {
        const decoded = decodeURIComponent(encoded);
        const direct = toAbsoluteHttpUrl(decoded);
        if (direct) return direct;
      }
    }
  } catch {}
  return abs;
}

function isThreadsUiNoiseText(rawText) {
  const raw = String(rawText || "")
    .replace(/\u00a0/g, " ")
    .trim();
  if (!raw) return true;
  const normalized = normalizeTextForCompare(raw).replace(/[.!?:;,]+$/g, "");
  if (!normalized) return true;
  if (
    normalized === "translate" ||
    normalized === "top" ||
    normalized === "recent" ||
    normalized === "view activity" ||
    normalized === "like" ||
    normalized === "reply" ||
    normalized === "repost" ||
    normalized === "share" ||
    normalized === "follow" ||
    normalized === "more" ||
    normalized === "post is shared to fediverse"
  ) {
    return true;
  }
  if (/^\d+[smhdwy]$/i.test(normalized)) return true;
  if (/^\d{1,2}\s*\/\s*\d{1,2}$/.test(normalized)) return true;
  if (/^\d+(?:[.,]\d+)?[kmb]?$/i.test(normalized)) return true;
  return false;
}

function isThreadsMetaMarkerLine(rawText) {
  const normalized = normalizeTextForCompare(rawText).replace(/[.!?:;,]+$/g, "");
  if (!normalized) return false;
  if (normalized === "pinned" || normalized === "author") return true;
  const compact = normalized.replace(/\s+/g, "");
  return compact === "·" || compact === "•";
}

function isThreadsRepostMetaLine(rawText) {
  const line = String(rawText || "")
    .replace(/\u00a0/g, " ")
    .trim();
  if (!line) return false;
  const normalized = normalizeTextForCompare(line).replace(/[.!?:;,]+$/g, "");
  if (!normalized) return false;
  return /(?:^|\s)reposted\s+(?:\d+(?:\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)))(?:\s*ago)?$/i.test(
    normalized,
  );
}

function isThreadsThreadUiLabelLine(rawText) {
  const normalized = normalizeTextForCompare(rawText).replace(/[.!?:;,]+$/g, "");
  if (!normalized) return false;
  return (
    /^(?:first|second|third|fourth|fifth|last|previous|next)\s+thread$/i.test(
      normalized,
    ) || /^\d+(?:st|nd|rd|th)\s+thread$/i.test(normalized)
  );
}

function isThreadsDomainSourceLine(rawText) {
  const line = String(rawText || "")
    .replace(/\u00a0/g, " ")
    .trim()
    .toLowerCase();
  if (!line) return false;
  return /^(?:www\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?$/i.test(line);
}

function getNormalizedThreadsUrlHost(rawText) {
  const raw = String(rawText || "").trim();
  if (!raw || !/^https?:\/\//i.test(raw)) return "";
  try {
    const u = new URL(raw);
    return String(u.hostname || "").toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function scoreThreadsPostContainer(node, permalinkPath) {
  if (!node) return Number.NEGATIVE_INFINITY;
  if (node.closest?.("header,footer,nav,aside"))
    return Number.NEGATIVE_INFINITY;
  const text = String(node.innerText || node.textContent || "").trim();
  if (!text) return Number.NEGATIVE_INFINITY;

  let score = Math.min(text.length, 6000) / 40;
  if (node.matches?.('[data-pressable-container="true"]')) score += 240;
  if (node.matches?.("[data-pressable-container]")) score += 80;
  if (node.querySelector?.("span[dir='auto']")) score += 100;
  if (node.querySelector?.("time")) score += 60;
  if (permalinkPath && node.querySelector?.(`a[href*="${permalinkPath}"]`)) {
    score += 100;
  }
  if (/^@?[a-z0-9._]{2,30}$/i.test(text)) score -= 200;
  if (text.length < 40) score -= 180;
  return score;
}

function pickThreadsPostContainer(anchor, permalinkPath = "") {
  if (!anchor) return null;
  const candidates = [];
  const seen = new Set();
  const push = (node) => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    candidates.push(node);
  };
  push(anchor.closest?.('[data-pressable-container="true"]'));
  push(anchor.closest?.("[data-pressable-container]"));
  push(anchor.closest?.("article"));
  push(anchor.closest?.("[role='article']"));
  push(anchor.closest?.("[role='group']"));
  push(anchor.parentElement);
  let cur = anchor.parentElement;
  for (let i = 0; i < 8 && cur; i += 1) {
    push(cur);
    cur = cur.parentElement;
  }
  if (!candidates.length) return null;
  let best = candidates[0];
  let bestScore = scoreThreadsPostContainer(best, permalinkPath);
  for (const c of candidates.slice(1)) {
    const s = scoreThreadsPostContainer(c, permalinkPath);
    if (s > bestScore) {
      best = c;
      bestScore = s;
    }
  }
  return best || null;
}

function getThreadsRectTargetArea(node) {
  const rect = node?.getBoundingClientRect?.();
  if (!rect) return 0;
  return Math.max(0, rect.width) * Math.max(0, rect.height);
}

function isThreadsExternalPreviewAnchor(anchor) {
  if (!anchor?.getAttribute) return false;
  const resolved = resolveThreadsExternalUrl(
    anchor.getAttribute("href") || anchor.href || "",
  );
  if (!resolved || parseThreadsPostUrl(resolved)) return false;
  if (/threads\.com\/@/i.test(resolved)) return false;
  return !!anchor.querySelector?.("img,video");
}

function isThreadsExternalPreviewTextNode(node) {
  return isThreadsExternalPreviewAnchor(node?.closest?.("a[href]"));
}

function isThreadsExternalPreviewImageNode(node) {
  return isThreadsExternalPreviewAnchor(node?.closest?.("a[href]"));
}

function getThreadsAnchorPostContext(anchor) {
  return (
    anchor?.closest?.(
      '[data-pressable-container="true"], [data-pressable-container], article, [role="article"], [role="group"], [role="region"]',
    ) || null
  );
}

function pickThreadsCaptureRectTarget(entry) {
  const anchor = entry?.anchor || null;
  const container = entry?.container || null;
  const candidates = [];
  const seen = new Set();
  const containerRect = container?.getBoundingClientRect?.() || null;
  const leadingBandBottom = containerRect
    ? containerRect.top +
      Math.min(Math.max(containerRect.height * 0.12, 140), 260)
    : Number.POSITIVE_INFINITY;
  const push = (node) => {
    if (!node || seen.has(node)) return;
    const area = getThreadsRectTargetArea(node);
    if (area <= 0) return;
    const text = String(node.innerText || node.textContent || "").trim();
    const hasMedia = !!node.querySelector?.("img,video");
    if (!hasMedia && text.length < 20) return;
    seen.add(node);
    candidates.push(node);
  };

  push(anchor?.closest?.('[data-pressable-container="true"]'));
  push(anchor?.closest?.("[data-pressable-container]"));
  push(anchor?.closest?.("article"));
  push(anchor?.closest?.("[role='article']"));
  push(anchor?.closest?.("[role='group']"));
  push(container);

  if (container?.querySelectorAll) {
    const innerTargets = Array.from(
      container.querySelectorAll(
        "[data-pressable-container='true'], article, [role='article'], [role='group']",
      ) || [],
    );
    for (const node of innerTargets) {
      if (!node || node === container || seen.has(node)) continue;
      const rect = node.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;
      if (rect.top > leadingBandBottom) continue;
      const text = String(node.innerText || node.textContent || "").trim();
      if (text.length < 40) continue;
      push(node);
    }
  }

  if (!candidates.length) return container || null;

  const leadingCandidates = candidates.filter((candidate) => {
    const rect = candidate?.getBoundingClientRect?.();
    return !rect || rect.top <= leadingBandBottom;
  });
  const pool = leadingCandidates.length ? leadingCandidates : candidates;

  let best = pool[0];
  let bestArea = getThreadsRectTargetArea(best);
  for (const candidate of pool.slice(1)) {
    const area = getThreadsRectTargetArea(candidate);
    if (area > 0 && area < bestArea) {
      best = candidate;
      bestArea = area;
    }
  }
  return best || container || null;
}

function isThreadsCaptureIncludedButton(node) {
  const label = String(
    node?.getAttribute?.("aria-label") || node?.innerText || node?.textContent || "",
  )
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!label) return true;
  return !(
    /^(?:more|更多|更多選項|翻译|翻譯|translate|create|创建|建立|notifications|通知|home|首页|主頁|profile|主页|固定|pinned|back|返回|audio is muted|audio is playing|fediverse)\b/.test(
      label,
    ) || /view activity|查看动态|查看活動/.test(label)
  );
}

function isThreadsCaptureTailNoiseNode(node) {
  const text = normalizeTextForCompare(node?.innerText || node?.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return false;
  return /^(?:view activity|查看动态|查看活動)$/.test(text);
}

function getThreadsCaptureRect(node) {
  if (!node?.querySelectorAll || !node.getBoundingClientRect) {
    return getBoundingRect(node);
  }
  const rootRect = node.getBoundingClientRect();
  if (rootRect.width <= 0 || rootRect.height <= 0) return getBoundingRect(node);

  let maxBottom = rootRect.top;
  const candidates = Array.from(
    node.querySelectorAll(
      "img,video,span[dir='auto'],div[dir='auto'],a[dir='auto'],button,[role='button']",
    ) || [],
  );
  for (const el of candidates) {
    if (!isElementVisible(el)) continue;
    if (isThreadsCaptureTailNoiseNode(el)) continue;
    if (
      (el.matches?.("button,[role='button']") &&
        !isThreadsCaptureIncludedButton(el)) ||
      el.closest?.("time,abbr,svg")
    ) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    maxBottom = Math.max(maxBottom, rect.bottom);
  }

  if (!(maxBottom > rootRect.top)) return getBoundingRect(node);

  const rect = {
    x: rootRect.x,
    y: rootRect.y,
    width: rootRect.width,
    height: Math.min(rootRect.height, Math.max(1, maxBottom - rootRect.top + 100)),
  };
  return buildCaptureRectFromClientRect(rect);
}

function collectThreadsPermalinkEntries() {
  const anchors = Array.from(
    document.querySelectorAll('a[href*="/@"][href*="/post/"]') || [],
  );
  const out = [];
  for (const anchor of anchors) {
    const parsed = parseThreadsPostUrl(
      anchor.getAttribute("href") || anchor.href || "",
    );
    if (!parsed) continue;
    if (!getThreadsAnchorPostContext(anchor)) continue;
    const permalinkPath = `/@${parsed.vanity}/post/${parsed.shortcode}`;
    const container = pickThreadsPostContainer(anchor, permalinkPath);
    const top = nodeTop(container || anchor, Number.MAX_SAFE_INTEGER);
    out.push({
      ...parsed,
      anchor,
      container,
      top,
    });
  }
  return out;
}

function dedupeThreadsEntries(entries) {
  const byShortcode = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const code = String(entry?.shortcode || "").trim();
    if (!code) continue;
    const key = code.toUpperCase();
    const prev = byShortcode.get(key);
    if (!prev) {
      byShortcode.set(key, entry);
      continue;
    }
    const prevScore = scoreThreadsPostContainer(prev.container, "");
    const nextScore = scoreThreadsPostContainer(entry.container, "");
    if (
      nextScore > prevScore ||
      (nextScore === prevScore && entry.top < prev.top)
    ) {
      byShortcode.set(key, entry);
    }
  }
  return Array.from(byShortcode.values()).sort((a, b) => a.top - b.top);
}

function extractThreadsThreadIndex(container) {
  const text = String(container?.innerText || container?.textContent || "");
  if (!text) return null;
  const re = /(\d{1,2})\s*\/\s*(\d{1,2})/g;
  let best = null;
  let m;
  while ((m = re.exec(text))) {
    const index = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    if (!Number.isFinite(index) || !Number.isFinite(total)) continue;
    if (index < 1 || total < 2 || total > 50 || index > total) continue;
    if (!best) {
      best = { index, total };
      continue;
    }
    if (best.index !== 1 && index === 1) {
      best = { index, total };
      continue;
    }
    if (total > best.total) best = { index, total };
  }
  return best;
}

function pickThreadsThreadEntries(entries, rootIndex) {
  const rootEntry = entries?.[rootIndex] || entries?.[0] || null;
  if (!rootEntry) return [];

  const rootMarker = extractThreadsThreadIndex(rootEntry.container);
  if (!(rootMarker?.total && rootMarker.index === 1)) {
    return [rootEntry];
  }

  const picked = [rootEntry];
  for (let i = rootIndex + 1; i < entries.length; i += 1) {
    if (picked.length >= rootMarker.total) break;
    const entry = entries[i];
    if (!entry) continue;
    const marker = extractThreadsThreadIndex(entry.container);
    const expectedIndex = picked.length + 1;
    if (marker?.total === rootMarker.total && marker.index === expectedIndex) {
      picked.push(entry);
      continue;
    }
    if (marker?.index === 1) break;
  }

  return picked.length > 1 ? picked : [rootEntry];
}

function extractThreadsNodeTextWithLinks(node) {
  if (!node) return "";
  const clone = node.cloneNode(true);
  if (!clone) return "";

  const rewriteAnchorText = (anchor) => {
    if (!anchor?.getAttribute) return;
    const resolved = resolveThreadsExternalUrl(
      anchor.getAttribute("href") || anchor.href || "",
    );
    if (!resolved) return;
    if (parseThreadsPostUrl(resolved)) return;
    anchor.replaceWith(document.createTextNode(resolved));
  };

  if (clone.matches?.("a[href]")) {
    const selfUrl = resolveThreadsExternalUrl(
      clone.getAttribute("href") || clone.href || "",
    );
    if (selfUrl && !parseThreadsPostUrl(selfUrl)) {
      clone.textContent = selfUrl;
    }
  }

  const nestedAnchors = Array.from(clone.querySelectorAll("a[href]") || []);
  for (const anchor of nestedAnchors) rewriteAnchorText(anchor);

  const emojiImgs = Array.from(clone.querySelectorAll("img[alt]") || []);
  for (const img of emojiImgs) {
    img.replaceWith(
      document.createTextNode(String(img.getAttribute("alt") || "")),
    );
  }

  return String(clone.textContent || "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function collectThreadsYouTubePreviewTitleSet(container) {
  const out = new Set();
  if (!container) return out;
  const anchors = Array.from(container.querySelectorAll("a[href]") || []);
  for (const anchor of anchors) {
    const resolved = resolveThreadsExternalUrl(
      anchor.getAttribute("href") || anchor.href || "",
    );
    const info = classifyVideoUrl(resolved, "");
    if (info?.kind !== "youtube") continue;
    const raws = [
      anchor.textContent || "",
      anchor.getAttribute("aria-label") || "",
      anchor.getAttribute("title") || "",
      anchor.querySelector("img[alt]")?.getAttribute("alt") || "",
    ];
    for (const raw of raws) {
      const cleaned = String(raw || "")
        .replace(/\u00a0/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleaned) continue;
      if (/^https?:\/\//i.test(cleaned)) continue;
      if (/^(?:www\.)?(youtube\.com|youtu\.be)$/i.test(cleaned)) continue;
      if (cleaned.length < 12) continue;
      const normalized = normalizeTextForCompare(cleaned).replace(
        /[.!?:;,]+$/g,
        "",
      );
      if (normalized) out.add(normalized);
    }
  }
  return out;
}

function sanitizeThreadsExtractedText(
  rawText,
  { hasYouTubeLinks = false, youtubeTitleNormSet = new Set() } = {},
) {
  const normalizedText = String(rawText || "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalizedText) return "";

  const out = [];
  const lines = normalizedText.split(/\n/);
  for (const line of lines) {
    let text = String(line || "").trim();
    if (!text) continue;
    text = text
      .replace(/\s+translate\s+\d{1,2}\s*\/\s*\d{1,2}\s*$/i, "")
      .replace(/\s+translate\s*$/i, "")
      .replace(/\s+\d{1,2}\s*\/\s*\d{1,2}\s*$/i, "")
      .trim();
    if (!text) continue;
    if (isLikelyThreadsDateLine(text)) continue;
    if (isThreadsRepostMetaLine(text)) continue;
    if (isThreadsThreadUiLabelLine(text)) continue;

    const normalized = normalizeTextForCompare(text).replace(/[.!?:;,]+$/g, "");
    if (!normalized) continue;
    if (isThreadsUiNoiseText(text)) continue;
    if (hasYouTubeLinks && /^(?:www\.)?(youtube\.com|youtu\.be)$/i.test(text)) {
      continue;
    }
    if (youtubeTitleNormSet.has(normalized)) continue;
    if (out.length && out[out.length - 1] === text) continue;
    out.push(text);
  }
  // Only strip Threads meta marker cluster like "Pinned · Author";
  // keep standalone "Pinned"/"Author" in normal content.
  const outFiltered = out.filter((text, idx, arr) => {
    if (!isThreadsMetaMarkerLine(text)) return true;
    const prev = idx > 0 ? arr[idx - 1] : "";
    const next = idx + 1 < arr.length ? arr[idx + 1] : "";
    return !(
      isThreadsMetaMarkerLine(prev) || isThreadsMetaMarkerLine(next)
    );
  });

  const outWithoutCardSources = outFiltered.filter((text, idx, arr) => {
    if (!isThreadsDomainSourceLine(text)) return true;
    const normalizedDomain = String(text || "")
      .trim()
      .toLowerCase()
      .replace(/^www\./, "");
    const prevHost = idx > 0 ? getNormalizedThreadsUrlHost(arr[idx - 1]) : "";
    const nextHost =
      idx + 1 < arr.length ? getNormalizedThreadsUrlHost(arr[idx + 1]) : "";
    return normalizedDomain !== prevHost && normalizedDomain !== nextHost;
  });

  return outWithoutCardSources
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractThreadsPostText(container, authorHandle = "") {
  if (!container) return "";
  const lines = [];
  const youtubeTitleNormSet = collectThreadsYouTubePreviewTitleSet(container);
  const hasYouTubeLinks = Array.from(
    container.querySelectorAll("a[href]") || [],
  ).some((anchor) => {
    const resolved = resolveThreadsExternalUrl(
      anchor.getAttribute("href") || anchor.href || "",
    );
    return classifyVideoUrl(resolved, "")?.kind === "youtube";
  });
  const lineNodes = Array.from(
    container.querySelectorAll(
      "span[dir='auto'], div[dir='auto'], a[dir='auto']",
    ) || [],
  );
  const authorName = String(authorHandle || "")
    .replace(/^@/, "")
    .toLowerCase();
  for (const node of lineNodes) {
    if (!node) continue;
    if (node.querySelector("span[dir='auto'],div[dir='auto'],a[dir='auto']"))
      continue;
    if (isThreadsExternalPreviewTextNode(node)) continue;
    if (
      node.closest(
        "time,abbr,svg,button,[role='button'],[aria-haspopup='menu'],[aria-label*='fediverse' i],[aria-label*='More' i]",
      )
    ) {
      continue;
    }
    const profileLink = node.closest("a[href*='threads.com/@'], a[href^='/@']");
    if (profileLink && !profileLink.getAttribute("href")?.includes("/post/")) {
      const profileText = String(node.textContent || "")
        .trim()
        .replace(/^@/, "")
        .toLowerCase();
      if (authorName && profileText === authorName) continue;
    }
    const text = sanitizeThreadsExtractedText(
      extractThreadsNodeTextWithLinks(node),
      {
        hasYouTubeLinks,
        youtubeTitleNormSet,
      },
    );
    if (!text) continue;
    if (isThreadsUiNoiseText(text)) continue;
    if (lines.length && lines[lines.length - 1] === text) continue;
    lines.push(text);
  }

  if (!lines.length) {
    const clone = container.cloneNode(true);
    const previewAnchors = Array.from(clone.querySelectorAll("a[href]") || []);
    for (const anchor of previewAnchors) {
      if (!isThreadsExternalPreviewAnchor(anchor)) continue;
      anchor.remove();
    }
    return sanitizeThreadsExtractedText(
      String(clone.innerText || clone.textContent || ""),
      { hasYouTubeLinks, youtubeTitleNormSet },
    );
  }
  return sanitizeThreadsExtractedText(lines.join("\n"), {
    hasYouTubeLinks,
    youtubeTitleNormSet,
  });
}

function isThreadsLikelyAvatarImage(img, src) {
  const alt = String(img?.getAttribute?.("alt") || "").toLowerCase();
  if (alt.includes("profile picture")) return true;
  const width = Number.parseInt(
    String(img?.getAttribute?.("width") || img?.width || ""),
    10,
  );
  const height = Number.parseInt(
    String(img?.getAttribute?.("height") || img?.height || ""),
    10,
  );
  if (Number.isFinite(width) && Number.isFinite(height)) {
    if (width <= 72 && height <= 72) return true;
  }
  const lowerSrc = String(src || "").toLowerCase();
  if (/profile[_-]?pic|profile_images/.test(lowerSrc)) return true;
  return false;
}

function extractThreadsImageUrlCandidates(img) {
  const out = [];
  if (!img) return out;
  const push = (raw) => {
    const abs = toAbsoluteHttpUrl(raw);
    if (!abs || out.includes(abs)) return;
    out.push(abs);
  };

  push(img.currentSrc || "");
  push(img.getAttribute("src") || "");
  push(img.getAttribute("data-src") || "");
  push(img.getAttribute("data-original") || "");
  push(img.getAttribute("data-url") || "");

  const srcset = String(img.getAttribute("srcset") || "").trim();
  if (srcset) {
    const parts = srcset
      .split(",")
      .map((p) => p.trim().split(/\s+/)[0])
      .filter(Boolean);
    for (const p of parts) push(p);
  }
  return out;
}

function getThreadsImageSizeScore(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    const stp = String(u.searchParams.get("stp") || "").toLowerCase();
    if (!stp) return Number.MAX_SAFE_INTEGER / 4;
    let best = 0;
    for (const token of stp.split("_")) {
      const m = token.match(/^[ps](\d+)x(\d+)$/i);
      if (!m) continue;
      const w = Number.parseInt(m[1], 10);
      const h = Number.parseInt(m[2], 10);
      if (!Number.isFinite(w) || !Number.isFinite(h)) continue;
      const area = w * h;
      if (area > best) best = area;
    }
    if (best > 0) return best;
    return Number.MAX_SAFE_INTEGER / 8;
  } catch {
    return 0;
  }
}

function getBestThreadsImageUrl(img) {
  const candidates = extractThreadsImageUrlCandidates(img);
  if (!candidates.length) return "";
  const ranked = candidates;
  let best = ranked[0];
  let bestScore = getThreadsImageSizeScore(best);
  for (const c of ranked.slice(1)) {
    const score = getThreadsImageSizeScore(c);
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best || "";
}

function isThreadsLikelyVideoCoverImage(src) {
  const lower = String(src || "").toLowerCase();
  if (!lower) return false;
  if (lower.includes("default_cover_frame")) return true;
  if (/\/t51\.71878-15\//.test(lower)) return true;
  try {
    const decoded = decodeURIComponent(lower);
    if (decoded.includes("default_cover_frame")) return true;
  } catch {}
  return false;
}

function isThreadsLikelyYouTubePreviewImage(img, src) {
  const lowerSrc = String(src || "").toLowerCase();
  if (!lowerSrc) return false;
  if (
    lowerSrc.includes("ytimg.com/") ||
    /[?&]utld=ytimg\.com(?:&|$)/.test(lowerSrc)
  ) {
    return true;
  }
  const anchor = img?.closest?.("a[href]");
  if (!anchor) return false;
  const resolved = resolveThreadsExternalUrl(
    anchor.getAttribute("href") || anchor.href || "",
  );
  const info = classifyVideoUrl(resolved, "");
  return info?.kind === "youtube";
}

function extractThreadsPostMediaBlocks(container, top, sharedSeen) {
  const seen = sharedSeen || new Set();
  const blocks = [];
  let offset = 0;

  const imgs = Array.from(container.querySelectorAll("img") || []);
  for (const img of imgs) {
    const src = getBestThreadsImageUrl(img);
    if (!src || seen.has(`image:${src}`)) continue;
    if (isThreadsLikelyAvatarImage(img, src)) continue;
    if (isThreadsExternalPreviewImageNode(img)) continue;
    if (isThreadsLikelyYouTubePreviewImage(img, src)) continue;
    if (isThreadsLikelyVideoCoverImage(src)) continue;
    seen.add(`image:${src}`);
    blocks.push({
      type: "image",
      url: src,
      alt: String(img.getAttribute("alt") || ""),
      top: top + offset,
    });
    offset += 0.001;
  }

  const videos = Array.from(container.querySelectorAll("video") || []);
  for (const video of videos) {
    const candidates = [
      video.getAttribute("src") || "",
      video.currentSrc || "",
      video.src || "",
      video.getAttribute("data-src") || "",
    ];
    let picked = null;
    for (const raw of candidates) {
      const info = classifyVideoUrl(raw, video.getAttribute("type") || "");
      if (info) {
        picked = info;
        break;
      }
    }
    if (!picked) {
      const sources = Array.from(video.querySelectorAll("source") || []);
      for (const source of sources) {
        const info = classifyVideoUrl(
          source.getAttribute("src") || "",
          source.getAttribute("type") || source.type || "",
        );
        if (info) {
          picked = info;
          break;
        }
      }
    }
    if (!picked) continue;
    if (picked.kind === "youtube") {
      const key = `embed:${picked.embedUrl}`;
      if (seen.has(key)) continue;
      seen.add(key);
      blocks.push({
        type: "embed",
        provider: "youtube",
        url: picked.embedUrl,
        videoUrl: picked.videoUrl,
        top: top + offset,
      });
      offset += 0.001;
      continue;
    }
    const videoUrl = picked.url || "";
    const videoType = picked.kind === "hls" ? "hls" : "video";
    const key = `${videoType}:${videoUrl}`;
    if (!videoUrl || seen.has(key)) continue;
    seen.add(key);
    blocks.push({ type: videoType, url: videoUrl, top: top + offset });
    offset += 0.001;
  }

  const linkAnchors = Array.from(container.querySelectorAll("a[href]") || []);
  for (const anchor of linkAnchors) {
    const href = anchor.getAttribute("href") || anchor.href || "";
    const resolved = resolveThreadsExternalUrl(href);
    if (!resolved) continue;
    if (parseThreadsPostUrl(resolved)) continue;
    const lower = resolved.toLowerCase();
    if (/threads\.com\/@/.test(lower)) continue;
    const videoInfo = classifyVideoUrl(resolved, "");
    if (videoInfo?.kind === "youtube") {
      const key = `embed:${videoInfo.embedUrl}`;
      if (seen.has(key)) continue;
      seen.add(key);
      blocks.push({
        type: "embed",
        provider: "youtube",
        url: videoInfo.embedUrl,
        videoUrl: videoInfo.videoUrl,
        top: top + offset,
      });
      offset += 0.001;
      continue;
    }
  }

  return blocks;
}

function isLikelyThreadsLabelLine(rawLine) {
  const line = String(rawLine || "")
    .replace(/\u00a0/g, " ")
    .trim();
  if (!line) return false;
  if (isLikelyThreadsDateLine(line)) return false;
  if (line.length > 24) return false;
  if (/^https?:\/\//i.test(line)) return false;
  if (/threads\.com|youtube\.com|youtu\.be/i.test(line)) return false;
  if (/^[#@]/.test(line)) return false;
  if (/[。！？!?]$/.test(line)) return false;
  return true;
}

function isLikelyThreadsDateLine(rawLine) {
  const line = String(rawLine || "")
    .replace(/\u00a0/g, " ")
    .trim();
  if (!line) return false;
  // 08/26/25, 8/26/2025, 2025-08-26, 2025.08.26
  if (
    /^(?:\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2})$/.test(
      line,
    )
  ) {
    return true;
  }
  // 082625, 20250826, 08262025
  const compact = line.replace(/\s+/g, "");
  if (/^[0-9/.-]+$/.test(compact)) {
    const digits = compact.replace(/\D/g, "");
    if (digits.length === 6) {
      const a = Number.parseInt(digits.slice(0, 2), 10);
      const b = Number.parseInt(digits.slice(2, 4), 10);
      const c = Number.parseInt(digits.slice(4, 6), 10);
      const mmddyy = a >= 1 && a <= 12 && b >= 1 && b <= 31 && c >= 0;
      const yymmdd = a >= 0 && a <= 99 && b >= 1 && b <= 12 && c >= 1 && c <= 31;
      if (mmddyy || yymmdd) return true;
    }
    if (digits.length === 8) {
      const y = Number.parseInt(digits.slice(0, 4), 10);
      const m = Number.parseInt(digits.slice(4, 6), 10);
      const d = Number.parseInt(digits.slice(6, 8), 10);
      const yyyymmdd = y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31;
      const mmddyyyy =
        Number.parseInt(digits.slice(0, 2), 10) >= 1 &&
        Number.parseInt(digits.slice(0, 2), 10) <= 12 &&
        Number.parseInt(digits.slice(2, 4), 10) >= 1 &&
        Number.parseInt(digits.slice(2, 4), 10) <= 31 &&
        Number.parseInt(digits.slice(4, 8), 10) >= 1900;
      if (yyyymmdd || mmddyyyy) return true;
    }
  }
  // 2025年8月26日
  if (/^\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日$/.test(line)) return true;
  return false;
}

function stripThreadsLeadingLine(text, targetLine) {
  const target = String(targetLine || "").trim();
  if (!target) return String(text || "").trim();
  const raw = String(text || "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n");
  const m = raw.match(/^(\s*)([^\n]*)(\n?)([\s\S]*)$/);
  if (!m) return raw.trim();
  const first = String(m[2] || "").trim();
  if (first !== target) return raw.trim();
  const rest = String(m[4] || "").trim();
  return rest;
}

function hasThreadsTopicArrow(root) {
  if (!root?.querySelectorAll) return false;
  const rotated = root.querySelector("[style*='rotate(270deg)']");
  if (rotated) return true;
  const paths = Array.from(root.querySelectorAll("svg path[d]") || []);
  for (const p of paths) {
    const d = String(p.getAttribute("d") || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (d.includes("m2.5 4.2 4 4 4-4")) return true;
  }
  return false;
}

function hasThreadsTopicArrowNearAnchor(anchor) {
  if (!anchor) return false;
  let cur = anchor;
  for (let i = 0; i < 5 && cur; i += 1) {
    if (hasThreadsTopicArrow(cur)) return true;
    const prev = cur.previousElementSibling;
    if (prev && hasThreadsTopicArrow(prev)) return true;
    cur = cur.parentElement;
  }
  return false;
}

function extractThreadsTopicLabelFromContainer(container) {
  if (!container) return "";
  const anchors = Array.from(
    container.querySelectorAll(
      "a[href*='serp_type=tags'][href*='tag_id='], a[href*='/search?'][href*='tag_id=']",
    ) || [],
  );
  for (const anchor of anchors) {
    if (!hasThreadsTopicArrowNearAnchor(anchor)) continue;
    const text = String(anchor.textContent || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!isLikelyThreadsLabelLine(text)) continue;
    return text;
  }
  return "";
}

function formatThreadsTitleLabel(label) {
  const raw = String(label || "")
    .replace(/\u00a0/g, " ")
    .trim()
    .replace(/^[#＃]+/, "");
  if (!raw) return "";
  return `#${raw}`;
}

function buildThreadsTitle(text, labelPrefix = "") {
  const raw = String(text || "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n");
  const titleSource = raw
    .split("\n")
    .map((line) => String(line || "").trim())
    .filter(Boolean)
    .filter((line) => !/^https?:\/\/\S+$/i.test(line))
    .join("\n");
  const base = String(titleSource || raw)
    .replace(/\s+/g, " ")
    .trim();
  const rawLabel = String(labelPrefix || "")
    .replace(/\u00a0/g, " ")
    .trim();
  const label = formatThreadsTitleLabel(rawLabel);
  if (!base) return label ? cleanTitle(label) : "";
  const main = shortThreadsTitle(base) || shortTitle(base) || cleanTitle(base);
  if (!label) return main;
  const mainNorm = normalizeTextForCompare(main).replace(/\s+/g, "");
  const rawLabelNorm = normalizeTextForCompare(rawLabel)
    .replace(/^[#＃]+/, "")
    .replace(/\s+/g, "");
  const labelNorm = normalizeTextForCompare(label).replace(/\s+/g, "");
  if (
    (rawLabelNorm && mainNorm.startsWith(rawLabelNorm)) ||
    mainNorm.startsWith(labelNorm)
  ) {
    return main;
  }
  return cleanTitle(`${label}：${main}`);
}

function findThreadsEntryIndexByShortcode(entries, shortcode) {
  const target = String(shortcode || "").trim().toUpperCase();
  if (!target) return -1;
  return (Array.isArray(entries) ? entries : []).findIndex(
    (entry) => String(entry?.shortcode || "").trim().toUpperCase() === target,
  );
}

async function captureThreadsPost() {
  const canonical = getGenericCanonicalUrl();
  const parsedFromLocation = parseThreadsPostUrl(location.href);
  const parsedFromCanonical = parseThreadsPostUrl(canonical || "");
  const parsedCurrent = parsedFromLocation || parsedFromCanonical;
  if (!parsedCurrent) {
    return {
      ok: false,
      error: i18nText(
        "content_error_threads_url_missing",
        undefined,
        "Threads post URL not detected.",
      ),
    };
  }

  const authorHandle = parsedCurrent.handle || "";
  const allEntries = dedupeThreadsEntries(collectThreadsPermalinkEntries());
  let ordered = allEntries.filter((entry) => {
    if (!authorHandle) return true;
    return (
      String(entry.handle || "").toLowerCase() === authorHandle.toLowerCase()
    );
  });
  if (!ordered.length) ordered = allEntries.slice();
  if (!ordered.length) {
    return {
      ok: false,
      error: i18nText(
        "content_error_threads_content_missing",
        undefined,
        "Threads post content not found.",
      ),
    };
  }

  let rootIndex = findThreadsEntryIndexByShortcode(ordered, parsedCurrent.shortcode);
  if (rootIndex < 0) {
    const allRootIndex = findThreadsEntryIndexByShortcode(
      allEntries,
      parsedCurrent.shortcode,
    );
    if (allRootIndex >= 0) {
      ordered = allEntries.slice();
      rootIndex = allRootIndex;
    }
  }
  if (rootIndex < 0) {
    const fallbackContainer =
      document.querySelector(
        "main [data-pressable-container='true'], main article, main [role='article'], [data-pressable-container='true'], article, [role='article']",
      ) || document.body;
    ordered = [
      {
        ...parsedCurrent,
        anchor: null,
        container: fallbackContainer,
        top: nodeTop(fallbackContainer, 0),
      },
    ];
    rootIndex = 0;
  }

  const rootEntry = ordered[rootIndex] || ordered[0];
  const resolvedAuthorHandle =
    String(rootEntry?.handle || "").trim() || authorHandle || "";
  const rectTarget = pickThreadsCaptureRectTarget(rootEntry);
  let picked = pickThreadsThreadEntries(ordered, rootIndex);
  if (!picked.length) picked = [rootEntry].filter(Boolean);

  if (rectTarget) {
    await ensureArticleVisibleForCapture(rectTarget);
  }

  const blocks = [];
  const texts = [];
  const textBlockIndexes = [];
  const sharedSeen = new Set();
  let order = 0;
  for (let i = 0; i < picked.length; i += 1) {
    const entry = picked[i];
    const container = entry?.container;
    if (!container) continue;
    const top = Number.isFinite(entry.top) ? entry.top : i;
    const text = extractThreadsPostText(container, resolvedAuthorHandle);
    if (i > 0) {
      blocks.push({
        type: "html",
        html: "<hr>",
        text: "",
        top: top - 0.01,
        order: order++,
      });
    }
    if (text) {
      blocks.push({ type: "text", text, top, order: order++ });
      textBlockIndexes.push(blocks.length - 1);
      texts.push(text);
    }
    const mediaBlocks = extractThreadsPostMediaBlocks(
      container,
      top + 0.01,
      sharedSeen,
    );
    for (const b of mediaBlocks) {
      blocks.push({ ...b, order: order++ });
    }
  }

  const labelToUse = extractThreadsTopicLabelFromContainer(rootEntry?.container);
  if (labelToUse) {
    for (let i = 0; i < textBlockIndexes.length; i += 1) {
      const blockIndex = textBlockIndexes[i];
      const originalText = String(texts[i] || "");
      const cleanedText = stripThreadsLeadingLine(originalText, labelToUse);
      texts[i] = cleanedText;
      if (blocks[blockIndex]) {
        blocks[blockIndex] = { ...blocks[blockIndex], text: cleanedText };
      }
    }
  }

  if (!blocks.length) {
    const fallbackRoot =
      rootEntry?.container ||
      rootEntry?.anchor?.closest("main") ||
      document.body;
    const fallbackBlocks = extractGenericBlocks(fallbackRoot);
    if (!fallbackBlocks.length) {
      return {
        ok: false,
        error: i18nText(
          "content_error_threads_body_missing",
          undefined,
          "Threads body could not be extracted.",
        ),
      };
    }
    const fallbackText = collectTextFromBlocks(fallbackBlocks);
    return {
      ok: true,
      payload: {
        sourceSite: "threads",
        url: parsedCurrent.canonicalUrl,
        postId: parsedCurrent.shortcode || "",
        title:
          buildThreadsTitle(fallbackText, "") ||
          cleanTitle(document.title || "") ||
          parsedCurrent.shortcode,
        text: fallbackText || "",
        author: resolvedAuthorHandle || "",
        thumbnailUrl: getGenericThumbnailUrl(),
        media: collectMediaFromBlocks(fallbackBlocks),
        blocks: fallbackBlocks,
        rect: rectTarget
          ? getThreadsCaptureRect(rectTarget)
          : fallbackRoot
            ? getThreadsCaptureRect(fallbackRoot)
            : null,
      },
    };
  }

  const mergedText = texts.join("\n\n").trim();
  const payload = {
    sourceSite: "threads",
    url: parsedCurrent.canonicalUrl,
    postId: parsedCurrent.shortcode || "",
    title:
      buildThreadsTitle(mergedText, labelToUse) ||
      cleanTitle(document.title || "") ||
      parsedCurrent.shortcode,
    text: mergedText,
    author: resolvedAuthorHandle || "",
    thumbnailUrl: getGenericThumbnailUrl(),
    media: collectMediaFromBlocks(blocks),
    blocks,
    rect: rectTarget ? getThreadsCaptureRect(rectTarget) : null,
  };
  return { ok: true, payload };
}

function toAbsoluteHttpUrl(raw) {
  let s = String(raw || "").trim();
  s = s
    .replace(/^['"]+/, "")
    .replace(/['"]+$/, "")
    .replace(/%22$/i, "")
    .trim();
  if (!s) return "";
  try {
    const u = new URL(s, location.href);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.toString();
  } catch {
    return "";
  }
}

function getMetaContentByKeys(keys) {
  for (const key of Array.isArray(keys) ? keys : []) {
    const selectors = [
      `meta[name="${key}"]`,
      `meta[property="${key}"]`,
      `meta[itemprop="${key}"]`,
    ];
    for (const sel of selectors) {
      const v = document.querySelector(sel)?.getAttribute("content") || "";
      const t = String(v || "").trim();
      if (t) return t;
    }
  }
  return "";
}

function cleanGenericDocumentTitle(raw) {
  const t = cleanTitle(String(raw || "").trim());
  if (!t) return "";
  const stripped = t.replace(/\s*[|\-–—·•]\s*[^|\-–—·•]+$/, "").trim();
  return stripped || t;
}

function getGenericCanonicalUrl() {
  const canonical = document
    .querySelector('link[rel="canonical"]')
    ?.getAttribute("href");
  const absCanonical = toAbsoluteHttpUrl(canonical || "");
  if (absCanonical) return absCanonical;
  try {
    const u = new URL(location.href);
    u.hash = "";
    return u.toString();
  } catch {
    return location.href;
  }
}

function normalizeGenericAuthor(raw) {
  return String(raw || "")
    .replace(/\s+/g, " ")
    .replace(/^by\s+/i, "")
    .replace(/^作者[:：]?\s*/i, "")
    .replace(/^author(?:\(s\)|s)?[:：]?\s*/i, "")
    .trim();
}

function getGenericAuthorFromMeta() {
  const author = getMetaContentByKeys([
    "author",
    "authors",
    "article:author",
    "og:article:author",
    "parsely-author",
    "dc.creator",
    "dcterms.creator",
  ]);
  return normalizeGenericAuthor(author);
}

function isBadGenericAuthorText(raw) {
  const text = normalizeGenericAuthor(raw);
  if (!text) return true;
  if (text.length > 80) return true;
  if (
    /follow|share|comment|response|minute read|min read|published|updated|发表于|发布于/i.test(
      text,
    )
  ) {
    return true;
  }
  if (/^https?:\/\//i.test(text)) return true;
  if (/^\d+$/.test(text)) return true;
  return false;
}

function sanitizeGenericWebsiteName(raw) {
  return String(raw || "")
    .replace(/^@+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function getGenericMainDomain(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    const host = String(u.hostname || "")
      .toLowerCase()
      .replace(/\.+$/g, "");
    if (!host) return "";
    const labels = host.split(".").filter(Boolean);
    if (labels[0] === "www" && labels.length > 2) labels.shift();
    if (labels.length <= 2) return labels.join(".");

    const secondLevelSuffixes = new Set([
      "co.uk",
      "org.uk",
      "gov.uk",
      "ac.uk",
      "com.cn",
      "net.cn",
      "org.cn",
      "com.hk",
      "com.au",
      "co.jp",
    ]);
    const tail2 = labels.slice(-2).join(".");
    if (secondLevelSuffixes.has(tail2) && labels.length >= 3) {
      return labels.slice(-3).join(".");
    }
    return labels.slice(-2).join(".");
  } catch {
    return "";
  }
}

function getGenericWebsiteNameFromTitle() {
  const t = String(document.title || "").trim();
  if (!t) return "";
  const parts = t
    .split(/\s*[|\-–—·•]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return "";
  const tail = parts[parts.length - 1];
  if (!tail || tail.length > 48) return "";
  if (/^\d+$/.test(tail)) return "";
  return sanitizeGenericWebsiteName(tail);
}

function getGenericWebsiteName() {
  const metaSite = sanitizeGenericWebsiteName(
    getMetaContentByKeys([
      "og:site_name",
      "application-name",
      "apple-mobile-web-app-title",
    ]),
  );
  if (metaSite) return metaSite;

  const fromTitle = getGenericWebsiteNameFromTitle();
  if (fromTitle) return fromTitle;

  const domain = getGenericMainDomain(location.href);
  if (!domain) return "Website";
  const label = domain.replace(/\.[^.]+$/, "");
  if (!label) return domain;
  return label
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

function getGenericAuthorFromLabeledFields(root) {
  const scopes = [root, document].filter(Boolean);
  const labelExactRe = /^(author(?:\(s\)|s)?|作者)\s*[:：]?$/i;
  const labelInlineRe = /^(author(?:\(s\)|s)?|作者)\s*[:：]\s*(.+)$/i;
  const selectors = ["dt", "th", "strong", "b", "p", "li", "div", "span"];
  for (const scope of scopes) {
    for (const sel of selectors) {
      const nodes = Array.from(scope.querySelectorAll?.(sel) || []);
      for (const node of nodes) {
        const text = String(node.textContent || "")
          .replace(/\s+/g, " ")
          .trim();
        if (!text) continue;
        const inline = text.match(labelInlineRe);
        if (inline) {
          const candidate = normalizeGenericAuthor(inline[2] || "");
          if (!isBadGenericAuthorText(candidate)) return candidate;
        }
        if (!labelExactRe.test(text)) continue;

        const siblingText = normalizeGenericAuthor(
          node.nextElementSibling?.textContent || "",
        );
        if (!isBadGenericAuthorText(siblingText)) return siblingText;

        const parentText = normalizeGenericAuthor(
          node.parentElement?.textContent || "",
        );
        const compactParent = parentText.replace(/\s+/g, " ").trim();
        const parentInline = compactParent.match(labelInlineRe);
        if (parentInline) {
          const candidate = normalizeGenericAuthor(parentInline[2] || "");
          if (!isBadGenericAuthorText(candidate)) return candidate;
        }
      }
    }
  }
  return "";
}

function getGenericAuthor(root) {
  const fromMeta = getGenericAuthorFromMeta();
  if (!isBadGenericAuthorText(fromMeta)) return fromMeta;

  const fromLabeledField = getGenericAuthorFromLabeledFields(root);
  if (!isBadGenericAuthorText(fromLabeledField)) return fromLabeledField;

  const selectors = [
    '[rel="author"]',
    '[itemprop="author"] [itemprop="name"]',
    '[itemprop="author"]',
    'a[href*="/author/"]',
    'a[href*="/authors/"]',
    ".author",
    ".byline",
    '[class*="author"]',
    '[class*="byline"]',
  ];
  const scopes = [root, document].filter(Boolean);
  for (const scope of scopes) {
    for (const sel of selectors) {
      const nodes = Array.from(scope.querySelectorAll?.(sel) || []);
      for (const node of nodes) {
        const text = normalizeGenericAuthor(
          node.getAttribute?.("content") || node.textContent || "",
        );
        if (isBadGenericAuthorText(text)) continue;
        return text;
      }
    }
  }
  return "";
}

function getGenericTitle(root, fallbackText) {
  const metaTitle = getMetaContentByKeys([
    "og:title",
    "twitter:title",
    "title",
  ]);
  const cleanedMetaTitle = cleanGenericDocumentTitle(metaTitle);
  if (!isInvalidTemplateTitle(cleanedMetaTitle)) return cleanedMetaTitle;

  const h1 =
    root?.querySelector?.("h1") ||
    document.querySelector("main h1") ||
    document.querySelector("article h1") ||
    document.querySelector("h1");
  const h1Text = cleanTitle(String(h1?.textContent || "").trim());
  if (!isInvalidTemplateTitle(h1Text)) return h1Text;

  const docTitle = cleanGenericDocumentTitle(document.title || "");
  if (!isInvalidTemplateTitle(docTitle)) return docTitle;
  return shortTitle(String(fallbackText || "").trim());
}

function getGenericThumbnailUrl() {
  return toAbsoluteHttpUrl(
    getMetaContentByKeys([
      "og:image",
      "og:image:url",
      "twitter:image",
      "twitter:image:src",
    ]) || "",
  );
}

function getGenericDescription() {
  return String(
    getMetaContentByKeys([
      "description",
      "og:description",
      "twitter:description",
    ]) || "",
  ).trim();
}

function scoreGenericContentRoot(node) {
  if (!node) return -Infinity;
  if (node.closest?.("header,footer,nav,aside")) return -Infinity;
  const text = String(node.innerText || node.textContent || "").trim();
  const textLen = text.length;
  if (textLen < 40) return -Infinity;

  let score = Math.min(textLen, 60000) / 20;
  const tag = String(node.tagName || "").toUpperCase();
  if (tag === "ARTICLE") score += 260;
  if (tag === "MAIN") score += 140;
  if (node.getAttribute?.("role") === "main") score += 120;

  const pCount = node.querySelectorAll?.("p").length || 0;
  const headingCount = node.querySelectorAll?.("h1,h2,h3,h4").length || 0;
  const mediaCount = node.querySelectorAll?.("img,video,iframe").length || 0;
  const linkCount = node.querySelectorAll?.("a[href]").length || 0;

  score += Math.min(pCount, 120) * 8;
  score += Math.min(headingCount, 15) * 18;
  score += Math.min(mediaCount, 40) * 3;
  if (node.querySelector?.("blockquote,pre,code,table")) score += 60;
  if (linkCount > pCount * 6 + 30) score -= 220;

  const cls = `${node.id || ""} ${node.className || ""}`.toLowerCase();
  if (
    /comment|comments|header|footer|nav|menu|sidebar|related|recommend|share|toolbar/i.test(
      cls,
    )
  ) {
    score -= 250;
  }
  if (node === document.body) score -= 140;
  return score;
}

function normalizeGenericSectionLabel(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function isRelatedContentSectionLabel(text) {
  const t = normalizeGenericSectionLabel(text);
  if (!t) return false;
  const exact = new Set([
    "keep reading",
    "related content",
    "related articles",
    "related posts",
    "recommended",
    "more like this",
    "read next",
    "continue reading",
    "相关阅读",
    "相关推荐",
    "继续阅读",
  ]);
  if (exact.has(t)) return true;
  return (
    /^(keep reading|related content|related articles|related posts)\b/i.test(
      String(text || ""),
    ) || /(related content|keep reading)/i.test(String(text || ""))
  );
}

function hasEnoughLinksForRelatedSection(node) {
  if (!node) return false;
  const links = node.querySelectorAll?.("a[href]").length || 0;
  return links >= 2;
}

function findRelatedContentSectionRoots(scope) {
  const root = scope || document.body || document.documentElement;
  const found = new Set();
  if (!root) return [];

  const headings = Array.from(
    root.querySelectorAll("h1,h2,h3,h4,h5,h6,[role='heading']") || [],
  );
  for (const heading of headings) {
    const headingText = String(heading.textContent || "").trim();
    if (!isRelatedContentSectionLabel(headingText)) continue;

    let container =
      heading.closest("section,article,aside,nav,div") || heading.parentElement;
    while (container && container !== root) {
      if (hasEnoughLinksForRelatedSection(container)) {
        found.add(container);
        break;
      }
      container = container.parentElement;
    }
    if (!container && heading.parentElement) found.add(heading.parentElement);
  }

  const attrNodes = Array.from(
    root.querySelectorAll("section,article,aside,nav,div") || [],
  );
  for (const node of attrNodes) {
    const attrText = normalizeGenericSectionLabel(
      [
        node.getAttribute("aria-label") || "",
        node.getAttribute("id") || "",
        node.getAttribute("class") || "",
        node.getAttribute("data-testid") || "",
      ].join(" "),
    );
    if (!attrText) continue;
    if (
      /(keep-reading|related-content|related-post|related-article)/i.test(
        attrText,
      ) &&
      hasEnoughLinksForRelatedSection(node)
    ) {
      found.add(node);
    }
  }

  const list = Array.from(found).filter((n) => n && n !== root);
  return list.filter(
    (node, idx) =>
      !list.some((other, jdx) => idx !== jdx && other.contains(node)),
  );
}

function isInsideExcludedSection(node, excludedRoots) {
  if (!node || !excludedRoots?.length) return false;
  return excludedRoots.some((root) => root === node || root.contains(node));
}

function pickGenericContentRoot() {
  const selectors = [
    "article",
    "main article",
    '[role="main"] article',
    ".post-content",
    ".entry-content",
    ".article-content",
    ".markdown-body",
    ".prose",
    "main",
    '[role="main"]',
  ];
  const seen = new Set();
  const candidates = [];
  for (const sel of selectors) {
    const nodes = Array.from(document.querySelectorAll(sel) || []);
    for (const node of nodes) {
      if (!node || seen.has(node)) continue;
      seen.add(node);
      candidates.push(node);
    }
  }
  if (!candidates.length)
    candidates.push(document.body || document.documentElement);
  let best = candidates[0] || document.body || document.documentElement;
  let bestScore = scoreGenericContentRoot(best);
  for (const node of candidates.slice(1)) {
    const score = scoreGenericContentRoot(node);
    if (score > bestScore) {
      best = node;
      bestScore = score;
    }
  }
  return best || document.body || document.documentElement;
}

function scoreRedditPostRoot(node, titleNode) {
  if (!node) return -Infinity;
  if (node.closest?.("header,footer,nav")) return -Infinity;

  const text = String(node.innerText || node.textContent || "").trim();
  const textLen = text.length;
  if (textLen < 30) return -Infinity;

  let score = 0;
  const tag = String(node.tagName || "").toUpperCase();
  if (tag === "SHREDDIT-POST") score += 420;
  if (tag === "ARTICLE") score += 180;
  if (node.hasAttribute?.("post-id")) score += 260;
  if (node.hasAttribute?.("thingid")) score += 220;
  if (titleNode && node.contains?.(titleNode)) score += 280;

  if (node.querySelector?.("h1[id^='post-title-t3_']")) score += 240;
  if (
    node.querySelector?.(
      "[slot='text-body'], [data-post-click-location='text-body'], [id*='post-rtjson-content']",
    )
  ) {
    score += 180;
  }

  const commentsCount =
    node.querySelectorAll?.(
      "shreddit-comment, [thingid^='t1_'], [id^='comment-']",
    ).length || 0;
  if (commentsCount > 0) score -= Math.min(commentsCount, 40) * 16;

  if (
    node.querySelector?.(
      "aside, [aria-label*='community' i], [aria-label*='advertisement' i], [aria-label*='promoted' i]",
    )
  ) {
    score -= 220;
  }

  const cls = `${node.id || ""} ${String(node.className || "")}`.toLowerCase();
  if (
    /community|sidebar|related|recommend|promoted|advertis|popular-post|right-rail/i.test(
      cls,
    )
  ) {
    score -= 260;
  }

  score += Math.min(textLen, 15000) / 120;
  try {
    const rect = node.getBoundingClientRect();
    const area = Math.max(0, rect.width * rect.height);
    score += Math.min(area, 2500000) / 30000;
  } catch {}
  return score;
}

function pickRedditPostRoot() {
  if (!isRedditPostPage()) return null;

  const titleNode =
    document.querySelector("h1[id^='post-title-t3_']") ||
    document.querySelector("h1[slot='title']") ||
    document.querySelector("main h1");

  const candidates = [];
  const seen = new Set();
  function push(node) {
    if (!node || seen.has(node)) return;
    seen.add(node);
    candidates.push(node);
  }

  if (titleNode) {
    push(titleNode.closest("shreddit-post"));
    push(titleNode.closest("[thingid^='t3_']"));
    push(titleNode.closest("article"));
    let cur = titleNode.parentElement;
    for (let i = 0; cur && cur !== document.body && i < 12; i += 1) {
      push(cur);
      cur = cur.parentElement;
    }

    const titleId = String(titleNode.id || "");
    const t3 = (titleId.match(/t3_[a-z0-9]+/i) || [])[0] || "";
    const postId = t3.replace(/^t3_/i, "");
    if (t3) {
      push(document.querySelector(`[thingid="${t3}"]`));
    }
    if (postId) {
      push(document.querySelector(`shreddit-post[post-id="${postId}"]`));
      push(document.querySelector(`[data-post-id="${postId}"]`));
    }
  }

  const selectors = [
    "shreddit-post[post-id]",
    "shreddit-post[thingid]",
    "shreddit-post",
    "[thingid^='t3_']",
    "article[thingid^='t3_']",
    "[data-testid*='post-container']",
    "main article",
  ];
  for (const sel of selectors) {
    const nodes = Array.from(document.querySelectorAll(sel) || []);
    for (const node of nodes) push(node);
  }

  if (!candidates.length) return null;
  let best = candidates[0];
  let bestScore = scoreRedditPostRoot(best, titleNode || null);
  for (const node of candidates.slice(1)) {
    const score = scoreRedditPostRoot(node, titleNode || null);
    if (score > bestScore) {
      best = node;
      bestScore = score;
    }
  }
  return best || null;
}

function normalizeRedditBlockText(raw) {
  return String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isRedditUiImageUrl(rawUrl) {
  const url = String(rawUrl || "").toLowerCase();
  if (!url) return false;
  if (url.includes("emoji.redditmedia.com/")) return true;
  if (url.includes("styles.redditmedia.com/")) {
    return (
      url.includes("/styles/communityicon_") ||
      url.includes("/styles/profileicon_") ||
      url.includes("/styles/bannerbackgroundimage_")
    );
  }
  return false;
}

function isRedditUiImageAlt(rawAlt) {
  const alt = String(rawAlt || "").trim();
  if (!alt) return false;
  if (/^r\/[^\s]+ icon$/i.test(alt)) return true;
  if (/^u\/[^\s]+ avatar$/i.test(alt)) return true;
  if (/^thumbnail image:/i.test(alt)) return true;
  return /\b(avatar|profile badge|community icon|subreddit icon|banner)\b/i.test(
    alt,
  );
}

function filterRedditBlocks(blocks, titleText) {
  let out = (Array.isArray(blocks) ? blocks : []).filter((b) => {
    if (!b || b.type !== "image") return true;
    return !(
      isRedditUiImageUrl(b.url) ||
      isRedditUiImageAlt(b.alt) ||
      isRedditUiImageAlt(b.text)
    );
  });

  const normalizedTitle = normalizeRedditBlockText(titleText);
  const titleIndex = out.findIndex((b) => {
    if (!b) return false;
    if (/post-title-t3_/i.test(String(b.html || ""))) return true;
    const t = normalizeRedditBlockText(b.text || "");
    if (!t) return false;
    if (normalizedTitle && t === normalizedTitle) return true;
    return !!(
      normalizedTitle &&
      normalizedTitle.length >= 24 &&
      t.includes(normalizedTitle)
    );
  });
  if (titleIndex > 0) {
    out = out.slice(titleIndex);
  }
  return out;
}

function sanitizeGenericHtmlNode(node, keepOuterTag = true) {
  if (!node) return "";
  const allowed = new Set([
    "P",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "BLOCKQUOTE",
    "UL",
    "OL",
    "LI",
    "PRE",
    "CODE",
    "STRONG",
    "B",
    "EM",
    "I",
    "U",
    "DEL",
    "S",
    "A",
    "BR",
    "HR",
    "TABLE",
    "THEAD",
    "TBODY",
    "TR",
    "TH",
    "TD",
    "SPAN",
  ]);
  const clone = node.cloneNode(true);
  const bad = clone.querySelectorAll(
    "script,style,iframe,video,source,picture,img,canvas,button,input,textarea,form,nav,aside,header,footer",
  );
  bad.forEach((n) => n.remove());

  function unwrap(el) {
    const p = el.parentNode;
    if (!p) return;
    while (el.firstChild) p.insertBefore(el.firstChild, el);
    p.removeChild(el);
  }

  function sanitizeAllowedElementAttrs(el, tag) {
    if (!el || !tag) return;
    if (tag === "A") {
      const rawHref = el.getAttribute("href") || "";
      const href = toAbsoluteHttpUrl(rawHref);
      if (!href) {
        el.removeAttribute("href");
        el.removeAttribute("target");
        el.removeAttribute("rel");
      } else {
        el.setAttribute("href", href);
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noreferrer");
      }
      const attrs = Array.from(el.attributes || []);
      for (const attr of attrs) {
        const name = attr.name || "";
        if (name === "href" || name === "target" || name === "rel") continue;
        el.removeAttribute(name);
      }
      return;
    }
    const attrs = Array.from(el.attributes || []);
    for (const attr of attrs) {
      el.removeAttribute(attr.name || "");
    }
  }

  function normalizeDetachedTextWhitespace(text) {
    return String(text || "")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t\f\v]*\n+[ \t\f\v]*/g, " ")
      .replace(/[ \t\f\v]{2,}/g, " ");
  }

  function shouldPreserveDetachedWhitespace(textNode) {
    return !!textNode?.parentElement?.closest?.("pre,code");
  }

  const walker = document.createTreeWalker(
    clone,
    NodeFilter.SHOW_ELEMENT,
    null,
    false,
  );
  sanitizeAllowedElementAttrs(clone, clone.tagName);
  const toUnwrap = [];
  let cur;
  while ((cur = walker.nextNode())) {
    const tag = cur.tagName;
    if (!allowed.has(tag)) {
      toUnwrap.push(cur);
      continue;
    }
    sanitizeAllowedElementAttrs(cur, tag);
  }
  for (const el of toUnwrap) unwrap(el);

  const textWalker = document.createTreeWalker(
    clone,
    NodeFilter.SHOW_TEXT,
    null,
    false,
  );
  const textNodes = [];
  let textNode;
  while ((textNode = textWalker.nextNode())) {
    if (shouldPreserveDetachedWhitespace(textNode)) continue;
    textNodes.push(textNode);
  }
  for (const node of textNodes) {
    node.textContent = normalizeDetachedTextWhitespace(node.textContent || "");
  }

  return (keepOuterTag ? clone.outerHTML : clone.innerHTML).trim();
}

function getImageUrlFromNode(img) {
  if (!img) return "";
  const candidates = [
    img.currentSrc || "",
    img.getAttribute("src") || "",
    img.getAttribute("data-src") || "",
    img.getAttribute("data-original") || "",
    img.getAttribute("data-url") || "",
  ];
  const srcset = String(img.getAttribute("srcset") || "").trim();
  if (srcset) {
    const parts = srcset
      .split(",")
      .map((p) => p.trim().split(/\s+/)[0])
      .filter(Boolean);
    for (const p of parts) candidates.push(p);
  }
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const abs = toAbsoluteHttpUrl(candidates[i]);
    if (abs) return abs;
  }
  return "";
}

function classifyVideoUrl(rawUrl, typeHint) {
  const abs = toAbsoluteHttpUrl(rawUrl);
  if (!abs) return null;
  const ytId = extractYouTubeIdFromAnyUrl(abs);
  if (ytId) {
    return {
      kind: "youtube",
      embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(ytId)}`,
      videoUrl: abs,
    };
  }
  const hint = String(typeHint || "").toLowerCase();
  const lower = abs.toLowerCase();
  if (lower.includes(".m3u8") || hint.includes("mpegurl")) {
    return { kind: "hls", url: abs };
  }
  if (
    /\.(mp4|webm|ogg|ogv|mov|m4v)(?:[?#]|$)/i.test(lower) ||
    hint.startsWith("video/")
  ) {
    return { kind: "video", url: abs };
  }
  return null;
}

function isLikelyVideoIframe(iframe) {
  if (!iframe) return false;
  const src = toAbsoluteHttpUrl(iframe.getAttribute("src") || iframe.src || "");
  const desc =
    `${iframe.getAttribute("title") || ""} ${iframe.className || ""} ${
      iframe.id || ""
    }`.toLowerCase();
  if (
    /(video|player|youtube|vimeo|bilibili|youku|twitch|dailymotion)/.test(desc)
  ) {
    return true;
  }
  if (!src) return false;
  try {
    const u = new URL(src);
    const host = (u.hostname || "").toLowerCase();
    const path = (u.pathname || "").toLowerCase();
    if (
      /youtube\.com$|youtu\.be$|vimeo\.com$|bilibili\.com$|youku\.com$|twitch\.tv$|dailymotion\.com$/.test(
        host,
      )
    ) {
      return true;
    }
    return /\/(embed|player|video)\//.test(path);
  } catch {
    return false;
  }
}

function extractGenericBlocks(root) {
  const scope = root || document.body || document.documentElement;
  if (!scope) return [];
  const excludedRelatedSections = findRelatedContentSectionRoots(scope);
  const blocks = [];
  const seenImages = new Set();
  const seenVideos = new Set();
  const seenEmbeds = new Set();
  let order = 0;
  let unresolvedVideoCount = 0;

  function pushResolvedVideo(url, typeHint, top) {
    const info = classifyVideoUrl(url, typeHint);
    if (!info) return false;
    if (info.kind === "youtube") {
      if (seenEmbeds.has(info.embedUrl)) return true;
      seenEmbeds.add(info.embedUrl);
      blocks.push({
        type: "embed",
        provider: "youtube",
        url: info.embedUrl,
        videoUrl: info.videoUrl,
        top,
        order: order++,
      });
      return true;
    }
    const key = `${info.kind}:${info.url}`;
    if (seenVideos.has(key)) return true;
    seenVideos.add(key);
    blocks.push({
      type: info.kind === "hls" ? "hls" : "video",
      url: info.url,
      top,
      order: order++,
    });
    return true;
  }

  function pushVideoUnavailable(top) {
    unresolvedVideoCount += 1;
    blocks.push({
      type: "text",
      text: "<视频地址未获取>",
      top,
      order: order++,
    });
  }

  const accepted = new Set([
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "P",
    "SECTION",
    "BLOCKQUOTE",
    "UL",
    "OL",
    "PRE",
    "TABLE",
    "HR",
    "FIGURE",
    "IMG",
    "VIDEO",
    "IFRAME",
  ]);

  const walker = document.createTreeWalker(
    scope,
    NodeFilter.SHOW_ELEMENT,
    {
      acceptNode(node) {
        const tag = String(node.tagName || "").toUpperCase();
        if (!accepted.has(tag)) return NodeFilter.FILTER_SKIP;
        if (isInsideExcludedSection(node, excludedRelatedSections)) {
          return NodeFilter.FILTER_SKIP;
        }
        if (
          node !== scope &&
          node.closest(
            "header,footer,nav,aside,form,[role='navigation'],[aria-label*='comment' i],.comments,[id*='comment']",
          )
        ) {
          return NodeFilter.FILTER_SKIP;
        }
        if (tag === "P" && node.closest("blockquote,li,figcaption")) {
          return NodeFilter.FILTER_SKIP;
        }
        if (
          tag === "P" &&
          node.querySelector(
            "h1,h2,h3,h4,h5,h6,blockquote,ul,ol,pre,table,hr,figure,img,video,iframe",
          )
        ) {
          return NodeFilter.FILTER_SKIP;
        }
        if (tag === "SECTION") {
          const hasNestedBlockDescendant = !!node.querySelector(
            "p,section,blockquote,ul,ol,pre,table,figure,img,video,iframe,h1,h2,h3,h4,h5,h6",
          );
          if (hasNestedBlockDescendant) {
            return NodeFilter.FILTER_SKIP;
          }
        }
        if (tag === "IFRAME" && node.closest("figure")) {
          return NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    },
    false,
  );

  let node;
  while ((node = walker.nextNode())) {
    const tag = String(node.tagName || "").toUpperCase();
    const top = blockTopOfElement(node, order);

    if (tag === "FIGURE") {
      const imgs = Array.from(node.querySelectorAll("img") || []);
      for (const img of imgs) {
        const src = getImageUrlFromNode(img);
        if (!src || seenImages.has(src)) continue;
        seenImages.add(src);
        blocks.push({
          type: "image",
          url: src,
          alt: String(img.getAttribute("alt") || ""),
          top,
          order: order++,
        });
      }

      const video = node.querySelector("video");
      if (video) {
        const candidates = [
          video.getAttribute("src") || "",
          video.currentSrc || "",
          video.src || "",
          video.getAttribute("data-src") || "",
        ];
        let resolved = false;
        for (const c of candidates) {
          if (pushResolvedVideo(c, video.getAttribute("type") || "", top)) {
            resolved = true;
            break;
          }
        }
        if (!resolved) {
          const sources = Array.from(video.querySelectorAll("source") || []);
          for (const s of sources) {
            if (
              pushResolvedVideo(s.getAttribute("src") || "", s.type || "", top)
            ) {
              resolved = true;
              break;
            }
          }
        }
        if (!resolved) pushVideoUnavailable(top);
      }

      const iframe = node.querySelector("iframe");
      if (iframe) {
        const src = iframe.getAttribute("src") || iframe.src || "";
        if (!pushResolvedVideo(src, iframe.getAttribute("type") || "", top)) {
          if (isLikelyVideoIframe(iframe)) pushVideoUnavailable(top);
        }
      }

      const caption = node.querySelector("figcaption");
      if (caption) {
        const html = sanitizeGenericHtmlNode(caption, false);
        const text = stripHtmlToText(html);
        if (html && text) {
          blocks.push({
            type: "html",
            html: `<p>${html}</p>`,
            text,
            top,
            order: order++,
          });
        }
      }
      continue;
    }

    if (tag === "IMG") {
      const src = getImageUrlFromNode(node);
      if (!src || seenImages.has(src)) continue;
      seenImages.add(src);
      blocks.push({
        type: "image",
        url: src,
        alt: String(node.getAttribute("alt") || ""),
        top,
        order: order++,
      });
      continue;
    }

    if (tag === "VIDEO") {
      const candidates = [
        node.getAttribute("src") || "",
        node.currentSrc || "",
        node.src || "",
        node.getAttribute("data-src") || "",
      ];
      let resolved = false;
      for (const c of candidates) {
        if (pushResolvedVideo(c, node.getAttribute("type") || "", top)) {
          resolved = true;
          break;
        }
      }
      if (!resolved) {
        const sources = Array.from(node.querySelectorAll("source") || []);
        for (const s of sources) {
          if (
            pushResolvedVideo(s.getAttribute("src") || "", s.type || "", top)
          ) {
            resolved = true;
            break;
          }
        }
      }
      if (!resolved) pushVideoUnavailable(top);
      continue;
    }

    if (tag === "IFRAME") {
      const src = node.getAttribute("src") || node.src || "";
      const resolved = pushResolvedVideo(
        src,
        node.getAttribute("type") || "",
        top,
      );
      if (!resolved && isLikelyVideoIframe(node)) {
        pushVideoUnavailable(top);
      }
      continue;
    }

    const html = sanitizeGenericHtmlNode(node, true);
    const text = stripHtmlToText(html);
    if (!html) continue;
    if (!text && tag !== "HR") continue;
    if (tag === "P") {
      const textNorm = normalizeTextForCompare(text).replace(/[.!?:;,]+$/g, "");
      if (isMediumUiNoiseText(textNorm) || looksLikeMediumCounterText(text)) {
        continue;
      }
    }
    blocks.push({
      type: "html",
      html,
      text,
      top,
      order: order++,
    });
  }

  if (unresolvedVideoCount > 1) {
    const seenText = new Set();
    const filtered = blocks.filter((b) => {
      if (b?.type !== "text") return true;
      if (b.text !== "<视频地址未获取>") return true;
      if (seenText.has(b.text)) return false;
      seenText.add(b.text);
      return true;
    });
    return filtered.filter((b) => {
      const text = String(b?.text || "").trim();
      if (!text) return true;
      return !isRelatedContentSectionLabel(text);
    });
  }
  return blocks.filter((b) => {
    const text = String(b?.text || "").trim();
    if (!text) return true;
    return !isRelatedContentSectionLabel(text);
  });
}

function isGitHubMarkdownDocument(target = document) {
  const doc =
    target?.nodeType === Node.DOCUMENT_NODE
      ? target
      : target?.ownerDocument || document;
  const scope =
    target?.nodeType === Node.ELEMENT_NODE ||
    target?.nodeType === Node.DOCUMENT_FRAGMENT_NODE
      ? target
      : doc;
  const host = String(doc?.location?.hostname || location.hostname || "")
    .trim()
    .toLowerCase();
  if (host !== "github.com") return false;
  return !!(
    scope?.matches?.(".markdown-body, .markdown-heading, details") ||
    scope?.querySelector?.(".markdown-body, .markdown-heading, details")
  );
}

function isGitHubLanguageDetailsSummary(text) {
  const normalized = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return false;
  return /^(?:🌐\s*)?language$/i.test(normalized) || /^(?:🌐\s*)?(语言|語言)$/.test(normalized);
}

function simplifyGitHubMarkdownHeadings(root) {
  if (!root?.querySelectorAll) return;
  const wrappers = Array.from(root.querySelectorAll(".markdown-heading") || []);
  for (const wrapper of wrappers) {
    const heading = Array.from(wrapper.children || []).find((child) =>
      /^H[1-6]$/.test(String(child?.tagName || "").toUpperCase()),
    );
    if (!heading) continue;
    wrapper.replaceWith(heading);
  }
}

function expandGitHubMarkdownDetails(root) {
  if (!root?.querySelectorAll) return;
  const detailsNodes = Array.from(root.querySelectorAll("details") || []);
  for (const details of detailsNodes) {
    const summary = Array.from(details.children || []).find(
      (child) => String(child?.tagName || "").toUpperCase() === "SUMMARY",
    );
    if (!summary) {
      details.setAttribute("open", "");
      continue;
    }
    const summaryText =
      normalizeTextFromNode(summary).trim() ||
      String(summary.textContent || "").trim();
    if (isGitHubLanguageDetailsSummary(summaryText)) {
      details.remove();
      continue;
    }
    const doc = details.ownerDocument || document;
    const section = doc.createElement("section");
    section.setAttribute("data-eagle-github-details", "1");
    if (summaryText) {
      const heading = doc.createElement("h3");
      heading.textContent = summaryText;
      section.appendChild(heading);
    }
    const childNodes = Array.from(details.childNodes || []);
    for (const child of childNodes) {
      if (child === summary) continue;
      section.appendChild(child);
    }
    details.replaceWith(section);
  }
}

function prepareGitHubMarkdownRootForExtraction(root) {
  if (!isGitHubMarkdownDocument(root)) return root;
  simplifyGitHubMarkdownHeadings(root);
  expandGitHubMarkdownDetails(root);
  return root;
}

function isClaudeCookbookDocument(target = document) {
  const doc =
    target?.nodeType === Node.DOCUMENT_NODE
      ? target
      : target?.ownerDocument || document;
  const scope =
    target?.nodeType === Node.ELEMENT_NODE ||
    target?.nodeType === Node.DOCUMENT_FRAGMENT_NODE
      ? target
      : doc;
  const host = String(doc?.location?.hostname || location.hostname || "")
    .trim()
    .toLowerCase();
  const path = String(doc?.location?.pathname || location.pathname || "")
    .trim()
    .toLowerCase();
  if (host !== "platform.claude.com" || !path.startsWith("/cookbook")) {
    return false;
  }
  return !!(
    scope?.matches?.("article") ||
    scope?.querySelector?.(
      "article figure[data-rehype-pretty-code-figure], article .code-output-content pre",
    )
  );
}

function simplifyClaudeCookbookHeadings(root) {
  if (!root?.querySelectorAll) return;
  const headings = Array.from(
    root.querySelectorAll("h1,h2,h3,h4,h5,h6") || [],
  );
  for (const heading of headings) {
    const copyButtons = Array.from(
      heading.querySelectorAll("button[aria-label*='copy link' i]") || [],
    );
    copyButtons.forEach((button) => button.remove());

    const innerAnchor = heading.querySelector("[id]");
    const headingId =
      String(heading.getAttribute("id") || "").trim() ||
      String(innerAnchor?.getAttribute?.("id") || "").trim();
    const text =
      normalizeTextFromNode(heading).trim() ||
      String(heading.textContent || "").replace(/\s+/g, " ").trim();
    if (!text) continue;

    heading.replaceChildren((heading.ownerDocument || document).createTextNode(text));
    if (headingId) heading.setAttribute("id", headingId);
  }
}

function prepareClaudeCookbookRootForExtraction(root) {
  if (!isClaudeCookbookDocument(root)) return root;
  simplifyClaudeCookbookHeadings(root);
  return root;
}

function isReadabilityReady() {
  return (
    typeof Readability === "function" &&
    typeof isProbablyReaderable === "function"
  );
}

function sanitizeReadabilityArticleHtml(articleContentEl) {
  if (!articleContentEl) return "";
  const root = articleContentEl.cloneNode(true);
  const children = Array.from(root.children || []);
  if (!children.length) {
    return sanitizeGenericHtmlNode(root, false);
  }

  const chunks = [];
  for (const child of children) {
    const html = sanitizeGenericHtmlNode(child, true);
    if (!html) continue;
    const text = stripHtmlToText(html);
    if (!text && !/<hr\b/i.test(html)) continue;
    chunks.push(html);
  }

  if (!chunks.length) {
    return sanitizeGenericHtmlNode(root, false);
  }
  return chunks.join("");
}

function extractMediaBlocksFromReadability(articleContentEl) {
  if (!articleContentEl) return [];
  const blocks = [];
  const seenImages = new Set();
  const seenVideos = new Set();
  const seenEmbeds = new Set();
  let order = 0;

  function pushVideoInfo(info) {
    if (!info) return false;
    const top = order;
    if (info.kind === "youtube") {
      const embedUrl = String(info.embedUrl || "").trim();
      if (!embedUrl || seenEmbeds.has(embedUrl)) return true;
      seenEmbeds.add(embedUrl);
      blocks.push({
        type: "embed",
        provider: "youtube",
        url: embedUrl,
        videoUrl: String(info.videoUrl || "").trim() || embedUrl,
        top,
        order: order++,
      });
      return true;
    }
    const type = info.kind === "hls" ? "hls" : "video";
    const url = String(info.url || "").trim();
    if (!url) return false;
    const key = `${type}:${url}`;
    if (seenVideos.has(key)) return true;
    seenVideos.add(key);
    blocks.push({ type, url, top, order: order++ });
    return true;
  }

  const nodes = Array.from(
    articleContentEl.querySelectorAll("img,video,iframe"),
  );
  for (const node of nodes) {
    const tag = String(node.tagName || "").toUpperCase();

    if (tag === "IMG") {
      const src = getImageUrlFromNode(node);
      if (!src || seenImages.has(src)) continue;
      seenImages.add(src);
      blocks.push({
        type: "image",
        url: src,
        alt: String(node.getAttribute("alt") || ""),
        top: order,
        order: order++,
      });
      continue;
    }

    if (tag === "VIDEO") {
      const typeHint = node.getAttribute("type") || "";
      const candidates = [
        node.getAttribute("src") || "",
        node.currentSrc || "",
        node.src || "",
        node.getAttribute("data-src") || "",
      ];
      let resolved = false;
      for (const raw of candidates) {
        if (pushVideoInfo(classifyVideoUrl(raw, typeHint))) {
          resolved = true;
          break;
        }
      }
      if (!resolved) {
        const sources = Array.from(node.querySelectorAll("source") || []);
        for (const source of sources) {
          if (
            pushVideoInfo(
              classifyVideoUrl(
                source.getAttribute("src") || "",
                source.getAttribute("type") || source.type || "",
              ),
            )
          ) {
            resolved = true;
            break;
          }
        }
      }
      continue;
    }

    if (tag === "IFRAME") {
      pushVideoInfo(
        classifyVideoUrl(
          node.getAttribute("src") || node.src || "",
          node.getAttribute("type") || "",
        ),
      );
    }
  }

  return blocks;
}

function extractOrderedBlocksFromReadability(articleContentEl) {
  if (!articleContentEl) return [];
  const blocks = extractGenericBlocks(articleContentEl);
  if (blocks.length) return blocks;

  const html = sanitizeReadabilityArticleHtml(articleContentEl);
  const text = stripHtmlToText(html);
  if (!html && !text) return [];

  const fallbackBlocks = [];
  if (html) {
    fallbackBlocks.push({
      type: "html",
      html,
      text: text || stripHtmlToText(html),
      top: 0,
      order: 0,
    });
  }
  const mediaBlocks = extractMediaBlocksFromReadability(articleContentEl);
  for (const b of mediaBlocks) {
    fallbackBlocks.push({
      ...b,
      top: Number(b.top || 0) + 1,
      order: Number(b.order || 0) + 1,
    });
  }
  return fallbackBlocks;
}

function tryExtractGenericWithReadability() {
  if (!isReadabilityReady()) return null;
  if (isClaudeCookbookDocument(document)) return null;
  let clonedDoc;
  try {
    clonedDoc = document.cloneNode(true);
    prepareGitHubMarkdownRootForExtraction(clonedDoc);
    if (!isProbablyReaderable(clonedDoc)) return null;
  } catch {
    return null;
  }

  try {
    const reader = new Readability(clonedDoc, {
      serializer: (el) => el,
      charThreshold: 140,
    });
    const article = reader.parse();
    if (!article?.content) return null;

    const contentRoot = document.importNode(article.content, true);
    prepareGitHubMarkdownRootForExtraction(contentRoot);
    const blocks = extractOrderedBlocksFromReadability(contentRoot);
    const text =
      collectTextFromBlocks(blocks) || String(article.textContent || "").trim();
    if (!blocks.length && !text) return null;

    return {
      title: isInvalidTemplateTitle(article.title)
        ? ""
        : cleanGenericDocumentTitle(article.title || ""),
      text,
      author: normalizeGenericAuthor(article.byline || ""),
      blocks,
    };
  } catch (e) {
    console.warn("[Eagle X] Readability 解析失败:", e);
    return null;
  }
}

async function captureGenericPage({ prepareVisible = true } = {}) {
  const canonical = getGenericCanonicalUrl();
  const weixinMp = isWeixinMpLikePage();
  const redditPost = isRedditPostPage();
  const claudeCookbook = isClaudeCookbookLikePage();
  const root = weixinMp
    ? pickWeixinContentRoot() || pickGenericContentRoot()
    : redditPost
      ? pickRedditPostRoot() || pickGenericContentRoot()
      : claudeCookbook
        ? document.querySelector("main article") || pickGenericContentRoot()
        : pickGenericContentRoot();
  const rootNode = root || document.body || document.documentElement;

  if (root && prepareVisible) {
    await ensureArticleVisibleForCapture(root);
  }

  const description = getGenericDescription();
  const initialTitle = getGenericTitle(rootNode, description);
  const redditTitleNode = redditPost
    ? rootNode.querySelector?.("h1[id^='post-title-t3_']") ||
      document.querySelector("h1[id^='post-title-t3_']")
    : null;
  const redditTitleText = cleanTitle(
    String(redditTitleNode?.textContent || "").trim(),
  );
  const readabilityResult =
    redditPost || weixinMp || claudeCookbook
      ? null
      : tryExtractGenericWithReadability();
  let blocks;
  if (readabilityResult?.blocks?.length) {
    blocks = readabilityResult.blocks;
  } else {
    let genericRoot = rootNode;
    if (isGitHubMarkdownDocument(rootNode) || isClaudeCookbookDocument(rootNode)) {
      genericRoot = rootNode.cloneNode(true);
    }
    genericRoot = prepareGitHubMarkdownRootForExtraction(genericRoot);
    genericRoot = prepareClaudeCookbookRootForExtraction(genericRoot);
    blocks = extractGenericBlocks(genericRoot);
    blocks = trimMediumBlocks(blocks, initialTitle);
    if (redditPost) {
      blocks = filterRedditBlocks(blocks, redditTitleText || initialTitle);
    }
    if (weixinMp) {
      const weixinTitle = getWeixinTitle() || initialTitle;
      blocks = trimWeixinBlocks(blocks, weixinTitle, getGenericThumbnailUrl());
    }
  }

  let text =
    String(readabilityResult?.text || "").trim() ||
    collectTextFromBlocks(blocks);
  if (!text && description) {
    text = description;
  }
  if (!blocks.length && text) {
    blocks = [{ type: "text", text, top: 0, order: 0 }];
  }

  const title = weixinMp
    ? getWeixinTitle() ||
      readabilityResult?.title ||
      getGenericTitle(rootNode, text || description) ||
      cleanGenericDocumentTitle(location.hostname || "") ||
      "Web Page"
    : readabilityResult?.title ||
      getGenericTitle(rootNode, text || description) ||
      cleanGenericDocumentTitle(location.hostname || "") ||
      "Web Page";
  const author =
    (weixinMp ? getWeixinAuthor() : "") ||
    readabilityResult?.author ||
    getGenericAuthor(rootNode) ||
    getGenericWebsiteName();
  const media = collectMediaFromBlocks(blocks);

  const payload = {
    sourceSite: weixinMp ? "weixin" : "web",
    url: canonical || location.href,
    postId: "",
    title,
    text: text || "",
    author: author || "",
    thumbnailUrl: getGenericThumbnailUrl(),
    media,
    blocks,
    rect: root ? getBoundingRect(root) : null,
  };
  return { ok: true, payload };
}

async function captureCurrentPost() {
  if (isThreadsLikePage()) {
    const res = await captureThreadsPost();
    if (res?.ok) return res;
    return await captureGenericPage();
  }
  if (isSubstackLikePage()) {
    const res = await captureSubstackPost();
    if (res?.ok) return res;
    return await captureGenericPage();
  }
  if (isMediumLikePage()) {
    const res = await captureMediumPost();
    if (res?.ok) return res;
    return await captureGenericPage();
  }
  if (isYouTubeLikePage()) {
    const res = await captureYouTubePost();
    if (res?.ok) return res;
    return await captureGenericPage();
  }
  if (isApplePodcastsLikePage()) {
    const res = await captureApplePodcastEpisode();
    if (res?.ok) return res;
    return await captureGenericPage();
  }
  if (isSpotifyLikePage()) {
    const res = await captureSpotifyEpisode();
    if (res?.ok) return res;
    return await captureGenericPage();
  }
  if (isXiaoyuzhouLikePage()) {
    const res = await captureXiaoyuzhouEpisode();
    if (res?.ok) return res;
    return await captureGenericPage();
  }
  if (!isTwitterLikePage()) {
    return await captureGenericPage();
  }
  const postId = getPostIdFromUrl();
  const article = pickTweetArticle(postId);
  const detailContext = pickDetailTweetContext(postId);
  const contentRoot = article || detailContext;
  if (article) {
    expandArticle(article);
    // 保持视口在文章顶部，便于截取开头部分
    article.scrollIntoView({ behavior: "instant", block: "start" });
    window.scrollBy(0, -8);
  }

  const noteRoot = findNoteRoot();
  let blocks = noteRoot
    ? extractBlocks(noteRoot, postId)
    : contentRoot
      ? extractBlocks(contentRoot, postId)
      : [];
  let text = blocks
    .filter((b) => (b.type === "text" || b.type === "html") && b.text)
    .map((b) => b.text)
    .join("\n\n");

  if (!text) {
    if (noteRoot) {
      const rootForBlocks =
        noteRoot ||
        noteRoot.closest("article") ||
        noteRoot.parentElement ||
        document.querySelector("main") ||
        document.body;
      blocks = extractBlocks(rootForBlocks, postId);
      text = blocks
        .filter((b) => (b.type === "text" || b.type === "html") && b.text)
        .map((b) => b.text)
        .join("\n\n");
    }
  }

  if (!text) {
    if (detailContext) {
      const detailTextNode = detailContext.querySelector(
        '[data-testid="tweetText"], [data-testid="noteContent"], div[lang]',
      );
      const t = normalizeTextFromNode(detailTextNode);
      if (t) {
        text = t;
        blocks = [{ type: "text", text: t }, ...(blocks || [])];
      }
    }
  }

  if (!text) {
    const longest = findLongestTextNode(
      document.querySelector("main") || document,
    );
    const longText = normalizeTextFromNode(longest);
    if (longText) {
      text = longText;
      blocks = [{ type: "text", text: longText }, ...(blocks || [])];
    }
  }

  if (!contentRoot && !text) {
    return await captureGenericPage();
  }

  // 仅在末尾追加一次卡片链接
  const linkUrl =
    extractCardLink(
      contentRoot || document.querySelector("main") || document.body,
    ) || "";
  const shouldAppendCardLink =
    !!linkUrl &&
    !noteRoot &&
    !isLikelyLongformBlocks(blocks) &&
    !blocksAlreadyContainUrl(blocks, linkUrl);
  if (shouldAppendCardLink) {
    blocks = blocks.filter((b) => b.type !== "link");
    blocks.push({
      type: "link",
      url: linkUrl,
      top: Number.MAX_SAFE_INTEGER,
      order: 999999,
    });
  }

  let media = [...extractImages(contentRoot), ...extractVideos(contentRoot)];
  if (isPhotoDetailUrl()) {
    const detailImages = extractPhotoDetailImages(postId);
    if (detailImages.length) {
      const seen = new Set(media.map((m) => String(m?.url || "")));
      for (const m of detailImages) {
        const key = String(m?.url || "");
        if (!key || seen.has(key)) continue;
        seen.add(key);
        media.push(m);
      }
    }
  }

  const quoteScope =
    contentRoot || noteRoot || article || detailContext || document.body;
  const quoteCandidates = extractQuotedPostCandidatesFromDom(
    quoteScope,
    postId,
  );
  const gqlQuotedUrl = normalizeXStatusUrl(
    await resolveQuoteUrlFromGraphQLWithRetry(postId),
  );
  if (gqlQuotedUrl && !quoteCandidates.some((q) => q.url === gqlQuotedUrl)) {
    quoteCandidates.unshift({
      url: gqlQuotedUrl,
      top: Number.MAX_SAFE_INTEGER - 20,
    });
  }
  if (quoteCandidates.length > 0) {
    blocks = blocks.filter((b) => b.type !== "quote");
    const quoteBlocks = await Promise.all(
      quoteCandidates.slice(0, 8).map(async (q, idx) => {
        const preview = extractQuotedPostPreviewFromDom(
          quoteScope,
          postId,
          q.url,
        );
        const embedHtml = await resolveQuoteEmbedHtmlFromOEmbed(q.url);
        const top = Number.isFinite(q.top)
          ? q.top
          : Number.MAX_SAFE_INTEGER - 10 + idx;
        return {
          type: "quote",
          url: q.url,
          embedHtml: embedHtml || "",
          author: preview?.author || "",
          handle: preview?.handle || "",
          time: preview?.time || "",
          text: preview?.text || "",
          avatarUrl: preview?.avatarUrl || "",
          top,
          order: 600000 + idx,
        };
      }),
    );
    blocks.push(...quoteBlocks);
    blocks.sort(
      (a, b) => (a.top || 0) - (b.top || 0) || (a.order || 0) - (b.order || 0),
    );
  }

  // 检查是否有 blob URL
  const hasBlobUrl =
    media.some((m) => String(m.url || "").startsWith("blob:")) ||
    blocks.some((b) => String(b.url || "").startsWith("blob:"));
  let resolvedVideoUrls = [];
  if (hasBlobUrl) {
    console.log(`[Eagle X] 检测到 blob URL，开始解析真实地址...`);

    // 仅在需要时注入，避免每次保存都触发常驻监听
    ensureGraphQLInterceptorInjected();
    await new Promise((r) => setTimeout(r, 120));

    // 保持 GraphQL 优先：并行预取 Syndication，GraphQL 失败时可直接复用结果
    const graphPromise = resolveVideoUrlsFromGraphQLWithRetry(postId);
    const syndicationPromise = resolveVideoUrlsFromSyndication(postId);
    resolvedVideoUrls = await graphPromise;
    if (resolvedVideoUrls.length > 0) {
      console.log(
        `[Eagle X] 从 GraphQL 拦截获取到 ${resolvedVideoUrls.length} 个视频 URL`,
      );
    }
    if (!resolvedVideoUrls.length) {
      resolvedVideoUrls = await syndicationPromise;
    }
  }
  if (hasBlobUrl && !resolvedVideoUrls.length) {
    resolvedVideoUrls = extractVideoUrlsFromPerformance();
  }
  if (hasBlobUrl && !resolvedVideoUrls.length) {
    resolvedVideoUrls = extractVideoUrlsFromMeta();
  }

  // 如果有 blob URL 但还没获取到真实 URL，尝试触发视频加载
  if (!resolvedVideoUrls.length && hasBlobUrl) {
    console.log(`[Eagle X] 触发视频加载以获取真实 URL...`);
    await triggerVideoLoad();
    // 等待一下让网络请求完成
    await new Promise((r) => setTimeout(r, 1200)); // 增加等待时间
    resolvedVideoUrls = extractVideoUrlsFromPerformance();
    if (!resolvedVideoUrls.length) {
      resolvedVideoUrls = extractVideoUrlsFromMeta();
    }
  }

  // 如果还有 blob URL，尝试从 video 元素的 source 标签获取
  if (hasBlobUrl && !resolvedVideoUrls.length) {
    console.log(`[Eagle X] 尝试从 <source> 标签获取 URL...`);
    const videos = document.querySelectorAll("video source");
    const sourceUrls = Array.from(videos)
      .map((s) => s.src)
      .filter((url) => isPlayableTweetVideoUrl(url));
    if (sourceUrls.length > 0) {
      console.log(`[Eagle X] 从 <source> 标签找到 ${sourceUrls.length} 个 URL`);
      resolvedVideoUrls = sourceUrls
        .map((url) => toVideoPair(url))
        .filter(Boolean);
    }
  }

  // 最后尝试：直接从 video 元素的属性获取
  if (hasBlobUrl && !resolvedVideoUrls.length) {
    console.log(`[Eagle X] 尝试从 video 元素属性获取 URL...`);
    const videoElements = document.querySelectorAll("video");
    for (const video of videoElements) {
      // 检查所有可能的属性
      const possibleUrls = [
        video.getAttribute("src"),
        video.getAttribute("data-src"),
        video.currentSrc,
        video.src,
      ].filter(Boolean);

      for (const url of possibleUrls) {
        if (isPlayableTweetVideoUrl(url)) {
          const pair = toVideoPair(url);
          if (pair) resolvedVideoUrls.push(pair);
          break;
        }
      }
    }
    if (resolvedVideoUrls.length > 0) {
      console.log(
        `[Eagle X] 从 video 元素属性找到 ${resolvedVideoUrls.length} 个 URL`,
      );
    }
  }

  // 终极尝试：从 HTML 源码中提取
  if (hasBlobUrl && !resolvedVideoUrls.length) {
    console.log(`[Eagle X] 尝试从嵌入脚本提取 URL...`);
    const embeddedUrls = extractVideoUrlsFromEmbeddedJson();
    if (embeddedUrls.length > 0) {
      resolvedVideoUrls = embeddedUrls;
    }
  }

  // 终极尝试：从 HTML 源码中提取
  if (hasBlobUrl && !resolvedVideoUrls.length) {
    console.log(`[Eagle X] 尝试从 HTML 源码提取 URL（最后手段）...`);
    const htmlUrls = extractVideoUrlsFromHtml();
    if (htmlUrls.length > 0) {
      resolvedVideoUrls = htmlUrls;
    }
  }

  // 应用解析后的 URL
  resolvedVideoUrls = (resolvedVideoUrls || []).filter((v) => {
    const mp4 = String(v?.mp4 || "").toLowerCase();
    const hls = String(v?.hls || "").toLowerCase();
    const mp4Ok = !!mp4 && mp4.includes(".mp4");
    const hlsOk = !!hls && hls.includes(".m3u8");
    return mp4Ok || hlsOk;
  });
  console.log(
    `[Eagle X] 准备应用 ${resolvedVideoUrls.length} 个解析后的视频 URL`,
  );
  applyResolvedVideoUrls(media, blocks, resolvedVideoUrls);

  // 若仍无法解析视频地址，自动刷新一次推文详情（只执行一次）
  if (hasBlobUrl && !resolvedVideoUrls.length) {
    const refreshKey = "EAGLE_X_AUTO_REFRESH_ONCE";
    if (!sessionStorage.getItem(refreshKey)) {
      console.warn("[Eagle X] 触发自动刷新以尝试获取视频地址");
      sessionStorage.setItem(refreshKey, "1");
      sessionStorage.setItem("EAGLE_X_AUTO_CAPTURE", "1");
      location.reload();
      return { ok: false, error: "AUTO_REFRESH" };
    }
  }

  // 无法解析时：保留 blob 条目并标记，避免 media 为空（离线时可能无法播放）
  const hasUnresolvedBlob = media.some(
    (m) =>
      m &&
      (m.type === "video" || m.type === "hls") &&
      String(m.url || "").startsWith("blob:"),
  );
  if (hasUnresolvedBlob && !resolvedVideoUrls.length) {
    console.warn(
      `[Eagle X] 未能解析视频真实地址，保留 blob 条目并标记为未解析`,
    );
    media.forEach((m) => {
      if (
        m &&
        (m.type === "video" || m.type === "hls") &&
        String(m.url || "").startsWith("blob:")
      ) {
        m._unresolved = true;
      }
    });
    blocks.forEach((b) => {
      if (
        b &&
        (b.type === "video" || b.type === "hls") &&
        String(b.url || "").startsWith("blob:")
      ) {
        b._unresolved = true;
      }
    });
  } else if (hasUnresolvedBlob && resolvedVideoUrls.length > 0) {
    // 有解析结果但仍有 blob：只移除未被替换的 blob
    for (let i = media.length - 1; i >= 0; i--) {
      const m = media[i];
      if (
        m &&
        (m.type === "video" || m.type === "hls") &&
        String(m.url || "").startsWith("blob:")
      ) {
        console.warn(`[Eagle X] 无法解析视频 URL，移除 blob URL: ${m.url}`);
        media.splice(i, 1);
      }
    }
    blocks = blocks.filter((b) => {
      if (
        b &&
        (b.type === "video" || b.type === "hls") &&
        String(b.url || "").startsWith("blob:")
      ) {
        console.warn(`[Eagle X] 无法解析视频 URL，移除 blob URL: ${b.url}`);
        return false;
      }
      return true;
    });
  }

  const articleTitle = extractArticleTitle(article) || "";
  const docTitle = cleanTitle(document.title || "");
  await ensureArticleVisibleForCapture(article);
  const payload = {
    url: location.href,
    postId,
    title:
      articleTitle || shortTitle(text || extractText(contentRoot)) || docTitle,
    text: text || extractText(contentRoot),
    author: extractAuthor(contentRoot),
    media,
    blocks,
    rect: getBoundingRect(article),
  };
  return { ok: true, payload };
}

// 自动刷新后重试保存（不再需要用户手动点击）
if (sessionStorage.getItem("EAGLE_X_AUTO_CAPTURE") === "1") {
  sessionStorage.removeItem("EAGLE_X_AUTO_CAPTURE");
  setTimeout(async () => {
    const res = await captureCurrentPost();
    if (res?.ok && res.payload) {
      chrome.runtime.sendMessage({
        type: "EAGLE_X_SAVE_PAYLOAD",
        payload: res.payload,
      });
    }
  }, 300);
}

function normalizeCollectedXStatusUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""), location.href);
    const host = (u.hostname || "").toLowerCase();
    if (
      host !== "x.com" &&
      host !== "twitter.com" &&
      !host.endsWith(".x.com") &&
      !host.endsWith(".twitter.com")
    ) {
      return "";
    }
    const match = u.pathname.match(/^\/([^/]+)\/status\/(\d+)/i);
    if (!match) return "";
    return `https://x.com/${match[1]}/status/${match[2]}`;
  } catch {
    return "";
  }
}

function collectXStatusUrlsFromArticles({ maxUrls = 20, restrictHandle = "" } = {}) {
  const wantedHandle = String(restrictHandle || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
  const seen = new Set();
  const urls = [];
  const push = (value) => {
    const normalized = normalizeCollectedXStatusUrl(value);
    if (!normalized || seen.has(normalized)) return;
    if (wantedHandle) {
      const pathMatch = normalized.match(/^https:\/\/x\.com\/([^/]+)\/status\/\d+/i);
      const handle = String(pathMatch?.[1] || "").toLowerCase();
      if (handle !== wantedHandle) return;
    }
    seen.add(normalized);
    urls.push(normalized);
  };

  const articles = Array.from(document.querySelectorAll("article"));
  for (const article of articles) {
    const candidates = Array.from(article.querySelectorAll("a[href*='/status/']"));
    for (const anchor of candidates) {
      push(anchor.href);
      if (urls.length >= maxUrls) return urls;
    }
  }

  const anchors = Array.from(document.querySelectorAll("a[href*='/status/']"));
  for (const anchor of anchors) {
    push(anchor.href);
    if (urls.length >= maxUrls) break;
  }
  return urls;
}

async function collectXStatusUrls({ maxUrls = 20, restrictHandle = "" } = {}) {
  let urls = collectXStatusUrlsFromArticles({ maxUrls, restrictHandle });
  if (urls.length >= maxUrls) return urls;

  for (let i = 0; i < 3; i += 1) {
    window.scrollBy({ top: Math.max(window.innerHeight * 0.8, 480), behavior: "auto" });
    await new Promise((resolve) => setTimeout(resolve, 260));
    urls = collectXStatusUrlsFromArticles({ maxUrls, restrictHandle });
    if (urls.length >= maxUrls) break;
  }
  return urls;
}

function expandBookmarkArticle(article) {
  if (!article) return;
  const buttons = Array.from(article.querySelectorAll('[role="button"], button'));
  for (const b of buttons) {
    const t = (b.innerText || "").toLowerCase().trim();
    if (
      t === "show more" || t === "显示更多" || t === "展开" ||
      t === "more" || t === "更多"
    ) {
      b.click();
      return;
    }
  }
}

function findPostLinkInArticle(article) {
  const statusLink = article.querySelector('a[href*="/status/"]');
  if (statusLink) return statusLink;

  const timeEl = article.querySelector("time");
  if (timeEl) {
    const parentLink = timeEl.closest("a[href]");
    if (parentLink) return parentLink;
  }

  const articleLink = article.querySelector('a[href*="/article"]');
  if (articleLink) return articleLink;

  return null;
}

function extractPostIdFromHref(rawHref) {
  const href = String(rawHref || "");
  const statusMatch = href.match(/\/status\/(\d+)/);
  if (statusMatch) return statusMatch[1];
  const longIdMatch = href.match(/\/(\d{15,})/);
  if (longIdMatch) return longIdMatch[1];
  return "";
}

function extractArticleCardText(article) {
  const selectors = [
    '[data-testid="card.layoutLarge.detail"]',
    '[data-testid="card.layoutSmall.detail"]',
    '[data-testid="card.wrapper"]',
    '[data-testid="card.layoutLarge.media"]',
  ];
  for (const sel of selectors) {
    const el = article.querySelector(sel);
    if (el) {
      const t = (el.textContent || "").trim();
      if (t) return t;
    }
  }
  const spans = Array.from(article.querySelectorAll("span"));
  for (const span of spans) {
    const t = (span.textContent || "").trim();
    if (t.length > 40 && !t.startsWith("@")) return t;
  }
  return "";
}

function extractQuotedTweetContent(article, mainAuthorHandle) {
  const tweetTexts = article.querySelectorAll('[data-testid="tweetText"]');
  if (tweetTexts.length < 2) return { text: "", author: "", media: [] };

  const quotedText = normalizeTextFromNode(tweetTexts[1]);

  let quotedAuthor = "";
  const avatarContainers = article.querySelectorAll('[data-testid^="UserAvatar-Container-"]');
  for (const ac of avatarContainers) {
    const testid = ac.getAttribute("data-testid") || "";
    const handle = testid.replace("UserAvatar-Container-", "");
    if (handle && handle !== mainAuthorHandle) {
      quotedAuthor = `@${handle}`;
      break;
    }
  }

  const quotedArea = tweetTexts[1].closest('[class*="css-"]')?.parentElement?.parentElement;
  const quotedMedia = [];
  if (quotedArea) {
    const qImgs = Array.from(quotedArea.querySelectorAll('img[src*="pbs.twimg.com/media"]'));
    for (const img of qImgs) {
      if (img.src) quotedMedia.push({ type: "image", url: img.src });
    }
    const qVids = Array.from(quotedArea.querySelectorAll("video"));
    for (const v of qVids) {
      const src = v.currentSrc || v.src;
      if (src) quotedMedia.push({ type: src.includes(".m3u8") ? "hls" : "video", url: src });
    }
  }

  return { text: quotedText, author: quotedAuthor, media: quotedMedia };
}

function extractLinkCardContent(article) {
  const cardWrapper = article.querySelector('[data-testid="card.wrapper"]');
  if (!cardWrapper) return { title: "", url: "", source: "" };

  const cardLink = cardWrapper.querySelector("a[href]");
  const url = cardLink ? (cardLink.getAttribute("href") || "") : "";

  let title = "";
  let source = "";
  const spans = Array.from(cardWrapper.querySelectorAll("span"));
  for (const span of spans) {
    const t = (span.textContent || "").trim();
    if (!t) continue;
    if (/^(From |来自 )/.test(t)) {
      source = t;
    } else if (t.length > 3 && !title) {
      title = t;
    }
  }
  if (!title) {
    title = (cardWrapper.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200);
  }

  return { title, url, source };
}

function isUrlOnlyTextValue(text) {
  const value = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!value) return false;
  const tokens = value.split(" ").filter(Boolean);
  if (!tokens.length) return false;
  return tokens.every((token) => /^(https?:\/\/|www\.)\S+$/i.test(token));
}

function isProfileImageUrlForBookmark(url) {
  return /profile[_-]?pic|profile_images/i.test(String(url || ""));
}

function extractBookmarkDetailPayload() {
  if (!isTwitterLikePage()) {
    return { ok: false, error: "not an x.com page" };
  }
  const postId = getPostIdFromUrl();
  const article = pickTweetArticle(postId);
  const detailContext = pickDetailTweetContext(postId);
  const contentRoot =
    article ||
    detailContext ||
    document.querySelector("main") ||
    document.body;

  if (!contentRoot) {
    return { ok: false, error: "tweet detail not found" };
  }

  expandArticle(article || detailContext || contentRoot);

  const noteRoot = findNoteRoot();
  let blocks = noteRoot
    ? extractBlocks(noteRoot, postId)
    : extractBlocks(contentRoot, postId);
  let text = blocks
    .filter((b) => (b.type === "text" || b.type === "html") && b.text)
    .map((b) => b.text)
    .join("\n\n")
    .trim();

  if (!text) {
    const detailTextNode = contentRoot.querySelector(
      '[data-testid="tweetText"], [data-testid="noteContent"], div[lang]',
    );
    text = normalizeTextFromNode(detailTextNode);
  }

  if (!text) {
    text = extractText(contentRoot);
  }

  const card = extractLinkCardContent(contentRoot);
  if ((!text || isUrlOnlyTextValue(text)) && card.title) {
    text = card.url ? `${card.title}\n${card.url}` : card.title;
  }

  if ((!Array.isArray(blocks) || !blocks.length) && text) {
    blocks = [{ type: "text", text, top: 0, order: 0 }];
  }

  if (card.url && !blocksAlreadyContainUrl(blocks, card.url)) {
    blocks = [
      ...blocks,
      {
        type: "link",
        url: card.url,
        top: Number.MAX_SAFE_INTEGER,
        order: 999999,
      },
    ];
  }

  const images = [...extractImages(contentRoot)];
  const videos = [...extractVideos(contentRoot)];
  const cardImg = contentRoot.querySelector(
    '[data-testid="card.layoutLarge.media"] img[src], [data-testid="card.layoutSmall.media"] img[src], [data-testid="card.wrapper"] img[src]',
  );
  const cardImgUrl = toAbsoluteHttpUrl(
    cardImg?.getAttribute?.("src") || cardImg?.src || "",
  );
  if (cardImgUrl && !images.some((m) => m.url === cardImgUrl)) {
    images.push({ type: "image", url: cardImgUrl });
  }
  const media = [];
  const seenMedia = new Set();
  for (const entry of [...images, ...videos]) {
    const url = String(entry?.url || "").trim();
    if (!url || seenMedia.has(url)) continue;
    seenMedia.add(url);
    media.push(entry);
  }

  const genericThumb = getGenericThumbnailUrl();
  const thumbnailUrl =
    media.find((entry) => entry?.type === "image" && entry?.url)?.url ||
    (genericThumb && !isProfileImageUrlForBookmark(genericThumb) ? genericThumb : "");

  const articleTitle = extractArticleTitle(contentRoot) || "";
  const docTitle = cleanTitle(document.title || "");
  const title =
    articleTitle ||
    (card.title && isUrlOnlyTextValue(text) ? card.title : "") ||
    shortTitle(text) ||
    docTitle;

  return {
    ok: true,
    payload: {
      sourceSite: "x",
      url: location.href,
      postId,
      title,
      text,
      author: extractAuthor(contentRoot),
      thumbnailUrl,
      media,
      blocks,
    },
  };
}

function extractBookmarkItemFromArticle(article) {
  const postLink = findPostLinkInArticle(article);
  if (!postLink) return null;

  const href = postLink.getAttribute("href") || postLink.href || "";
  let url = normalizeCollectedXStatusUrl(href);
  let postId = url ? (url.match(/\/status\/(\d+)/) || [])[1] || "" : "";

  if (!postId) {
    postId = extractPostIdFromHref(href);
    if (postId) url = `https://x.com/i/status/${postId}`;
  }
  if (!postId) return null;

  const nameNode = article.querySelector('[data-testid="User-Name"]');
  let author = "";
  let authorHandle = "";
  if (nameNode) {
    const handleLink = nameNode.querySelector('a[href^="/"]');
    authorHandle = handleLink ? handleLink.getAttribute("href").replace(/^\//, "").split("/")[0] : "";
    author = authorHandle ? `@${authorHandle}` : (nameNode.textContent || "").trim();
  }

  let text = extractText(article);
  if (!text) {
    text = extractArticleCardText(article);
  }

  const quoted = extractQuotedTweetContent(article, authorHandle);
  if (quoted.text) {
    const qtLabel = quoted.author || "引用";
    text += `\n\n--- ${qtLabel} ---\n${quoted.text}`;
  }

  const card = extractLinkCardContent(article);
  if (card.title) {
    text += `\n\n🔗 ${card.title}`;
    if (card.source) text += ` (${card.source})`;
    if (card.url) text += `\n${card.url}`;
  }

  const images = extractImages(article);
  const videos = extractVideos(article);

  const cardImg = article.querySelector('[data-testid="card.layoutLarge.media"] img[src]');
  const cardImgUrl = cardImg ? (cardImg.getAttribute("src") || "") : "";
  if (cardImgUrl && !images.some((m) => m.url === cardImgUrl) && /^https?:/.test(cardImgUrl)) {
    images.push({ type: "image", url: cardImgUrl });
  }

  for (const qm of quoted.media) {
    if (!images.some((m) => m.url === qm.url) && !videos.some((m) => m.url === qm.url)) {
      if (qm.type === "image") images.push(qm);
      else videos.push(qm);
    }
  }

  const media = [...images, ...videos];

  const avatarImg = article.querySelector('img[src*="profile_images"]');
  const avatarUrl = avatarImg ? (avatarImg.getAttribute("src") || "") : "";
  const thumbnail = images[0]?.url || avatarUrl;

  const truncated = !!article.querySelector('[data-testid="tweet-text-show-more-link"]');

  const title = text
    ? text.replace(/\n/g, " ").replace(/\s+/g, " ").slice(0, 80)
    : (author ? `${author} 的推文` : `Tweet ${postId}`);

  return { url, postId, author, text, title, media, thumbnail, truncated };
}

async function collectAllBookmarkItems({ maxItems = 500 } = {}) {
  if (!/^\/i\/bookmarks/i.test(location.pathname || "")) {
    throw new Error(
      i18nText(
        "content_error_open_x_bookmarks",
        undefined,
        "Open x.com/i/bookmarks first.",
      ),
    );
  }

  const seen = new Set();
  const items = [];
  let noNewRounds = 0;
  const MAX_IDLE_ROUNDS = 6;

  while (items.length < maxItems && noNewRounds < MAX_IDLE_ROUNDS) {
    let foundNew = false;
    const articles = document.querySelectorAll("article");
    for (const article of articles) {
      const peek = findPostLinkInArticle(article);
      if (!peek) continue;
      const peekHref = peek.getAttribute("href") || peek.href || "";
      const peekId = extractPostIdFromHref(peekHref);
      if (!peekId || seen.has(peekId)) continue;

      expandBookmarkArticle(article);
      await new Promise((r) => setTimeout(r, 80));

      const item = extractBookmarkItemFromArticle(article);
      if (!item) continue;
      seen.add(item.postId);

      article.scrollIntoView({ block: "start", behavior: "instant" });
      await new Promise((r) => setTimeout(r, 150));
      try {
        const aRect = article.getBoundingClientRect();
        await chrome.runtime.sendMessage({
          type: "EAGLE_X_CAPTURE_BOOKMARK_SCREENSHOT",
          postId: item.postId,
          rect: {
            x: aRect.x,
            y: Math.max(0, aRect.y),
            width: aRect.width,
            height: Math.min(aRect.height, window.innerHeight),
            dpr: window.devicePixelRatio,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
          },
        });
      } catch {}

      if (item.media.some((m) => m.type === "video" || m.type === "hls")) {
        try {
          const videoUrls = await resolveVideoUrlsFromGraphQL(item.postId, 600);
          if (videoUrls.length) {
            item.media = item.media.map((m) => {
              if ((m.type === "video" || m.type === "hls") && m.url.startsWith("blob:")) {
                const real = videoUrls[0];
                const realUrl = real.mp4 || real.hls || "";
                if (realUrl) return { ...m, url: realUrl, type: realUrl.includes(".m3u8") ? "hls" : "video" };
              }
              return m;
            });
          }
        } catch {}
      }

      items.push(item);
      foundNew = true;
      if (items.length >= maxItems) return items;
    }

    if (!foundNew) {
      noNewRounds++;
    } else {
      noNewRounds = 0;
    }

    const endMarker = document.querySelector(
      '[data-testid="emptyState"], [data-testid="empty_state_header_text"]',
    );
    if (endMarker) break;

    window.scrollBy({ top: Math.max(window.innerHeight * 0.8, 480), behavior: "auto" });
    await new Promise((r) => setTimeout(r, 600));
  }

  return items;
}

chrome.runtime.onMessage.addListener((msg, _, sendResponse) => {
  if (msg?.type === "EAGLE_X_PING") {
    sendResponse({ ok: true });
    return;
  }
  if (msg?.type === "EAGLE_X_EXTRACT_FULL_TEXT") {
    try {
      const noteEl = document.querySelector('[data-testid="noteContent"]');
      if (noteEl) {
        sendResponse({ ok: true, text: normalizeTextFromNode(noteEl), source: "note" });
        return;
      }
      const longformEl = document.querySelector(".longform-unstyled");
      if (longformEl) {
        sendResponse({ ok: true, text: normalizeTextFromNode(longformEl), source: "longform" });
        return;
      }
      const articles = document.querySelectorAll("article");
      for (const article of articles) {
        const tweetTextEl = article.querySelector('[data-testid="tweetText"]');
        if (tweetTextEl) {
          const fullText = normalizeTextFromNode(tweetTextEl);
          if (fullText) {
            sendResponse({ ok: true, text: fullText, source: "tweetText" });
            return;
          }
        }
      }
      sendResponse({ ok: false, text: "", error: "no text found" });
    } catch (e) {
      sendResponse({ ok: false, text: "", error: e?.message || String(e) });
    }
    return;
  }
  if (msg?.type === "EAGLE_X_STATUS") {
    const existing = document.getElementById("eagle-x-toast");
    if (existing) existing.remove();
    const div = document.createElement("div");
    div.id = "eagle-x-toast";
    div.textContent = msg.text || "";
    div.style.position = "fixed";
    div.style.right = "16px";
    div.style.top = "16px";
    div.style.zIndex = 999999;
    div.style.padding = "10px 12px";
    div.style.borderRadius = "10px";
    div.style.fontSize = "12px";
    div.style.color = "#fff";
    div.style.background = "rgba(0,0,0,0.7)";
    div.style.boxShadow = "0 6px 20px rgba(0,0,0,0.25)";
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 1800);
    sendResponse({ ok: true });
    return;
  }
  if (msg?.type === "EAGLE_X_COLLECT_POST_URLS") {
    (async () => {
      try {
        const urls = await collectXStatusUrls({
          maxUrls: Number(msg?.maxUrls) || 20,
          restrictHandle: msg?.restrictHandle || "",
        });
        sendResponse({ ok: true, urls });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }
  if (msg?.type === "EAGLE_X_COLLECT_BOOKMARKS") {
    (async () => {
      try {
        const items = await collectAllBookmarkItems({
          maxItems: Number(msg?.maxItems) || 500,
        });
        sendResponse({ ok: true, items });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }
  if (msg?.type === "EAGLE_X_FETCH_BOOKMARKS_PAGE") {
    (async () => {
      try {
        const result = await fetchBookmarkPageFromGraphQL({
          cursor: msg?.cursor || "",
          count: Number(msg?.count) || 100,
        });
        sendResponse(result);
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }
  if (msg?.type === "EAGLE_X_EXTRACT_BOOKMARK_DETAIL") {
    try {
      sendResponse(extractBookmarkDetailPayload());
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || String(error) });
    }
    return;
  }
  if (msg?.type === "EAGLE_READER_EXTRACT") {
    (async () => {
      try {
        const res = await captureGenericPage({ prepareVisible: false });
        if (res?.payload) {
          res.payload.language =
            document.documentElement.lang || navigator.language || "";
        }
        sendResponse(res);
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }
  if (msg?.type !== "EAGLE_X_CAPTURE") return;
  (async () => {
    const res = await captureCurrentPost();
    if (res?.payload) {
      res.payload.language =
        document.documentElement.lang || navigator.language || "";
    }
    sendResponse(res);
  })();
  return true;
});
