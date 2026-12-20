const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { XBookmarksClient } = require("../src/x-bookmarks.cjs");
const { XArticleSync } = require("../src/x-article-sync.cjs");
const credentials = { cookieHeader: "ct0=test; auth_token=test", csrfToken: "test" };

test("current account comes from the authenticated X session; ambiguous accounts are rejected", async () => {
  const signal = new AbortController().signal;
  let users = [{ user_id: "123", screen_name: "reader_user" }];
  const client = new XBookmarksClient(async (url, options) => {
    assert.equal(url, "https://x.com/i/api/1.1/account/multi/list.json");
    assert.equal(options.headers.cookie, credentials.cookieHeader); assert.equal(options.redirect, "error");
    return Response.json({ users });
  });
  assert.deepEqual(await client.account(credentials, signal), { id: "123", username: "reader_user" });
  users.push({ user_id: "456", screen_name: "other_user" });
  await assert.rejects(client.account(credentials, signal), { code: "X_ACCOUNT_UNAVAILABLE" });
  users = [{ user_id: "123", screen_name: "<script>" }];
  await assert.rejects(client.account(credentials, signal), { code: "X_ACCOUNT_UNAVAILABLE" });
});

test("opening settings can refresh the account while sync is paused and resets a changed account's cursor", async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "clip-x-account-")); t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let account = { id: "123", username: "first_user" }, offline = false;
  const options = { filename: path.join(folder, "sync.json"), library: {}, client: { login: async () => credentials, account: async () => { if (offline) throw new Error("offline"); return account; }, page: async () => { throw new Error("Paused account refresh must not read bookmarks"); } } };
  const sync = new XArticleSync(options); t.after(() => sync.close());
  await sync.refreshAccount();
  assert.equal(sync.status().username, "first_user"); assert.equal(sync.status().accountVerified, true); assert.equal(sync.status().enabled, false);
  for (const error of ["X_PARTIAL_IMPORT", "X_RATE_LIMITED", "X_NETWORK_ERROR"]) {
    sync.state.error = error; await sync.refreshAccount(); assert.equal(sync.status().error, error, "account verification must not hide bookmark sync errors");
  }
  Object.assign(sync.state, { backfillCursor: "first-account-cursor", pending: [{ id: "10", tweetId: "20" }], imported: ["30"], seen: ["20"], lastSuccessAt: 100 });
  account = { id: "456", username: "second_user" }; await sync.refreshAccount();
  assert.equal(sync.status().username, "second_user"); assert.equal(sync.state.backfillCursor, ""); assert.deepEqual(sync.state.pending, []); assert.deepEqual(sync.state.seen, []); assert.deepEqual(sync.state.imported, ["30"]);
  const reopened = new XArticleSync(options); t.after(() => reopened.close());
  assert.equal(reopened.status().username, "second_user"); assert.equal(reopened.status().accountVerified, false);
  offline = true; await reopened.refreshAccount(); assert.equal(reopened.status().accountVerified, false);
  assert.equal(reopened.status().username, "second_user", "last verified account stays available offline");
  assert.ok(!fs.readFileSync(options.filename, "utf8").includes("auth_token"));
});
