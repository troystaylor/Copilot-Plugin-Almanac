const { test } = require("node:test");
const assert = require("node:assert/strict");
const { aggregate, hasChanges } = require("../src/lib/digest");
const { summarize, render } = require("../src/lib/owner-report");
const store = require("../src/lib/store");

const item = (slug, extra = {}) => ({ slug, name: slug, publisher: "p", ...extra });
const day = (date, extra) => ({ date, added: [], updated: [], removed: [], ...extra });
const NOW = new Date("2026-12-27T14:00:00Z");

test("a week holds only the last seven days", () => {
  const log = [day("2026-12-19", { added: [item("old")] }), day("2026-12-21", { added: [item("new")] })];
  assert.deepEqual(aggregate(log, NOW).added.map((p) => p.slug), ["new"]);
});

test("plugins that were only republished are not news for subscribers", () => {
  const log = [day("2026-12-22", { updated: [item("quiet", { reasons: ["republished, no change to version, skills or server (updated 12/21/2026 to 12/22/2026)"] })] })];
  assert.equal(hasChanges(aggregate(log, NOW)), false);
});

test("a republish is dropped but a real reason from another day is kept", () => {
  const log = [
    day("2026-12-22", { updated: [item("a", { reasons: ["republished"] })] }),
    day("2026-12-23", { updated: [item("a", { reasons: ["version 1.0.0 to 1.1.0"] })] }),
  ];
  assert.deepEqual(aggregate(log, NOW).updated[0].reasons, ["version 1.0.0 to 1.1.0"]);
});

test("a plugin new this week stays new, and one added and removed in the week is left out", () => {
  const log = [
    day("2026-12-22", { added: [item("fresh"), item("blip")] }),
    day("2026-12-23", { updated: [item("fresh", { reasons: ["1 skill added"] })], removed: [item("blip")] }),
  ];
  const week = aggregate(log, NOW);
  assert.deepEqual(week.added.map((p) => p.slug), ["fresh"]);
  assert.equal(week.updated.length, 0);
  assert.equal(week.removed.length, 0);
});

test("the owner's report counts erased subscribers as unsubscribed, without any address", () => {
  const rows = [
    { email: "b@x.com", status: "confirmed", confirmedAt: "2026-12-25T10:00:00Z" },
    { email: "a@x.com", status: "confirmed", confirmedAt: "2026-12-01T10:00:00Z" },
    { email: "c@x.com", status: "unsubscribed", unsubscribedAt: "2026-12-26T10:00:00Z" },
    { email: "d@x.com", status: "pending" },
  ];
  const s = summarize(rows, NOW, 7, { total: 3, recent: 2 });
  assert.equal(s.confirmed.length, 2);
  assert.equal(s.pending, 1);
  assert.equal(s.unsubscribed, 4, "one unsubscribed row plus three erased");
  assert.deepEqual(s.joined.map((r) => r.email), ["b@x.com"]);
  const { subject, text, html } = render(s, NOW);
  assert.equal(subject, "Almanac subscribers: 2 subscribed, 1 new");
  assert.match(text, /4 unsubscribed in all \(3 erased their address\)/);
  assert.match(text, /Unsubscribed this week \(3\)/);
  assert.match(text, /2 more erased their address/);
  assert.ok(html.includes("a@x.com"));
});

test("subscriber addresses are escaped in the owner's report", () => {
  const rows = [{ email: "<img src=x>@x.com", status: "confirmed", confirmedAt: "2026-12-01T00:00:00Z" }];
  assert.ok(!render(summarize(rows, NOW), NOW).html.includes("<img src=x>"));
});

test("one person is one row whatever the capitalisation or spacing of their address", () => {
  assert.equal(store.idFor("Foo@Example.com"), store.idFor("  foo@example.com "));
  assert.notEqual(store.idFor("foo@example.com"), store.idFor("bar@example.com"));
  assert.match(store.idFor("foo@example.com"), /^[0-9a-f]{32}$/);
});

test("tokens match only when identical", () => {
  const t = store.token();
  assert.equal(store.sameToken(t, t), true);
  assert.equal(store.sameToken(t, `${t}x`), false);
  assert.equal(store.sameToken(t, ""), false);
  assert.equal(store.sameToken(undefined, undefined), false, "a missing token never matches");
});
