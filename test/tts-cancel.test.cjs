const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

test("cancelling a speech stream closes an already upgraded WebSocket", async (t) => {
  const server = http.createServer();
  const connections = new Set();
  let upgraded;
  const connected = new Promise((resolve) => { upgraded = resolve; });
  server.on("upgrade", (request, socket) => {
    connections.add(socket);
    socket.on("close", () => connections.delete(socket));
    socket.on("error", () => {});
    socket.on("data", () => {});
    const accept = crypto.createHash("sha1").update(request.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    upgraded(socket);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { for (const socket of connections) socket.destroy(); server.close(); });
  const filename = path.resolve(__dirname, "../generated/lib/edge-tts.cjs");
  const source = fs.readFileSync(filename, "utf8").replace('us=`wss://${Ll}/edge/v1?TrustedClientToken=${cn}`', `us="ws://127.0.0.1:${server.address().port}/?test=1"`);
  const module = new Module(filename);
  module.filename = filename;
  module.paths = Module._nodeModulePaths(path.dirname(filename));
  module._compile(source, filename);
  const controller = new AbortController();
  const stream = new module.exports.Communicate("Cancel this stream.", { signal: controller.signal }).stream();
  const pending = stream.next().catch((error) => error);
  const socket = await connected;
  // An HTTP upgrade has happened; this is beyond the request's AbortSignal.
  await new Promise((resolve) => setImmediate(resolve));
  const closed = new Promise((resolve) => socket.once("close", resolve));
  controller.abort();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; socket.destroy(); }, 1500);
  await closed;
  const outcome = await pending;
  clearTimeout(timeout);
  assert.equal(timedOut, false, "Abort must close the upgraded socket without the test deadline.");
  assert.equal(connections.size, 0);
  assert.ok(outcome instanceof Error || outcome.done);
});
