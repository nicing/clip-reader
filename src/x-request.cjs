function fetch(net, url, options = {}) {
  if (new URL(url).origin !== "https://x.com") return net.fetch(url, options);
  // X requires a same-origin request. net.fetch cannot set its request origin.
  return new Promise((resolve, reject) => {
    const request = net.request({ url, method: "GET", origin: "https://x.com", redirect: "manual", useSessionCookies: false, headers: options.headers });
    let settled = false;
    const finish = (error, response) => {
      if (settled) return;
      settled = true; options.signal?.removeEventListener("abort", abort);
      if (error) reject(error); else resolve(response);
    };
    const abort = () => { finish(options.signal.reason || new Error("CANCELLED")); request.abort(); };
    request.on("error", error => finish(error));
    request.on("redirect", (status, _method, location) => {
      // Never forward browser credentials to a redirect target.
      finish(options.redirect === "manual" ? null : new Error("X_NETWORK_ERROR"), new Response(null, { status, headers: { location } }));
      request.abort();
    });
    request.on("response", response => {
      const chunks = []; let size = 0;
      response.on("data", chunk => {
        if (settled) return;
        size += chunk.length;
        if (size > 16 * 1024 * 1024) { finish(new Error("X_NETWORK_ERROR")); request.abort(); return; }
        chunks.push(chunk);
      });
      response.on("error", error => finish(error));
      response.on("end", () => { if (!settled) finish(null, new Response([204, 205, 304].includes(response.statusCode) ? null : Buffer.concat(chunks), { status: response.statusCode })); });
    });
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort(); else request.end();
  });
}
module.exports = { fetch };
