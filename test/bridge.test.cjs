const { test } = require("node:test");
const assert = require("node:assert/strict");
const { startBridge } = require("../src/bridge.cjs");

test("independent bridge preserves translation, speech cues, audio ranges, and errors", async (t) => {
  class Communicate {
    async *stream() {
      yield { type: "WordBoundary", text: "Hello", offset: 0, duration: 5e6 };
      yield { type: "audio", data: Buffer.from("0123456789") };
    }
  }
  const bridge = await startBridge({
    locale: "en", edgeTtsModule: { Communicate },
    fetch: async () => Response.json({ src: "en", sentences: [{ trans: "你好" }] }),
  });
  t.after(() => bridge.close());
  const post = (route, body) => fetch(`${bridge.origin}${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const resolve = (route) => new URL(route, bridge.origin).href;
  assert.equal((await fetch(`${bridge.origin}/bridge/health`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${bridge.port}/bridge/health`)).status, 404);
  assert.equal((await post("/bridge/import-sessions", {})).status, 404);
  assert.equal((await post("/bridge/tts/edge/sessions", {})).status, 400);
  const translation = await (await post("/bridge/translate/google-web/sessions", { targetLang: "zh-CN", units: [{ id: "first", content: "Hello" }] })).json();
  assert.equal(translation.ok, true);
  const translated = await (await fetch(resolve(translation.statusPath))).json();
  assert.equal(translated.status, "completed");
  assert.equal(translated.results[0].content, "你好");
  const speech = await (await post("/bridge/tts/edge/sessions", { text: "Hello" })).json();
  assert.equal(await (await fetch(resolve(speech.streamPath))).text(), "0123456789");
  const status = await (await fetch(resolve(speech.statusPath))).json();
  assert.equal(status.status, "ready");
  assert.equal(status.wordBoundaries[0].text, "Hello");
  const audio = await fetch(resolve(speech.audioPath), { headers: { Range: "bytes=2-5" } });
  assert.equal(audio.status, 206);
  assert.equal(await audio.text(), "2345");
  await fetch(`${bridge.origin}/bridge/tts/edge/sessions/${speech.sessionId}`, { method: "DELETE" });
  assert.equal((await fetch(resolve(speech.statusPath))).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${bridge.port}/proxy?target=${encodeURIComponent("file:///etc/passwd")}`)).status, 403);
});
