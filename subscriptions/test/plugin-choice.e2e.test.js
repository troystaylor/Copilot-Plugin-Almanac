// Choosing plugins for the weekly email, and the limits that stop the signup form being used to flood an inbox.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const s = require("./support");
const store = require("../src/lib/store");
const { visitorKey } = require("../src/lib/http");

beforeEach(s.reset);

let visitor = 0;
/** Each call comes from a new IP address, so only the per-address limits apply. */
const signup = (body) => s.call("subscribe", s.makeRequest({ method: "POST", body, ip: `198.51.100.${++visitor}` }), s.makeContext());
const rowFor = (email) => s.table.get("s", store.idFor(email));
const age = (email) => s.table.put({ ...rowFor(email), lastConfirmationSentAt: s.isoAgo(0, 11 * 60_000) });
const preferences = (row, { method = "GET", query = {}, form } = {}) =>
  s.call("preferences", s.makeRequest({ method, query: { e: row.rowKey, t: row.unsubToken, ...query }, body: form && new URLSearchParams(form).toString() }), s.makeContext());
const ticked = (html) => [...html.matchAll(/value="([^"]+)" checked>/g)].map((m) => m[1]).filter((v) => v.startsWith("id-"));

test("the throttle keys on the address the platform appended, not on what the caller put first", () => {
  const key = (forwarded) => visitorKey(s.makeRequest({ ip: forwarded }));
  assert.equal(key("1.1.1.1, 203.0.113.7:5123"), key("203.0.113.7"));
  assert.equal(key("9.9.9.9, 203.0.113.7, 10.0.0.4"), key("203.0.113.7"), "private hops are skipped");
  assert.equal(key("[2001:db8::1]:443"), key("2001:db8::1"));
  assert.notEqual(key("203.0.113.7, 198.51.100.1"), key("203.0.113.7"));
});

test("one address gets only a few emails a day, however many places ask, and the answer doesn't change", async () => {
  const answers = [];
  for (let i = 0; i < 5; i++) {
    answers.push(await signup({ email: "target@example.com" }));
    age("target@example.com");
  }
  assert.equal(s.sentTo("target@example.com").length, 3);
  assert.ok(answers.every((r) => r.status === 200 && r.jsonBody.message === answers[0].jsonBody.message));
});

test("a signup stores the chosen plugin IDs, ignores unknown ones and names them in the email", async () => {
  await signup({ email: "a@example.com", plugins: ["id-beta", "nope", "id-beta", "id-old", 7] });
  assert.equal(rowFor("a@example.com").plugins, '["id-beta"]');
  assert.match(s.sentTo("a@example.com")[0].text, /the plugin you chose: Beta, plus every brand-new plugin/);
});

test("a choice with no live plugin in it, or too long, is refused", async () => {
  for (const plugins of [["nope"], ["id-old"], Array.from({ length: 51 }, (_, i) => `id-${i}`)]) {
    assert.equal((await signup({ email: "a@example.com", plugins })).status, 400);
  }
  assert.equal(s.network.sent.length, 0);
});

test("asking again before confirming keeps both choices; asking for everything clears them", async () => {
  await signup({ email: "a@example.com", plugins: ["id-alpha"] });
  await signup({ email: "a@example.com", plugins: ["id-beta"] });
  assert.equal(rowFor("a@example.com").plugins, '["id-alpha","id-beta"]');
  await signup({ email: "a@example.com" });
  assert.equal(rowFor("a@example.com").plugins, "");
  assert.equal(s.network.sent.length, 1);
});

test("a subscriber who signs up again changes nothing until they approve it from their email", async () => {
  const row = s.addSubscriber("a@example.com", { plugins: '["id-alpha"]' });
  await signup({ email: "a@example.com", plugins: ["id-beta"] });
  assert.equal(rowFor("a@example.com").plugins, '["id-alpha"]');

  const [mail] = s.sentTo("a@example.com");
  const link = new URL(/https:\/\/api\.example\.test\/api\/preferences\?\S+/.exec(mail.text)[0]);
  const shown = await preferences(row, { query: Object.fromEntries(link.searchParams) });
  assert.deepEqual(ticked(shown.body).sort(), ["id-alpha", "id-beta"]);
  assert.equal(rowFor("a@example.com").plugins, '["id-alpha"]', "opening the page saves nothing");

  await preferences(row, { method: "POST", form: [["mode", "picked"], ["plugin", "id-alpha"], ["plugin", "id-beta"]] });
  assert.equal(rowFor("a@example.com").plugins, '["id-alpha","id-beta"]');
});

