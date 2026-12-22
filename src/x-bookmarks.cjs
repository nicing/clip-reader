const { Worker } = require("node:worker_threads");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const failure = (code) => Object.assign(new Error(code), { code });
const bearer = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
const authHeaders = credentials => ({ authorization: `Bearer ${bearer}`, cookie: credentials.cookieHeader, "x-csrf-token": credentials.csrfToken, "x-twitter-active-user": "yes", "x-twitter-auth-type": "OAuth2Session", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36", referer: "https://x.com/i/bookmarks" });
const features = {
  graphql_timeline_v2_bookmark_timeline: true, rweb_tipjar_consumption_enabled: true,
  responsive_web_graphql_exclude_directive_enabled: true, verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true, responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false, communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true, articles_preview_enabled: true,
  responsive_web_edit_tweet_api_enabled: true, tweetypie_unmention_optimization_enabled: true,
  responsive_web_uc_gql_enabled: true, vibe_api_enabled: true, responsive_web_text_conversations_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true, longform_notetweets_consumption_enabled: true,
  longform_notetweets_rich_text_read_enabled: true, longform_notetweets_inline_media_enabled: true,
  responsive_web_enhance_cards_enabled: false, tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  responsive_web_media_download_video_enabled: true, responsive_web_twitter_article_tweet_consumption_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true, view_counts_everywhere_api_enabled: true,
  tweet_awards_web_tipping_enabled: false, rweb_video_timestamps_enabled: true,
  standardized_nudges_misinfo: true,
};

function browserLogin(selection, signal) {
  return new Promise((resolve, reject) => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "clip-x-login-"));
    fs.chmodSync(temporary, 0o700);
    const worker = new Worker(path.join(__dirname, "x-cookie-worker.cjs"), { workerData: selection, env: { ...process.env, TMPDIR: temporary } });
    const timeout = setTimeout(() => finish(failure("X_AUTH_REQUIRED")), 45000);
    const abort = () => finish(failure("CANCELLED"));
    let settled = false;
    function finish(error, value) {
      if (settled) return;
      settled = true; clearTimeout(timeout); signal?.removeEventListener("abort", abort);
      void worker.terminate().finally(() => {
        fs.rmSync(temporary, { recursive: true, force: true });
        if (error) reject(error); else resolve(value);
      });
    }
    worker.once("message", value => value.error ? finish(failure("X_AUTH_REQUIRED")) : finish(null, value));
    worker.once("error", () => finish(failure("X_AUTH_REQUIRED")));
    worker.once("exit", () => { if (!settled) finish(failure("X_AUTH_REQUIRED")); });
    signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) abort();
  });
}

function unwrap(result) { return result?.tweet || result; }
function articleFromTweet(result) {
  const tweet = unwrap(result);
  const article = tweet?.article?.article_results?.result;
  if (!article || typeof article.title !== "string") return null;
  const id = String(article.rest_id || (typeof article.id === "string" ? Buffer.from(article.id, "base64").toString().split(":").at(-1) : ""));
  const tweetId = String(tweet.rest_id || tweet.legacy?.id_str || "");
  const user = tweet.core?.user_results?.result;
  const handle = user?.core?.screen_name || user?.legacy?.screen_name || "i";
  if (!/^\d+$/.test(id) || !/^\d+$/.test(tweetId)) return null;
  return { id, tweetId, url: `https://x.com/${encodeURIComponent(handle)}/status/${tweetId}`, tweet, article };
}
function parsePage(payload) {
  const instructions = (payload?.data?.bookmark_timeline_v2 || payload?.data?.bookmark_timeline)?.timeline?.instructions;
  if (!Array.isArray(instructions)) throw failure("X_API_CHANGED");
  const entries = instructions.flatMap(instruction => [...(instruction.entries || []), ...(instruction.entry ? [instruction.entry] : [])]);
  const tweets = [];
  let cursor = "";
  const visit = value => {
    if (!value || typeof value !== "object") return;
    if (value.tweet_results?.result) { tweets.push(unwrap(value.tweet_results.result)); return; }
    for (const child of Object.values(value)) if (child && typeof child === "object") {
      if (Array.isArray(child)) child.forEach(visit); else visit(child);
    }
  };
  for (const entry of entries) {
    if (entry.content?.cursorType === "Bottom") cursor = String(entry.content.value || "");
    else visit(entry.content);
  }
  return { tweets, articles: tweets.map(articleFromTweet).filter(Boolean), cursor };
}

