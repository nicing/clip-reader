const originalFetch = window.fetch;
window.fetch = (url, options) => String(url).endsWith("/bridge/health")
  ? Promise.resolve(Response.json({ ok: true, locale: process.env.CLIP_READER_LOCALE || "en" }))
  : originalFetch(url, options);
