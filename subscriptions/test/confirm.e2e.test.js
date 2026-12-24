const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const s = require("./support");
const store = require("../src/lib/store");

beforeEach(s.reset);

const SITE = "https://pluginalmanac.com";
/** Opening the link shows a button; pressing it posts to the same address. */
const confirm = (query, method = "POST") => s.call("confirm", s.makeRequest({ method, query }), s.makeContext());
const pending = (email = "jane@example.com", extra = {}) =>
  s.addSubscriber(email, { status: "pending", confirmToken: "tok-123", lastConfirmationSentAt: s.isoAgo(0, 60_000), confirmedAt: undefined, ...extra });

test("opening the link confirms nothing; it shows the address, the choice and a Confirm button", async () => {
  const row = pending("jane@example.com", { plugins: '["id-gamma"]' });
  const res = await confirm({ e: row.rowKey, t: "tok-123" }, "GET");
  assert.equal(res.status, 200);
  assert.match(res.body, /<form method="post">/);
  assert.match(res.body, /jane@example\.com/);
  assert.ok(res.body.includes("Gamma &amp; &lt;Co&gt;"), "plugin names are escaped");
  assert.equal(s.table.get("s", row.rowKey).status, "pending");
});

test("a valid link confirms the subscriber, clears the token and goes to /subscribed/", async () => {
  const row = pending();
  const res = await confirm({ e: row.rowKey, t: "tok-123" });
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, `${SITE}/subscribed/`);
  const after = s.table.get("s", row.rowKey);
  assert.equal(after.status, "confirmed");
  assert.equal(after.confirmToken, "");
  assert.ok(Math.abs(Date.parse(after.confirmedAt) - Date.now()) < 10_000);
  assert.equal(after.email, "jane@example.com", "other fields survive the merge");
  assert.equal(after.unsubToken, row.unsubToken);
});

test("the confirmation link from a real signup email works end to end", async () => {
  await s.call("subscribe", s.makeRequest({ method: "POST", body: { email: "e2e@example.com" } }), s.makeContext());
  const link = /(https:\/\/api\.example\.test\/api\/confirm\?e=([0-9a-f]{32})&t=([\w-]+))/.exec(s.network.sent[0].text);
  assert.ok(link, "the email has a confirm link");
  const res = await confirm({ e: link[2], t: link[3] });
  assert.equal(res.headers.Location, `${SITE}/subscribed/`);
  assert.equal(s.table.get("s", store.idFor("e2e@example.com")).status, "confirmed");
});

test("a wrong token goes to the problem page and changes nothing", async () => {
  const row = pending();
  const res = await confirm({ e: row.rowKey, t: "wrong" });
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, `${SITE}/subscription-problem/`);
  assert.equal(s.table.get("s", row.rowKey).status, "pending");
});

test("a missing token, an unknown id and a malformed id all go to the problem page", async () => {
  const row = pending();
  const unknown = "f".repeat(32);
  for (const query of [{ e: row.rowKey }, { e: unknown, t: "tok-123" }, { e: "not-an-id", t: "tok-123" }, { e: row.rowKey.toUpperCase(), t: "tok-123" }, {}]) {
    const res = await confirm(query);
    assert.equal(res.headers.Location, `${SITE}/subscription-problem/`, JSON.stringify(query));
  }
  assert.equal(s.table.get("s", row.rowKey).status, "pending");
});

test("a link older than 7 days has expired", async () => {
  const row = pending("old@example.com", { lastConfirmationSentAt: s.isoAgo(7, 60_000) });
  const res = await confirm({ e: row.rowKey, t: "tok-123" });
  assert.equal(res.headers.Location, `${SITE}/subscription-problem/`);
  assert.equal(s.table.get("s", row.rowKey).status, "pending");
});

test("a link just inside 7 days still works", async () => {
  const row = pending("edge@example.com", { lastConfirmationSentAt: s.isoAgo(6, 23 * 3_600_000) });
  const res = await confirm({ e: row.rowKey, t: "tok-123" });
  assert.equal(res.headers.Location, `${SITE}/subscribed/`);
});

test("once confirmed the token is cleared, so the same link a second time is a problem", async () => {
  const row = pending();
  await confirm({ e: row.rowKey, t: "tok-123" });
  const again = await confirm({ e: row.rowKey, t: "tok-123" });
  assert.equal(again.headers.Location, `${SITE}/subscription-problem/`);
});

test("an already confirmed subscriber who still holds a matching token is sent to /subscribed/ without changes", async () => {
  const row = s.addSubscriber("done@example.com", { status: "confirmed", confirmToken: "tok-123", confirmedAt: "2026-01-01T00:00:00.000Z", lastConfirmationSentAt: s.isoAgo(30) });
  const res = await confirm({ e: row.rowKey, t: "tok-123" });
  assert.equal(res.headers.Location, `${SITE}/subscribed/`);
  assert.equal(s.table.get("s", row.rowKey).confirmedAt, "2026-01-01T00:00:00.000Z");
});
