const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");
const { workspacePage, readerPage } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-undo-ui-"));
  const model = new ArticleLibrary(path.join(profile, "articles"), async () => {});
  let app;
  try {
    for (const name of ["B", "A"]) {
      const url = `https://example.com/${name}`;
      await model.add(url, { url, title: `Article ${name}`, text: "Saved article text. ".repeat(100), blocks: [{ type: "html", html: "<p>Saved article text.</p>".repeat(70) }] });
    }
    const [a, b] = model.list(), filename = model.filename(a.id), directory = path.dirname(filename);
    const marks = JSON.stringify({ version: 1, highlights: [{ id: "undo-mark", start: 0, end: 5, color: "#FFF3A3" }] });
    fs.writeFileSync(path.join(directory, "highlights.json"), marks);
    fs.mkdirSync(path.join(directory, "media")); fs.writeFileSync(path.join(directory, "media/test.bin"), Buffer.from([0, 128, 255]));
    fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "en" }));
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, filename], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ net, dialog, session }) => {
      const fetch = net.fetch.bind(net);
      net.fetch = (url, options) => new URL(url).hostname === "translate.googleapis.com" ? Promise.resolve(Response.json({ src: "en", sentences: [{ trans: new URL(url).searchParams.get("q") }] })) : fetch(url, options);
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_details, callback) => callback({ cancel: true }));
      globalThis.undoDialogs = []; dialog.showMessageBox = async (...args) => { globalThis.undoDialogs.push(args.at(-1)); return { response: 0 }; };
    });
    const shell = await workspacePage(app), reader = await readerPage(app); await reader.locator(".title").filter({ hasText: a.title }).waitFor();
    await shell.evaluate(() => { window.undoTestEvents = 0; window.clipHost.onUndo(() => { window.undoTestEvents += 1; }); });
    await app.evaluate(({ webContents }) => { globalThis.undoTestInputs = []; for (const wc of webContents.getAllWebContents()) wc.on("before-input-event", (_event, input) => { if (input.key.toLowerCase() === "z") globalThis.undoTestInputs.push({ key: input.key, type: input.type, meta: input.meta, control: input.control }); }); });
    const until = async (predicate, label) => { for (let attempt = 0; attempt < 200; attempt++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(label); };
    const state = async (field, value) => { try { await until(() => model.entry(a.id)[field] === value, `${field} not ${value}`); } catch (error) { throw new Error(`${error.message}; actual=${model.entry(a.id)[field]}; events=${await shell.evaluate(() => window.undoTestEvents)}; inputs=${JSON.stringify(await app.evaluate(() => globalThis.undoTestInputs))}`); } };
    // Playwright attaches Chromium's editing command to Meta+Z, bypassing Electron.
    const undoKey = page => app.evaluate(({ BrowserWindow }, isReader) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith("welcome.html")); const wc = isReader ? window.contentView.children[0].webContents : window.webContents; wc.focus(); wc.sendInputEvent({ type: "keyDown", keyCode: "Z", modifiers: ["meta"] }); wc.sendInputEvent({ type: "keyUp", keyCode: "Z", modifiers: ["meta"] }); }, page === reader);
    await state("read", true); await reader.locator(".title").click();
    for (const [key, field, value] of [["s", "favorite", true], ["e", "archived", true], ["r", "read", false], ["p", "pinned", true]]) { await reader.keyboard.press(key); await state(field, value); }
    for (const [field, value] of [["pinned", undefined], ["read", true], ["archived", false], ["favorite", false]]) { await undoKey(reader); await state(field, value); }
    await reader.keyboard.type("se"); await undoKey(reader); await state("favorite", true); await state("archived", false);
    await undoKey(reader); await state("favorite", false);
    await shell.locator(`.article-button[data-id="${a.id}"]`).focus(); await shell.keyboard.press("s"); await state("favorite", true);
    await undoKey(shell); await state("favorite", false);
    await reader.locator(".title").click(); await reader.keyboard.press("s"); await state("favorite", true);
    await shell.locator("#sidebar-toggle").click(); await reader.locator("#reader-sidebar-toggle").waitFor();
    await undoKey(reader); await state("favorite", false); await reader.locator("#reader-sidebar-toggle").click();
    await reader.locator(".title").click();
    await reader.keyboard.press("r"); await state("read", false);
    const storageKey = `clip-highlights-v1:${filename}`, translatedKey = `${storageKey}:translation:fr`;
    await shell.evaluate(({ key, translated, marks }) => { localStorage.setItem(key, marks); localStorage.setItem(translated, "translated highlights"); localStorage.setItem("undo-unrelated", "keep"); }, { key: storageKey, translated: translatedKey, marks });
    const before = model.entry(a.id), raw = fs.readFileSync(filename, "utf8");
    await reader.keyboard.press("Backspace"); await until(() => !model.list().some(entry => entry.id === a.id), "article was not deleted immediately");
    await reader.locator(".title").filter({ hasText: b.title }).waitFor();
    assert.deepEqual(await app.evaluate(() => globalThis.undoDialogs), []);
    assert.equal(await shell.evaluate(key => localStorage.getItem(key), storageKey), null);
    await reader.locator(".title").click(); await undoKey(reader);
    await until(() => model.list().some(entry => entry.id === a.id), "Cmd+Z did not restore the deleted article");
    await reader.locator(".title").filter({ hasText: a.title }).waitFor();
    assert.deepEqual(model.entry(a.id), before, "undo must preserve the original ID, read state, date and position");
    assert.equal(fs.readFileSync(filename, "utf8"), raw); assert.deepEqual(fs.readFileSync(path.join(directory, "media/test.bin")), Buffer.from([0, 128, 255]));
    assert.ok(JSON.parse(fs.readFileSync(path.join(directory, "highlights.json"), "utf8")).highlights.some(mark => mark.id === "undo-mark"));
    assert.equal(await shell.evaluate(key => localStorage.getItem(key), translatedKey), "translated highlights");
    assert.equal(await shell.evaluate(() => localStorage.getItem("undo-unrelated")), "keep");
    await reader.locator('.highlight-mark[data-highlight-id="undo-mark"]').waitFor();
    await undoKey(reader); await state("read", true);
    const pendingDelete = shell.evaluate(id => window.clipHost.library.delete(id), a.id);
    const pendingUndo = shell.evaluate(() => window.clipHost.library.undo());
    const race = await Promise.all([pendingDelete, pendingUndo]); assert.equal(race[0].error, undefined); assert.equal(race[1].value.entry.id, a.id);
    assert.equal(model.list().length, 2); await reader.locator(".title").filter({ hasText: a.title }).waitFor();
    await reader.locator(".title").click(); await reader.keyboard.press("s"); await state("favorite", true);
    await app.evaluate(({ Menu, BrowserWindow }) => { const item = Menu.getApplicationMenu().getMenuItemById("reader-undo"); if (!item) throw new Error("Undo menu item is missing"); item.click(item, BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith("welcome.html"))); });
    await state("favorite", false);
    await shell.locator("#new").click(); const input = shell.locator("#article-url"); await input.focus(); await shell.keyboard.type("https://example.com/"); await shell.keyboard.type("abc");
    await undoKey(shell); await until(async () => await input.inputValue() !== "https://example.com/abc", "text input undo failed");
    assert.equal(model.list().length, 2, "text undo must not alter article history");
    await shell.keyboard.press("Escape");
    await reader.evaluate(() => { const input = document.createElement("textarea"); input.id = "undo-text"; document.body.append(input); });
    await reader.locator("#undo-text").focus(); await reader.keyboard.type("typing"); await undoKey(reader);
    await until(async () => await reader.locator("#undo-text").inputValue() !== "typing", "Reader text undo failed"); assert.equal(model.list().length, 2);
    await reader.evaluate(() => document.getElementById("undo-text").remove());
    assert.equal(await reader.evaluate(async () => (await window.clipHost.library.undo()).error), "Untrusted library request.");
    console.log("Immediate deletion, sequential Cmd+Z for states/pin, exact article/media/highlight restoration, preserved unread state, native text undo and Reader IPC boundary pass.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
