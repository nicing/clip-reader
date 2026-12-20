const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { fetch } = require("../src/x-request.cjs");

function transport(run) {
  const request = new EventEmitter();
  request.abort = () => { request.aborted = true; };
  request.end = () => queueMicrotask(() => run(request));
  return { request, net: { request: options => { request.options = options; return request; }, fetch: async () => { throw new Error("Unexpected public request"); } } };
}
test("X transport supplies its origin and explicit credentials without session cookies", async () => {
  const { net, request } = transport(req => {
    const response = new EventEmitter(); response.statusCode = 200; req.emit("response", response);
    response.emit("data", Buffer.from('{"ok":true}')); response.emit("end");
  });
  const response = await fetch(net, "https://x.com/i/api/graphql/id/Bookmarks", { headers: { cookie: "ct0=test; auth_token=test" }, signal: new AbortController().signal });
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(request.options.origin, "https://x.com"); assert.equal(request.options.useSessionCookies, false); assert.equal(request.options.redirect, "manual");
});
test("X transport refuses redirects and aborts oversized or cancelled requests", async () => {
  for (const reason of ["redirect", "oversize", "abort"]) {
    const controller = new AbortController();
    const { net, request } = transport(req => {
      if (reason === "redirect") req.emit("redirect", 302, "GET", "https://external.example");
      else if (reason === "abort") controller.abort();
      else { const response = new EventEmitter(); response.statusCode = 200; req.emit("response", response); response.emit("data", Buffer.alloc(16 * 1024 * 1024 + 1)); }
    });
    await assert.rejects(fetch(net, "https://x.com/i/api/graphql/id/Bookmarks", { signal: controller.signal }));
    assert.equal(request.aborted, true);
  }
});
