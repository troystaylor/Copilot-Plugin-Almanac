const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const s = require("./support");
const store = require("../src/lib/store");

beforeEach(s.reset);

const SITE = "https://pluginalmanac.com";
const TOKEN = "unsub-token-1";
const get = (query) => s.call("unsubscribe", s.makeRequest({ method: "GET", query }), s.makeContext());
const post = (query, body) => s.call("unsubscribe", s.makeRequest({ method: "POST", query, body }), s.makeContext());
const meta = (key) => store.getMeta(key);
const today = () => `erased-${new Date().toISOString().slice(0, 10)}`;
const member = (status = "confirmed", email = "jane@example.com") => s.addSubscriber(email, { status, unsubToken: TOKEN });

test("GET shows a confirmation page with buttons and changes nothing", async () => {
  const row = member();
  const before = s.table.get("s", row.rowKey);
  const res = await get({ e: row.rowKey, t: TOKEN });
  assert.equal(res.status, 200);
  assert.match(res.headers["Content-Type"], /text\/html/);
  assert.match(res.body, /<form method="post"><button type="submit"[^>]*>Unsubscribe<\/button><\/form>/);
  assert.match(res.body, /name="action" value="delete"/);
  assert.match(res.body, /jane@example\.com/);
  assert.deepEqual(s.table.get("s", row.rowKey), before, "a mail scanner opening the link must not unsubscribe anyone");
  assert.equal(await meta("erasedTotal"), null);
});

test("GET escapes the address it shows", async () => {
  const row = member("confirmed", "a<b>@example.com");
  const res = await get({ e: row.rowKey, t: TOKEN });
  assert.ok(!res.body.includes("a<b>@"));
  assert.ok(res.body.includes("a&lt;b&gt;@example.com"));
});

test("GET with a bad token or id goes to the problem page", async () => {
  const row = member();
  for (const query of [{ e: row.rowKey, t: "nope" }, { e: "f".repeat(32), t: TOKEN }, { e: "bad", t: TOKEN }, {}]) {
    const res = await get(query);
    assert.equal(res.status, 302);
    assert.equal(res.headers.Location, `${SITE}/subscription-problem/`);
  }
});

test("POST unsubscribes and redirects to /unsubscribed/", async () => {
  const row = member();
  const res = await post({ e: row.rowKey, t: TOKEN }, "");
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, `${SITE}/unsubscribed/`);
  const after = s.table.get("s", row.rowKey);
  assert.equal(after.status, "unsubscribed");
  assert.ok(Math.abs(Date.parse(after.unsubscribedAt) - Date.now()) < 10_000);
  assert.equal(after.email, "jane@example.com", "the row is kept on the do-not-email list");
});

test("POST on someone already unsubscribed keeps the original unsubscribe time", async () => {
  const row = s.addSubscriber("gone@example.com", { status: "unsubscribed", unsubToken: TOKEN, unsubscribedAt: "2026-01-01T00:00:00.000Z" });
  const res = await post({ e: row.rowKey, t: TOKEN }, "");
  assert.equal(res.headers.Location, `${SITE}/unsubscribed/`);
  assert.equal(s.table.get("s", row.rowKey).unsubscribedAt, "2026-01-01T00:00:00.000Z");
});

test("the one-click POST from a mail app unsubscribes and answers 200 'Unsubscribed.'", async () => {
  const row = member();
  const res = await post({ e: row.rowKey, t: TOKEN }, "List-Unsubscribe=One-Click");
  assert.equal(res.status, 200);
  assert.equal(res.body, "Unsubscribed.");
  assert.equal(s.table.get("s", row.rowKey).status, "unsubscribed");
});

test("POST with an invalid token is a 400 and changes nothing", async () => {
  const row = member();
  for (const query of [{ e: row.rowKey, t: "nope" }, { e: "f".repeat(32), t: TOKEN }, { e: "bad", t: TOKEN }]) {
    const res = await post(query, "action=delete");
    assert.equal(res.status, 400);
  }
  assert.equal(s.table.get("s", row.rowKey).status, "confirmed");
  assert.equal(await meta("erasedTotal"), null);
});

test("action=delete erases a confirmed subscriber's row and counts them", async () => {
  const row = member("confirmed");
  const res = await post({ e: row.rowKey, t: TOKEN }, "action=delete");
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, `${SITE}/deleted/`);
  assert.equal(s.table.get("s", row.rowKey), null);
  assert.equal(await meta("erasedTotal"), "1");
  assert.equal(await meta(today()), "1");
  assert.ok(!JSON.stringify(s.table.rows()).includes("jane@example.com"), "no address is left anywhere");
});

test("erasing someone who had already unsubscribed is counted too", async () => {
  const row = member("unsubscribed");
  await post({ e: row.rowKey, t: TOKEN }, "action=delete");
  assert.equal(s.table.get("s", row.rowKey), null);
  assert.equal(await meta("erasedTotal"), "1");
  assert.equal(await meta(today()), "1");
});

test("erasing a signup that was never confirmed is not counted", async () => {
  const row = member("pending");
  const res = await post({ e: row.rowKey, t: TOKEN }, "action=delete");
  assert.equal(res.headers.Location, `${SITE}/deleted/`);
  assert.equal(s.table.get("s", row.rowKey), null);
  assert.equal(await meta("erasedTotal"), null);
  assert.equal(await meta(today()), null);
});

test("erasures add up across people", async () => {
  for (const email of ["a@example.com", "b@example.com"]) {
    const row = member("confirmed", email);
    await post({ e: row.rowKey, t: TOKEN }, "action=delete");
  }
  assert.equal(await meta("erasedTotal"), "2");
  assert.equal(await meta(today()), "2");
});