test("no change email when a subscriber asks for what they already get", async () => {
  s.addSubscriber("all@example.com");
  s.addSubscriber("some@example.com", { plugins: '["id-alpha"]' });
  await signup({ email: "all@example.com" });
  await signup({ email: "some@example.com", plugins: ["id-alpha"] });
  assert.equal(s.network.sent.length, 0);
});

test("preferences needs the subscriber's own link and a confirmed address", async () => {
  const row = s.addSubscriber("a@example.com");
  assert.match((await preferences(row, { query: { t: "wrong" } })).headers.Location, /subscription-problem/);
  assert.equal((await preferences(row, { method: "POST", query: { t: "wrong" }, form: [["mode", "picked"], ["plugin", "id-alpha"]] })).status, 400);
  assert.equal(rowFor("a@example.com").plugins, undefined);

  const gone = s.addSubscriber("left@example.com", { status: "unsubscribed" });
  assert.match((await preferences(gone)).body, /isn't subscribed/);
});

test("preferences keeps a chosen plugin that left the catalog, won't add one, and needs at least one when picking", async () => {
  const row = s.addSubscriber("a@example.com", { plugins: '["id-old"]' });
  await preferences(row, { method: "POST", form: [["mode", "picked"], ["plugin", "id-old"], ["plugin", "id-alpha"]] });
  assert.equal(rowFor("a@example.com").plugins, '["id-old","id-alpha"]');

  const empty = await preferences(row, { method: "POST", form: [["mode", "picked"]] });
  assert.match(empty.body, /Tick at least one plugin/);
  assert.equal(rowFor("a@example.com").plugins, '["id-old","id-alpha"]');

  await preferences(row, { method: "POST", form: [["mode", "all"], ["plugin", "id-alpha"]] });
  assert.equal(rowFor("a@example.com").plugins, "");

  const other = s.addSubscriber("b@example.com");
  await preferences(other, { method: "POST", form: [["mode", "picked"], ["plugin", "id-old"], ["plugin", "id-beta"]] });
  assert.equal(rowFor("b@example.com").plugins, '["id-beta"]');
});

const entry = (slug) => s.plugin(slug, { reasons: ["1 skill added"] });
const weekly = () => s.call("weeklyDigest", {}, s.makeContext());

test("a follower gets their plugins' changes and every new plugin; everyone else gets everything", async () => {
  const follower = s.addSubscriber("some@example.com", { plugins: '["id-alpha"]' });
  s.addSubscriber("all@example.com");
  s.network.changeLog = [{ date: s.isoDay(0), added: [entry("delta")], updated: [entry("alpha"), entry("beta")], removed: [] }];
  await weekly();

  const [mine] = s.sentTo("some@example.com");
  assert.match(mine.text, /alpha/);
  assert.match(mine.text, /delta/);
  assert.doesNotMatch(mine.text, /beta/);
  assert.doesNotMatch(mine.text, /None of the/);
  assert.ok(mine.text.includes(`/api/preferences?e=${follower.rowKey}&t=${follower.unsubToken}`));
  assert.match(s.sentTo("all@example.com")[0].text, /beta/);
});

test("a follower whose plugins didn't change gets a short note, even when nothing changed at all", async () => {
  s.addSubscriber("some@example.com", { plugins: '["id-alpha"]' });
  s.addSubscriber("all@example.com");
  s.network.changeLog = [];
  await weekly();

  assert.match(s.sentTo("some@example.com")[0].text, /The plugin you follow didn't change this week/);
  assert.match(s.sentTo("some@example.com")[0].subject, /no changes to your plugins/);
  assert.equal(s.sentTo("all@example.com").length, 0);
});
