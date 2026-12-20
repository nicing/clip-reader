// Decode X's embedded response data as JSON, without running its hydration scripts.
function readXEmbeddedData(doc, sourceURL) {
  const target = new URL(sourceURL).pathname.match(/\/(status|article)\/(\d+)/);
  if (!target) return { target, tweets: [], articles: [] };
  const pending = [];
  for (const script of doc.querySelectorAll("script")) {
    if (script.type === "application/json") {
      try { pending.push(JSON.parse(script.textContent)); } catch {}
    }
    for (const literal of script.textContent.matchAll(/"(?:\\.|[^"\\])*"/g)) {
      try {
        const value = JSON.parse(literal[0]);
        if (/^\s*[\[{]/.test(value)) pending.push(JSON.parse(value));
      } catch {}
    }
  }
  const tweets = [];
  const articles = [];
  for (let visited = 0; pending.length && visited < 100000; visited++) {
    const value = pending.pop();
    if (!value || typeof value !== "object") continue;
    if (value.__typename === "Tweet" && value.rest_id === target[2]) tweets.push(value);
    if (value.__typename === "ArticleEntity") articles.push(value);
    for (const child of Object.values(value)) if (child && typeof child === "object") pending.push(child);
  }
  return { target, tweets, articles };
}
function extractXArticle(doc, sourceURL, webURL) {
  const { target, tweets, articles } = readXEmbeddedData(doc, sourceURL);
  if (!target) return null;
  const tweet = tweets.find((value) => value.article?.article_results?.result) || tweets[0];
  const summary = tweet?.article?.article_results?.result;
  const article = articles.find((value) => Array.isArray(value.content_state?.blocks) &&
    (summary?.id ? value.id === summary.id : target[1] === "article" && (value.rest_id === target[2] || value.id === btoa(`ArticleEntity:${target[2]}`))));
  if (!article) return null;
  const content = doc.createElement("div");
  const entities = new Map((article.content_state.entity_map || []).map((entry) => [String(entry.key), entry.value]));
  const media = new Map((article.media_entities || []).map((entry) => [entry.media_id, entry]));
  const videos = [];
  const image = (url, parent, caption = "") => {
    const src = webURL(url);
    if (!src) return;
    const node = doc.createElement("img");
    node.src = src; node.alt = caption; parent.append(node);
  };
  const cover = article.cover_media_results?.result?.media_info?.original_img_url;
  if (cover) image(cover, content);
  let list;
  for (const block of article.content_state.blocks) {
    if (block.type === "atomic") {
      list = null;
      for (const range of block.entity_ranges || []) {
        const entity = entities.get(String(range.key));
        if (!entity) continue;
        const figure = doc.createElement("figure");
        for (const item of entity.data?.media_items || []) {
          const info = media.get(item.media_id)?.media_info;
          const pair = typeof getBestVideoUrlsFromVariants === "function" ? getBestVideoUrlsFromVariants(getVariantsFromMedia(info)) : {};
          const video = [pair.mp4, pair.hls].map(webURL).find(url => url && new URL(url).protocol === "https:" && new URL(url).hostname === "video.twimg.com" && /\.(mp4|m3u8)$/i.test(new URL(url).pathname));
          if (video) videos.push({ type: /\.m3u8$/i.test(new URL(video).pathname) ? "hls" : "video", url: video });
          else image(info?.original_img_url, figure, entity.data?.caption || "");
        }
        if (entity.data?.caption) {
          const caption = doc.createElement("figcaption"); caption.textContent = entity.data.caption; figure.append(caption);
        }
        content.append(figure);
      }
      continue;
    }
    const tags = { "header-one": "h1", "header-two": "h2", "header-three": "h3", "header-four": "h4", "header-five": "h5", "header-six": "h6", blockquote: "blockquote", "code-block": "pre", "unordered-list-item": "li", "ordered-list-item": "li" };
    const node = doc.createElement(tags[block.type] || "p");
    const text = String(block.text || "");
    const ranges = [...(block.inline_style_ranges || []), ...(block.entity_ranges || [])].filter((range) => Number.isInteger(range.offset) && Number.isInteger(range.length) && range.offset >= 0 && range.length > 0 && range.offset + range.length <= text.length);
    const offsets = [...new Set([0, text.length, ...ranges.flatMap((range) => [range.offset, range.offset + range.length])])].sort((a, b) => a - b);
    for (let i = 0; i < offsets.length - 1; i++) {
      let part = doc.createDocumentFragment();
      text.slice(offsets[i], offsets[i + 1]).split("\n").forEach((line, index) => { if (index) part.append(doc.createElement("br")); part.append(line); });
      for (const range of ranges.filter((range) => range.offset <= offsets[i] && range.offset + range.length >= offsets[i + 1])) {
        const style = { BOLD: "strong", ITALIC: "em", UNDERLINE: "u", STRIKETHROUGH: "s", CODE: "code" }[String(range.style || "").toUpperCase()];
        const entity = entities.get(String(range.key));
        const href = entity?.type === "LINK" ? webURL(entity.data?.url) : "";
        if (style || href) {
          const wrapper = doc.createElement(style || "a");
          if (href) wrapper.setAttribute("href", href);
          wrapper.append(part); part = wrapper;
        }
      }
      node.append(part);
    }
    const listTag = block.type === "unordered-list-item" ? "ul" : block.type === "ordered-list-item" ? "ol" : null;
    if (listTag) {
      if (list?.localName !== listTag) { list = doc.createElement(listTag); content.append(list); }
      list.append(node);
    } else { list = null; content.append(node); }
  }
  const user = tweet?.core?.user_results?.result;
  return { title: article.title, byline: user?.core?.name || user?.legacy?.name || "", content, videos };
}

// Runs on an inert DOM in the isolated importer, never on the original page.
function extractArticle(html, sourceURL) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("base").forEach((node) => node.remove());
  const base = doc.createElement("base");
  base.href = sourceURL;
  doc.head.prepend(base);
  const meta = (name) => doc.querySelector(`meta[property="${name}"],meta[name="${name}"]`)?.content || "";
  function webURL(value) {
    try {
      if (typeof value !== "string" || value.length > 8192) return "";
      const url = new URL(value, sourceURL);
      return value && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
    } catch { return ""; }
  }
  const host = new URL(sourceURL).hostname;
  const wechat = host === "mp.weixin.qq.com";
  const x = ["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(host);
  const thumbnail = webURL(meta("og:image") || meta("twitter:image"));
  const author = (wechat ? doc.querySelector("#js_name")?.textContent : "") || meta("author") || "";
  const siteName = wechat ? "微信公众号" : x ? "X" : meta("og:site_name") || host;
  const originalTitle = (wechat ? doc.querySelector("#activity-name,.rich_media_title")?.textContent : "") || meta("og:title") || doc.title || "";
  const fallback = doc.querySelector(wechat ? "#js_content,.rich_media_content" : x ? '[data-testid="twitterArticleRichTextView"]' : "article,main,[role=main]")?.cloneNode(true);
  const article = x ? extractXArticle(doc, sourceURL, webURL) : wechat ? null : new Readability(doc, { charThreshold: 140, maxElemsToParse: 50000, serializer: (element) => element }).parse();
  const root = article?.content || fallback;
  if (!root || !article?.videos?.length && (root.textContent || "").trim().length < 100) return null;
  const title = (article?.title || originalTitle).trim();
  if (!title) return null;

  root.querySelectorAll("script,style,noscript,iframe,object,embed,form,input,button,select,textarea,link,meta,base,svg,math,template").forEach((node) => node.remove());
  const tags = new Set("P DIV SPAN H1 H2 H3 H4 H5 H6 BR HR A IMG FIGURE FIGCAPTION BLOCKQUOTE UL OL LI DL DT DD PRE CODE TABLE THEAD TBODY TFOOT TR TH TD STRONG B EM I U S DEL SUP SUB KBD MARK ABBR DETAILS SUMMARY".split(" "));
  for (const node of [...root.querySelectorAll("*")]) {
    if (!tags.has(node.tagName)) { node.replaceWith(...node.childNodes); continue; }
    const href = node.tagName === "A" ? webURL(node.getAttribute("href")) : "";
    const src = node.tagName === "IMG" ? webURL(node.getAttribute("data-src") || node.getAttribute("data-original") || node.getAttribute("src")) : "";
    const alt = node.getAttribute("alt") || "";
    const span = node.getAttribute("colspan");
    const row = node.getAttribute("rowspan");
    for (const attribute of [...node.attributes]) node.removeAttribute(attribute.name);
    if (href) { node.setAttribute("href", href); node.setAttribute("target", "_blank"); node.setAttribute("rel", "noreferrer"); }
    if (node.tagName === "IMG") {
      if (!src) { node.remove(); continue; }
      node.setAttribute("src", src);
      node.setAttribute("alt", alt);
      node.setAttribute("loading", "lazy");
    }
    if (["TD", "TH"].includes(node.tagName)) {
      if (/^\d{1,2}$/.test(span)) node.setAttribute("colspan", span);
      if (/^\d{1,2}$/.test(row)) node.setAttribute("rowspan", row);
    }
  }
  const textRoot = root.cloneNode(true);
  textRoot.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
  textRoot.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,tr,figcaption").forEach((node) => node.append("\n\n"));
  const text = textRoot.textContent || "";
  const cleanText = text.replace(/[ \t]+/g, " ").replace(/\n\s*\n/g, "\n\n").trim();
  if (cleanText.length < 100 && !article?.videos?.length) return null;
  const content = root.innerHTML;
  return {
    title, author: String(article?.byline || author).trim(), siteName, url: sourceURL, ...(x ? { sourceSite: "x" } : {}),
    excerpt: String([...root.querySelectorAll("p")].find((node) => node.textContent.trim().length >= 80)?.textContent || article?.excerpt || cleanText || title).replace(/\s+/g, " ").trim(), text: cleanText || title,
    thumbnailUrl: thumbnail || [...root.querySelectorAll("img")].find((node) => !/\b(?:spacer|pixel|tracking)\b|\/s\.gif(?:\?|$)/i.test(node.getAttribute("src")))?.getAttribute("src") || "",
    blocks: [...(article?.videos || []), { type: "html", html: content, text: cleanText }],
  };
}
