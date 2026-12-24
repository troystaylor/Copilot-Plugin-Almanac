const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const s = require("./support");
const store = require("../src/lib/store");
const { sendOwnerReport } = require("../src/lib/owner-report");
const mail = require("../src/lib/mail");

beforeEach(s.reset);

const DAY = 86_400_000;
const erasedKey = (daysAgo) => `erased-${new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10)}`;
const runHousekeeping = (context = s.makeContext()) => s.call("housekeeping", {}, context).then(() => context);
const counter = (key, ts) => s.table.put({ partitionKey: "t", rowKey: key, count: 1 }, ts);

test("the store talks to the 'subscribers' table of the configured storage account", async () => {
  await store.getSubscriber("0".repeat(32));
  assert.equal(s.table.created.length, 1);
  assert.equal(s.table.created[0].url, "https://teststorage.table.core.windows.net");
  assert.equal(s.table.created[0].tableName, "subscribers");
});

test("housekeeping purges unconfirmed signups older than 30 days and throttle counters older than 2 days", async () => {
  s.addSubscriber("stale@example.com", { status: "pending" });
  s.table.setTimestamp("s", store.idFor("stale@example.com"), s.isoAgo(31));
  s.addSubscriber("recent@example.com", { status: "pending" });
  s.table.setTimestamp("s", store.idFor("recent@example.com"), s.isoAgo(29));
  counter("ip-old-2026-01-01T00", s.isoAgo(3));
  counter("confirm-old", s.isoAgo(2, 60_000));
  counter("ip-new-2026-01-01T00", s.isoAgo(1));

  const context = await runHousekeeping();
  assert.equal(s.table.get("s", store.idFor("stale@example.com")), null);
  assert.ok(s.table.get("s", store.idFor("recent@example.com")));
  assert.equal(s.table.get("t", "ip-old-2026-01-01T00"), null);
  assert.equal(s.table.get("t", "confirm-old"), null);
  assert.ok(s.table.get("t", "ip-new-2026-01-01T00"));
  assert.match(context.messages.log[0], /removed 1 unconfirmed signups and 2 counters/);
});

test("housekeeping keeps confirmed and unsubscribed rows however old, and meta rows", async () => {
  for (const [email, status] of [["c@example.com", "confirmed"], ["u@example.com", "unsubscribed"]]) {
    s.addSubscriber(email, { status });
    s.table.setTimestamp("s", store.idFor(email), s.isoAgo(400));
  }
  await store.setMeta("weeklyLastSent", "2026-01-01");
  await store.setMeta("erasedTotal", "5");
  for (const row of s.table.inPartition("m")) s.table.setTimestamp("m", row.rowKey, s.isoAgo(400));

  const context = await runHousekeeping();
  assert.equal(s.table.inPartition("s").length, 2);
  assert.equal(await store.getMeta("weeklyLastSent"), "2026-01-01");
  assert.equal(await store.getMeta("erasedTotal"), "5");
  assert.match(context.messages.log[0], /removed 0 unconfirmed signups and 0 counters/);
});

test("erasedCounts adds up the last 7 daily keys and the running total", async () => {
  await store.setMeta("erasedTotal", "9");
  await store.setMeta(erasedKey(0), "2");
  await store.setMeta(erasedKey(6), "3");
  await store.setMeta(erasedKey(7), "100");
  assert.deepEqual(await store.erasedCounts(new Date(), 7), { total: 9, recent: 5 });
  assert.deepEqual(await store.erasedCounts(new Date(), 8), { total: 9, recent: 105 });
});

test("the owner report counts erased subscribers as unsubscribed, with erasures this week as 'left'", async () => {
  s.addSubscriber("a@example.com", { status: "confirmed", confirmedAt: s.isoAgo(30) });
  s.addSubscriber("l@example.com", { status: "unsubscribed", unsubscribedAt: s.isoAgo(30) });
  s.addSubscriber("p@example.com", { status: "pending" });
  await store.setMeta("erasedTotal", "4");
  await store.setMeta(erasedKey(0), "1");
  await store.setMeta(erasedKey(5), "2");
  await store.setMeta(erasedKey(9), "1");

  const result = await sendOwnerReport(s.makeContext(), mail);
  assert.deepEqual(result, { subscribed: 1, pending: 1, unsubscribed: 5, joined: 0, left: 3, erased: 4 });
  const [report] = s.sentTo("owner@example.test");
  assert.match(report.text, /5 unsubscribed in all \(4 erased their address\)/);
  assert.match(report.text, /Unsubscribed this week: 3/);
  assert.doesNotMatch(report.text + report.html, /[al]@example\.com/);
});