class XBookmarksClient {
  constructor(fetch, login = browserLogin) { this.fetch = fetch; this.login = login; this.ids = { Bookmarks: "fjf5b5Lu82lYMSBRhppK2g", TweetResultByRestId: "U8lc5aomF5krJzZ9vJ9wxg" }; }
  async account(credentials, signal) {
    const response = await this.fetch("https://x.com/i/api/1.1/account/multi/list.json", { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]), headers: authHeaders(credentials) });
    if ([401, 403].includes(response.status)) throw failure("X_AUTH_REQUIRED");
    if (response.status === 429) throw failure("X_RATE_LIMITED");
    if (!response.ok) throw failure("X_NETWORK_ERROR");
    const payload = await response.json();
    const users = Array.isArray(payload) ? payload.map(item => item.user) : payload.users;
    if (!Array.isArray(users) || users.length !== 1) throw failure("X_ACCOUNT_UNAVAILABLE");
    const user = users[0], id = String(user?.user_id || user?.id_str || ""), username = user?.screen_name;
    if (!/^\d+$/.test(id) || !/^[A-Za-z0-9_]{1,15}$/.test(username || "") || user.is_auth_valid === false) throw failure("X_ACCOUNT_UNAVAILABLE");
    return { id, username };
  }
  async request(operation, variables, credentials, signal, refreshed = false) {
    const url = `https://x.com/i/api/graphql/${this.ids[operation]}/${operation}?${new URLSearchParams({ variables: JSON.stringify(variables), features: JSON.stringify(features), fieldToggles: JSON.stringify({ withArticleRichContentState: true, withArticlePlainText: true }) })}`;
    const response = await this.fetch(url, { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]), headers: authHeaders(credentials) });
    if ([401, 403].includes(response.status)) throw failure("X_AUTH_REQUIRED");
    if (response.status === 429) throw failure("X_RATE_LIMITED");
    if ([400, 404].includes(response.status) && !refreshed) {
      await response.body?.cancel();
      await this.refreshQueries(credentials, signal);
      return this.request(operation, variables, credentials, signal, true);
    }
    if (!response.ok) throw failure("X_NETWORK_ERROR");
    const payload = await response.json();
    if (payload.errors?.length && !payload.data) throw failure("X_API_CHANGED");
    return payload;
  }
  async refreshQueries(credentials, signal) {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(25000)]);
    // Public operation IDs only; no X credentials accompany this request.
    try {
      const reference = await this.fetch("https://raw.githubusercontent.com/fa0311/twitter-openapi/refs/heads/main/src/config/placeholder.json", { signal: requestSignal, redirect: "error" });
      if (reference.ok) {
        const operations = await reference.json();
        if (["Bookmarks", "TweetResultByRestId"].every(name => /^[\w-]{10,100}$/.test(operations[name]?.queryId || ""))) {
          for (const name of ["Bookmarks", "TweetResultByRestId"]) this.ids[name] = operations[name].queryId;
          return;
        }
      }
    } catch { signal.throwIfAborted(); }
    let homepage = "https://x.com/home", page;
    for (let redirects = 0; redirects < 4; redirects++) {
      page = await this.fetch(homepage, { signal: requestSignal, redirect: "manual", headers: { cookie: credentials.cookieHeader, "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36" } });
      const location = page.headers.get("location");
      if (page.status < 300 || page.status >= 400 || !location) break;
      const next = new URL(location, homepage);
      if (next.origin !== "https://x.com") throw failure("X_API_CHANGED");
      await page.body?.cancel(); homepage = next.href;
    }
    if (!page.ok) throw failure("X_API_CHANGED");
    const html = await page.text();
    const script = html.match(/https:\/\/abs\.twimg\.com\/responsive-web\/client-web\/main\.[\w-]+\.js/)?.[0];
    if (!script) throw failure("X_API_CHANGED");
    const response = await this.fetch(script, { signal: requestSignal, redirect: "error" });
    if (!response.ok) throw failure("X_API_CHANGED");
    const source = await response.text();
    for (const match of source.matchAll(/queryId:"([\w-]+)",operationName:"(Bookmarks|TweetResultByRestId)"/g)) this.ids[match[2]] = match[1];
  }
  async page(cursor, credentials, signal) { return parsePage(await this.request("Bookmarks", { count: 20, ...(cursor ? { cursor } : {}) }, credentials, signal)); }
  async article(item, credentials, signal) {
    const payload = await this.request("TweetResultByRestId", { tweetId: item.tweetId, withCommunity: false, includePromotedContent: false, withVoice: false }, credentials, signal);
    const tweet = unwrap(payload?.data?.tweetResult?.result);
    const full = articleFromTweet(tweet);
    if (!item.id && !full && String(tweet?.rest_id || tweet?.legacy?.id_str) === item.tweetId && !tweet.article?.article_results?.result) return null;
    if (!full || full.tweetId !== item.tweetId || item.id && full.id !== item.id || (!full.article.content_state?.blocks?.length && !full.article.plain_text?.trim())) throw failure("X_ARTICLE_UNAVAILABLE");
    return full;
  }
}
module.exports = { XBookmarksClient, articleFromTweet, parsePage };
