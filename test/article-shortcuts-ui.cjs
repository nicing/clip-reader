const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");
const { workspacePage, readerPage } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-article-shortcuts-"));
  const model = new ArticleLibrary(path.join(profile, "articles"), async () => {});
  let app;
  try {
    const entries = [];
    for (const name of ["C", "B", "A"]) {
      const url = `https://example.com/${name}`;
      entries.push((await model.add(url, { url, title: `文章 ${name}`, text: "快捷键操作当前文章。".repeat(100), blocks: [{ type: "html", html: "<p>快捷键操作当前文章。</p>".repeat(80) }] })).entry);
    }
    const [a, b] = model.list();
    fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "zh-CN" }));
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, model.filename(a.id)], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ app, net, session, dialog, Menu }) => {
      const fetch = net.fetch.bind(net);
      net.fetch = (url, options) => new URL(url).hostname === "translate.googleapis.com" ? Promise.resolve(Response.json({ src: "zh", sentences: [{ trans: new URL(url).searchParams.get("q") }] })) : fetch(url, options);
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_details, callback) => callback({ cancel: true }));
      const { XBookmarksClient } = process.getBuiltinModule("module").createRequire(`${app.getAppPath()}/src/main.cjs`)("./x-bookmarks.cjs");
      XBookmarksClient.prototype.login = async () => ({}); XBookmarksClient.prototype.account = async () => ({ id: "1", username: "reader_test" });
      globalThis.shortcutDialogs = []; globalThis.shortcutDeleteResponse = 0;
      dialog.showMessageBox = async (...args) => { globalThis.shortcutDialogs.push(args.at(-1)); return globalThis.shortcutHoldDelete ? new Promise(resolve => { globalThis.shortcutResolveDelete = resolve; }) : { response: globalThis.shortcutDeleteResponse }; };
      Menu.prototype.popup = function (options) { globalThis.shortcutMenu = this.items.map(item => ({ id: item.id, label: item.label })); options.callback(); };
    });
    const shell = await workspacePage(app), reader = await readerPage(app);
    await reader.locator(".title").filter({ hasText: a.title }).waitFor();
    const until = async (predicate, message) => { for (let attempt = 0; attempt < 200; attempt++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(message); };
    const waitState = (field, value) => until(() => shell.evaluate(async ({ id, field, value }) => (await window.clipHost.library.list()).value.find(entry => entry.id === id)?.[field] === value, { id: a.id, field, value }), `${field} did not change to ${value}`);
    const state = () => { const entry = model.entry(a.id); return [entry.read === true, entry.archived === true, entry.favorite === true, entry.pinned === true]; };
    await waitState("read", true);
    await shell.locator(`.article-button[data-id="${b.id}"]`).focus();
    await shell.keyboard.press("s"); await waitState("favorite", true);
    assert.equal(model.entry(b.id).favorite, false, "shortcuts must act on the selected article, not a merely focused row");
    await shell.keyboard.press("s"); await waitState("favorite", false);
    await reader.locator(".title").click();
    await reader.keyboard.press("r"); await waitState("read", false);
    await reader.keyboard.press("r"); await waitState("read", true);
    await reader.keyboard.type("se"); await waitState("favorite", true); await waitState("archived", true);
    await reader.keyboard.type("se"); await waitState("favorite", false); await waitState("archived", false);
    await reader.keyboard.press("e"); await waitState("archived", true);
    await shell.waitForFunction(id => !document.querySelector(`.article-button[data-id="${id}"]`), a.id);
    await reader.keyboard.press("s"); await waitState("favorite", true);
    await reader.keyboard.press("e"); await waitState("archived", false);
    await reader.keyboard.press("p"); await waitState("pinned", true);
    await reader.keyboard.press("p"); await waitState("pinned", false);
    await shell.locator("#sidebar-toggle").click();
    await reader.locator("#reader-sidebar-toggle").waitFor();
    await reader.locator(".title").click(); await reader.keyboard.press("s"); await waitState("favorite", false);
    await reader.keyboard.down("s"); await waitState("favorite", true);
    await reader.keyboard.down("s"); await reader.keyboard.up("s");
    await new Promise(resolve => setTimeout(resolve, 80)); assert.equal(model.entry(a.id).favorite, true, "held keys must not toggle repeatedly");
    const before = state();
    for (const key of ["Shift+s", "Meta+s", "Control+e", "Alt+p"]) await reader.keyboard.press(key);
    await reader.evaluate(() => { for (const key of ["s", "e", "r", "p", "Backspace"]) document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
    await new Promise(resolve => setTimeout(resolve, 80)); assert.deepEqual(state(), before, "modified and synthetic key events must not mutate articles");
    await reader.evaluate(() => {
      for (const tag of ["input", "textarea", "div"]) { const node = document.createElement(tag); node.id = `shortcut-edit-${tag}`; if (tag === "div") node.contentEditable = "plaintext-only"; document.body.append(node); }
      const host = document.createElement("div"); host.id = "shortcut-shadow"; host.attachShadow({ mode: "open" }).innerHTML = '<input id="shadow-input">'; document.body.append(host);
    });
    for (const selector of ["#shortcut-edit-input", "#shortcut-edit-textarea", "#shortcut-edit-div", "#shortcut-shadow input"]) {
      const input = reader.locator(selector); await input.focus(); await reader.keyboard.type("serp"); await reader.keyboard.press("Backspace");
      assert.equal(await input.evaluate(node => "value" in node ? node.value : node.textContent), "ser");
    }
    assert.deepEqual(state(), before, "typing in normal, editable and shadow inputs must stay safe");
    await reader.evaluate(() => document.querySelectorAll('[id^="shortcut-edit-"],#shortcut-shadow').forEach(node => node.remove()));
    await reader.locator("#reader-sidebar-toggle").click(); await shell.locator("#new").click();
    await shell.locator("#article-url").fill("https://example.com/"); await shell.keyboard.type("serp"); await shell.keyboard.press("Backspace");
    assert.equal(await shell.locator("#article-url").inputValue(), "https://example.com/ser"); assert.deepEqual(state(), before);
    await shell.keyboard.press("Escape"); await reader.locator(".title").click(); await reader.keyboard.press("?"); await shell.locator("#shortcut-help[open]").waitFor();
    assert.match(await shell.locator("#shortcut-list").textContent(), /收藏/);
    await shell.keyboard.press("s"); assert.deepEqual(state(), before); await shell.keyboard.press("Escape");
    await shell.locator(`.article-button[data-id="${b.id}"]`).dispatchEvent("contextmenu");
    const items = await app.evaluate(() => globalThis.shortcutMenu);
    assert.deepEqual(items.map(item => item.id), ["read", "archive", "favorite", "pin", "edit", "delete"]);
    assert.equal(items.some(item => ["复制", "Duplicate"].includes(item.label)), false);
    await shell.locator(`.article-button[data-id="${b.id}"]`).focus(); await shell.keyboard.press("Meta+Backspace");
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(model.list().length, 3, "modified Backspace must not duplicate or delete articles");
    await shell.keyboard.down("Backspace"); await shell.keyboard.down("Backspace"); await shell.keyboard.up("Backspace");
    await until(() => !model.list().some(entry => entry.id === a.id), "selected article was not deleted");
    assert.deepEqual(await app.evaluate(() => globalThis.shortcutDialogs), [], "deletion must not show a confirmation dialog");
    assert.equal(model.list().length, 2); assert.ok(model.entry(b.id));
    console.log("S/E/R/P and Backspace act on the selected article from list/Reader, work with collapsed/filtered views, guard inputs/modifiers/repeat/synthetic events, delete immediately and remove Duplicate from the context menu.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
