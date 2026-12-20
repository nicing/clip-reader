const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TranslationCache, translationLanguage } = require("../src/translation-cache.cjs");
const { startBridge } = require("../src/bridge.cjs");

test("translation cache survives restart, separates languages and source edits, and retries failures", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-translations-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let calls = 0;
  const cache = new TranslationCache(directory, async (input) => {
    calls += 1;
    const url = new URL(input);
    return Response.json({ src: "en", sentences: [{ trans: `${url.searchParams.get("tl")}:${url.searchParams.get("q")}` }] });
  });
  assert.equal(await cache.translateTitle("Hello", "zh-CN"), "zh-CN:Hello");
  const offline = new TranslationCache(directory, async () => { throw new Error("offline"); });
  assert.equal(await offline.translateTitle("Hello", "zh-CN"), "zh-CN:Hello");
  assert.equal(offline.cachedTitle("Hello", "en"), "");
  assert.equal(await cache.translateTitle("Hello", "en"), "en:Hello");
  assert.equal(await cache.translateTitle("Revised", "zh-CN"), "zh-CN:Revised");
  assert.equal(calls, 3);
  const failing = new TranslationCache(path.join(directory, "failed"), async () => Response.json({ error: "unavailable" }, { status: 503 }));
  await assert.rejects(failing.translateTitle("Hello", "zh-CN"), /503/);
  assert.deepEqual(fs.readdirSync(failing.directory), []);
  failing.upstream = async () => Response.json({ sentences: [{ trans: "你好" }] });
  assert.equal(await failing.translateTitle("Hello", "zh-CN"), "你好");
  fs.writeFileSync(path.join(failing.directory, fs.readdirSync(failing.directory)[0]), "broken JSON");
  const restarted = new TranslationCache(failing.directory, failing.upstream);
  assert.equal(restarted.cachedTitle("Hello", "zh-CN"), "");
  assert.equal(await restarted.translateTitle("Hello", "zh-CN"), "你好");
});

test("document bridge restores paragraph translations offline and aborts writes when an article is deleted", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-translation-bridge-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let networkCalls = 0;
  const bridge = await startBridge({ locale: "zh-CN", edgeTtsModule: {}, fetch: async () => { networkCalls += 1; return Response.json({ src: "en", sentences: [{ trans: "<strong>你好</strong>" }] }); } });
  t.after(() => bridge.close());
  const filename = path.join(directory, "article.clip");
  const context = bridge.document(filename, path.join(directory, "translations"));
  const translate = async (origin) => {
    const created = await (await fetch(`${origin}/bridge/translate/google-web/sessions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetLang: "zh-CN", units: [{ id: "body", format: "html", content: "<strong>Hello</strong>" }] }) })).json();
    assert.ok(created.sessionId);
    let status;
    for (let i = 0; i < 100; i++) {
      status = await (await fetch(new URL(created.statusPath, origin))).json();
      if (["completed", "error"].includes(status.status)) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(status.status, "completed", JSON.stringify(status));
    assert.equal(status.results[0].content, "<strong>你好</strong>");
  };
  await translate(context.origin);
  assert.equal(networkCalls, 1);
  bridge.forgetDocument(filename);
  const restored = bridge.document(filename, path.join(directory, "translations"));
  await translate(restored.origin);
  assert.equal(networkCalls, 1, "restored paragraphs must not use the network");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(restored.cache.fetch("https://translate.googleapis.com/translate_a/single?sl=auto&tl=zh-CN&q=New", { signal: controller.signal }));
  let finish;
  restored.cache.upstream = async () => new Promise(resolve => { finish = resolve; });
  const pending = restored.cache.translateTitle("New", "zh-CN");
  bridge.forgetDocument(filename);
  fs.rmSync(restored.cache.directory, { recursive: true });
  finish(Response.json({ sentences: [{ trans: "新" }] }));
  await assert.rejects(pending);
  assert.equal(fs.existsSync(restored.cache.directory), false);
});

test("translation locales normalize system languages and storage rejects symlink directories", (t) => {
  assert.deepEqual(["zh_CN", "zh-Hant-TW", "zh-HK", "en-US", "ja-JP"].map(translationLanguage), ["zh-CN", "zh-TW", "zh-TW", "en", "ja"]);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clip-translations-boundary-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.mkdirSync(path.join(directory, "target"));
  fs.symlinkSync(path.join(directory, "target"), path.join(directory, "linked"));
  assert.throws(() => new TranslationCache(path.join(directory, "linked"), fetch), /symbolic link/);
});
