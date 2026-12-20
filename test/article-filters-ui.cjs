const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ArticleLibrary } = require("../src/library.cjs");
const { workspacePage, readerPage, captureWorkspace } = require("./electron-ui.cjs");
const root = path.resolve(__dirname, "..");

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "clip-article-filters-"));
  const model = new ArticleLibrary(path.join(profile, "articles"), async () => {});
  const ids = {};
  const fixture = path.join(profile, "bootstrap.clip");
  fs.writeFileSync(fixture, JSON.stringify({ title: "阅读器", text: "正文保持原有样式。" }));
  fs.writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ appearance: "light", language: "zh-CN" }));
  let app, shell, reader;
  const launch = async () => {
    app = await electron.launch({ executablePath: process.env.CLIP_READER_EXECUTABLE, args: [...(process.env.CLIP_READER_EXECUTABLE ? [] : [root]), `--user-data-dir=${profile}`, fixture], env: { ...process.env, CLIP_READER_HEADLESS: "1" } });
    await app.evaluate(({ app, net, Menu, session }) => {
      const fetch = net.fetch.bind(net);
      net.fetch = (url, options) => new URL(url).hostname === "translate.googleapis.com" ? Promise.resolve(Response.json({ src: "zh", sentences: [{ trans: new URL(url).searchParams.get("q") }] })) : fetch(url, options);
      session.defaultSession.webRequest.onBeforeRequest({ urls: ["https://fonts.googleapis.com/*"] }, (_details, callback) => callback({ cancel: true }));
      const { XBookmarksClient } = process.getBuiltinModule("module").createRequire(`${app.getAppPath()}/src/main.cjs`)("./x-bookmarks.cjs");
      XBookmarksClient.prototype.login = async () => ({}); XBookmarksClient.prototype.account = async () => ({ id: "1", username: "reader_test" });
      globalThis.filterMenus = []; globalThis.filterMenuAction = null;
      Menu.prototype.popup = function (options) {
        globalThis.filterMenus.push(this.items.map(item => ({ id: item.id, label: item.label })));
        if (globalThis.filterConcurrentRead) {
          const load = process.getBuiltinModule("module").createRequire(`${app.getAppPath()}/src/main.cjs`);
          const model = new (load("./library.cjs").ArticleLibrary)(process.getBuiltinModule("path").join(app.getPath("userData"), "articles"));
          model.setState(globalThis.filterConcurrentRead, "read", true); globalThis.filterConcurrentRead = null;
        }
        this.items.find(item => item.id === globalThis.filterMenuAction)?.click(); options.callback();
      };
    });
    shell = await workspacePage(app); reader = await readerPage(app); await reader.locator(".title").waitFor();
  };
  const visible = async values => {
    const expected = values.map(key => ids[key]).sort();
    await shell.waitForFunction(expected => [...document.querySelectorAll(".article-button")].map(button => button.dataset.id).sort().join() === expected.join(), expected);
  };
  const filter = async value => { await shell.locator(`#filter-${value}`).click(); await shell.waitForFunction(value => document.querySelector('#article-filters input:checked').value === value, value); };
  const context = async (key, action, field, value) => {
    const count = await app.evaluate((_, action) => { globalThis.filterMenuAction = action; return globalThis.filterMenus.length; }, action);
    await shell.locator(`.article-button[data-id="${ids[key]}"]`).dispatchEvent("contextmenu");
    for (let attempt = 0; attempt < 100 && await app.evaluate(() => globalThis.filterMenus.length) === count; attempt++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(await app.evaluate(() => globalThis.filterMenus.length), count + 1);
    if (field) await shell.waitForFunction(async ({ id, field, value }) => (await window.clipHost.library.list()).value.find(entry => entry.id === id)[field] === value, { id: ids[key], field, value });
    return app.evaluate(() => globalThis.filterMenus.at(-1));
  };
  try {
    for (const [key, flags] of Object.entries({ a: {}, b: { read: true }, c: { archived: true }, d: { favorite: true, read: true }, e: { archived: true, favorite: true }, f: {} })) {
      const url = `https://example.com/${key}`;
      const { entry } = await model.add(url, { url, title: `文章 ${key}`, author: "作者", text: "正文会完整保存在本地。".repeat(200), blocks: [{ type: "html", html: "<p>保持原有的阅读排版与阅读位置。</p>".repeat(80) }] });
      ids[key] = entry.id; model.saveEntry({ ...entry, ...flags });
    }
    await launch(); await visible(["a", "b", "d", "f"]);
    assert.equal(model.entry(ids.a).read, false);
    await filter("unread"); await visible(["a", "f"]);
    const menu = await context("a", null);
    assert.deepEqual(menu.slice(0, 3), [{ id: "read", label: "标为已读" }, { id: "archive", label: "归档" }, { id: "favorite", label: "收藏" }]);
    assert.equal(model.entry(ids.a).read, false, "opening a context menu must not mark an article as read");
    const transfer = await shell.evaluateHandle(() => new DataTransfer());
    await shell.locator(`.article[data-id="${ids.a}"]`).dispatchEvent("dragstart", { dataTransfer: transfer });
    await shell.locator("#article-scroll").dispatchEvent("drop", { dataTransfer: transfer });
    await transfer.dispose(); await visible(["a", "f"]);
    assert.equal(model.entry(ids.a).read, false, "dragging an unread article must not read or remove it");
    await app.evaluate((_, id) => { globalThis.filterConcurrentRead = id; }, ids.a);
    await context("a", "read", "read", true); await visible(["f"]);
    await context("f", "favorite", "favorite", true);
    await filter("all"); await shell.locator(`.article-button[data-id="${ids.f}"]`).click();
    await reader.waitForFunction(() => document.querySelector(".title")?.textContent === "文章 f");
    await shell.waitForFunction(async id => (await window.clipHost.library.list()).value.find(entry => entry.id === id).read === true, ids.f);
    await reader.evaluate(() => { window.filterReadingIdentity = "preserved"; document.querySelector(".wrap").scrollTop = 240; });
    const scroll = await reader.locator(".wrap").evaluate(node => node.scrollTop);
    await filter("favorite"); await visible(["d", "e", "f"]);
    assert.equal(await reader.evaluate(() => window.filterReadingIdentity), "preserved");
    assert.equal(await reader.locator(".wrap").evaluate(node => node.scrollTop), scroll);
    await context("f", "favorite", "favorite", false); await visible(["d", "e"]);
    await filter("all"); await context("a", "archive", "archived", true); await visible(["b", "d", "f"]);
    await filter("archive"); await visible(["a", "c", "e"]);
    const archivedMenu = await context("a", null); assert.equal(archivedMenu[0].label, "标为未读"); assert.equal(archivedMenu[1].label, "取消归档");
    await context("a", "archive", "archived", false); await visible(["c", "e"]);
    await filter("all"); await context("b", "read", "read", false);
    await filter("unread"); await visible(["b"]);
    await shell.locator(`.article-button[data-id="${ids.b}"]`).click();
    await shell.waitForFunction(() => document.querySelectorAll(".article-button").length === 0);
    assert.equal(await shell.locator("#empty").isVisible(), true);
    assert.match(await shell.locator("#empty-title").textContent(), /没有未读/);
    await shell.locator('#article-filters input:checked').focus(); await shell.keyboard.press("ArrowRight");
    await shell.waitForFunction(() => document.querySelector('#article-filters input:checked').value === "archive"); await visible(["c", "e"]);
    await shell.keyboard.press("End"); await visible(["d", "e"]);
    const separator = shell.locator("#sidebar-resizer"), bounds = await separator.boundingBox();
    await shell.mouse.move(bounds.x + 4, bounds.y + 100); await shell.mouse.down(); await shell.mouse.move(150, bounds.y + 100, { steps: 6 }); await shell.mouse.up();
    assert.equal(await separator.getAttribute("aria-valuenow"), "180");
    const opened = app.waitForEvent("window"); await shell.locator("#settings").click(); const panel = await opened;
    await panel.locator("#language").selectOption("en"); await shell.waitForFunction(() => document.getElementById("filter-favorite").textContent === "Starred");
    const checkLayout = async () => assert.equal(await shell.locator("#article-filters").evaluate(root => root.scrollWidth <= root.clientWidth && [...root.querySelectorAll("label span")].every(item => item.scrollWidth <= item.clientWidth)), true, "all four labels must fit the minimum sidebar width");
    await checkLayout(); await panel.evaluate(() => window.clipHost.panelAction("close"));
    await captureWorkspace(app, shell, path.join(root, "test-results/article-filters-light.png"));
    await shell.locator("#settings").click(); await panel.locator('#appearance input[value="dark"]').check(); await shell.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await panel.evaluate(() => window.clipHost.panelAction("close")); await checkLayout();
    await shell.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await shell.locator("#filter-indicator").evaluate(node => getComputedStyle(node).transitionDuration), "0s");
    await captureWorkspace(app, shell, path.join(root, "test-results/article-filters-dark.png"));
    assert.equal(await reader.evaluate(async () => (await window.clipHost.library.archive("invalid")).error), "Untrusted library request.");
    await app.close(); app = null; await launch(); await visible(["d", "e"]);
    assert.equal(await shell.locator('#article-filters input:checked').inputValue(), "favorite");
    assert.equal(model.entry(ids.a).archived, false); assert.equal(model.entry(ids.b).read, true); assert.equal(model.entry(ids.e).favorite, true);
    console.log("Article segments, native context actions, automatic read, archive/favorite overlap, empty views, drag, keyboard, 180px layout, localization, themes, stable Reader and restart persistence pass.");
  } finally { await app?.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
