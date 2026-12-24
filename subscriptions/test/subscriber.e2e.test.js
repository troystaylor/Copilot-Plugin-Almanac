const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const s = require("./support");
const store = require("../src/lib/store");

beforeEach(s.reset);

const ops = (method, query) => s.call("subscriber", s.makeRequest({ method, query }), s.makeContext());

test("the ops endpoint needs the function key", () => {
  assert.equal(s.registered("subscriber").authLevel, "function");
  assert.equal(s.registered("sendWeekly").authLevel, "function");
  assert.equal(s.registered("sendReport").authLevel, "function");
});

test("GET without an email is a 400", async () => {
  for (const query of [{}, { email: "   " }]) {
    const res = await ops("GET", query);
    assert.equal(res.status, 400);
    assert.match(res.jsonBody.error, /email/);
  }
  assert.equal((await ops("DELETE", {})).status, 400);
});

test("GET reports whether the address exists and its status, whatever the capitalisation", async () => {
  s.addSubscriber("jane@example.com", { status: "confirmed", confirmedAt: "2026-12-01T00:00:00.000Z", createdAt: "2026-11-30T00:00:00.000Z", plugins: '["id-alpha"]' });
  const res = await ops("GET", { email: "  JANE@Example.com " });
  assert.equal(res.status, 200);
  const none = { createdAt: null, consentVersion: null, consentAt: null, confirmedAt: null, unsubscribedAt: null, preferencesChangedAt: null };
  assert.deepEqual(res.jsonBody, { exists: true, status: "confirmed", ...none, createdAt: "2026-11-30T00:00:00.000Z", confirmedAt: "2026-12-01T00:00:00.000Z", plugins: ["id-alpha"] });

  s.addSubscriber("gone@example.com", { status: "unsubscribed", unsubscribedAt: "2026-12-02T00:00:00.000Z", confirmedAt: undefined });
  assert.equal((await ops("GET", { email: "gone@example.com" })).jsonBody.unsubscribedAt, "2026-12-02T00:00:00.000Z");

  assert.deepEqual((await ops("GET", { email: "nobody@example.com" })).jsonBody, { exists: false, status: null, ...none, plugins: [] });
});

test("DELETE erases the row and reports it was counted as an unsubscribe for a confirmed subscriber", async () => {
  s.addSubscriber("jane@example.com", { status: "confirmed" });
  const res = await ops("DELETE", { email: "jane@example.com" });
  assert.equal(res.status, 200);
  assert.deepEqual(res.jsonBody, { erased: true, countedAsUnsubscribed: true });
  assert.equal(s.table.get("s", store.idFor("jane@example.com")), null);
  assert.equal(await store.getMeta("erasedTotal"), "1");
});

test("DELETE of a pending signup erases it without counting, and of an unknown address erases nothing", async () => {
  s.addSubscriber("p@example.com", { status: "pending" });
  assert.deepEqual((await ops("DELETE", { email: "p@example.com" })).jsonBody, { erased: true, countedAsUnsubscribed: false });
  assert.deepEqual((await ops("DELETE", { email: "nobody@example.com" })).jsonBody, { erased: false, countedAsUnsubscribed: false });
  assert.equal(await store.getMeta("erasedTotal"), null);
});
