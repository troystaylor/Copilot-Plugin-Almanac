const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const s = require("./support");
const store = require("../src/lib/store");

beforeEach(s.reset);

const signup = (body, opts) => s.call("subscribe", s.makeRequest({ method: "POST", body, ...opts }), s.makeContext());
const rowFor = (email) => s.table.get("s", store.idFor(email));
const GENERIC = /If that address can be subscribed, a confirmation email is on its way/;

test("OPTIONS answers 204 with the CORS headers and nothing else", async () => {
  const res = await s.call("subscribe", s.makeRequest({ method: "OPTIONS" }), s.makeContext());
  assert.equal(res.status, 204);
  assert.equal(res.headers["Access-Control-Allow-Origin"], "https://pluginalmanac.com");
  assert.match(res.headers["Access-Control-Allow-Methods"], /POST/);
  assert.equal(s.network.sent.length, 0);
  assert.equal(s.table.rows().length, 0);
});

test("a body that is not JSON is a 400", async () => {
  const res = await s.call("subscribe", s.makeRequest({ method: "POST", body: "not json" }), s.makeContext());
  assert.equal(res.status, 400);
});

test("an invalid email is a 400 and sends nothing", async () => {
  for (const email of ["", "nope", "a@b", "a b@c.com", "<x>@c.com", undefined, 42, `${"a".repeat(250)}@x.com`]) {
    const res = await signup({ email });
    assert.equal(res.status, 400, `expected 400 for ${String(email).slice(0, 20)}`);
    assert.equal(res.jsonBody.ok, false);
  }
  assert.equal(s.network.sent.length, 0);
  assert.equal(s.table.rows().length, 0);
});

test("a filled honeypot gets the same answer as a real signup, and nothing is sent or stored", async () => {
  const res = await signup({ email: "bot@example.com", website: "http://spam.example" });
  assert.equal(res.status, 200);
  assert.equal(res.jsonBody.ok, true);
  assert.match(res.jsonBody.message, GENERIC);
  assert.equal(s.network.sent.length, 0);
  assert.equal(s.table.rows().length, 0, "not even a throttle counter");
});

test("a blank honeypot is ignored", async () => {
  const res = await signup({ email: "real@example.com", website: "   " });
  assert.equal(res.status, 200);
  assert.equal(s.network.sent.length, 1);
});

test("a valid signup stores a pending row with consent details and sends one confirmation email", async () => {
  const res = await signup({ email: "  Jane@Example.COM ", consent: "v1-2026-12" });
  assert.equal(res.status, 200);
  assert.deepEqual(res.jsonBody.ok, true);
  assert.match(res.jsonBody.message, GENERIC);

  const row = rowFor("jane@example.com");
  assert.equal(row.email, "jane@example.com", "stored trimmed and lower-case");
  assert.equal(row.status, "pending");
  assert.equal(row.consentVersion, "v1-2026-12");
  assert.ok(Math.abs(Date.parse(row.consentAt) - Date.now()) < 10_000);
  assert.ok(row.confirmToken && row.unsubToken && row.createdAt && row.lastConfirmationSentAt);

  assert.equal(s.network.sent.length, 1);
  const mail = s.network.sent[0];
  assert.equal(mail.to, "jane@example.com");
  const id = store.idFor("jane@example.com");
  assert.ok(mail.text.includes(`https://api.example.test/api/confirm?e=${id}&t=${row.confirmToken}`), "confirmation link carries the id and token");
  assert.ok(mail.html.includes(`/api/confirm?e=${id}&amp;t=${row.confirmToken}`) || mail.html.includes(`/api/confirm?e=${id}&t=${row.confirmToken}`));
});

test("consent defaults to 'unknown' and is cut to 40 characters", async () => {
  await signup({ email: "a@example.com" });
  assert.equal(rowFor("a@example.com").consentVersion, "unknown");
  await signup({ email: "b@example.com", consent: "x".repeat(100) });
  assert.equal(rowFor("b@example.com").consentVersion, "x".repeat(40));
});

test("the email is sent from MAIL_FROM with the contact address as Reply-To", async () => {
  await signup({ email: "jane@example.com" });
  const mail = s.network.sent[0];
  assert.equal(mail.from, "DoNotReply@mail.example.test");
  assert.deepEqual(mail.replyTo.map((r) => r.address), ["owner@example.test"]);
  assert.match(mail.subject, /Confirm/);
});

test("asking again inside the 10-minute cooldown sends nothing and keeps the same token", async () => {
  await signup({ email: "jane@example.com" });
  const first = rowFor("jane@example.com");
  const res = await signup({ email: "jane@example.com" });
  assert.equal(res.status, 200);
  assert.match(res.jsonBody.message, GENERIC);
  assert.equal(s.network.sent.length, 1);
  assert.equal(rowFor("jane@example.com").confirmToken, first.confirmToken);
});

test("after the cooldown a new confirmation goes out with a fresh confirm token and the same unsubscribe token", async () => {
  await signup({ email: "jane@example.com" });
  const first = rowFor("jane@example.com");
  s.addSubscriber("jane@example.com", { ...first, partitionKey: "s", lastConfirmationSentAt: s.isoAgo(0, 11 * 60 * 1000) });
  await signup({ email: "jane@example.com" });
  assert.equal(s.network.sent.length, 2);
  const again = rowFor("jane@example.com");
  assert.notEqual(again.confirmToken, first.confirmToken);
  assert.equal(again.unsubToken, first.unsubToken);
  assert.equal(again.createdAt, first.createdAt);
});

test("an address that is already confirmed gets the generic answer and no email", async () => {
  s.addSubscriber("jane@example.com", { status: "confirmed" });
  const before = rowFor("jane@example.com");
  const res = await signup({ email: "Jane@example.com" });
  assert.equal(res.status, 200);
  assert.match(res.jsonBody.message, GENERIC);
  assert.equal(s.network.sent.length, 0);
  assert.deepEqual(rowFor("jane@example.com"), before);
});

test("a visitor is limited per hour: 429 after the allowed number of requests", async () => {
  const limit = Number(process.env.HOURLY_REQUESTS_PER_IP);
  for (let i = 0; i < limit; i++) assert.equal((await signup({ email: `u${i}@example.com` })).status, 200);
  const res = await signup({ email: "one-too-many@example.com" });
  assert.equal(res.status, 429);
  assert.equal(res.jsonBody.ok, false);
  assert.equal(s.network.sent.length, limit);
  assert.equal(rowFor("one-too-many@example.com"), null);
  // A different visitor is unaffected.
  assert.equal((await signup({ email: "other@example.com" }, { ip: "198.51.100.1" })).status, 200);
});

test("the daily confirmation cap answers 503 and sends nothing more", async () => {
  process.env.DAILY_CONFIRMATION_CAP = "2";
  assert.equal((await signup({ email: "a@example.com" }, { ip: "10.0.0.1" })).status, 200);
  assert.equal((await signup({ email: "b@example.com" }, { ip: "10.0.0.2" })).status, 200);
  const context = s.makeContext();
  const res = await s.call("subscribe", s.makeRequest({ method: "POST", body: { email: "c@example.com" }, ip: "10.0.0.3" }), context);
  assert.equal(res.status, 503);
  assert.equal(s.network.sent.length, 2);
  assert.equal(rowFor("c@example.com"), null);
  assert.equal(context.messages.warn.length, 1);
});

test("a failed email send is logged once as an error naming the cause, and the visitor gets a plain 500 that keeps their address out of the log", async () => {
  s.network.failFor.add("jane@example.com");
  const context = s.makeContext();
  const res = await s.call("subscribe", s.makeRequest({ method: "POST", body: { email: "jane@example.com" }, ip: "10.0.0.9" }), context);
  assert.equal(res.status, 500);
  assert.equal(res.jsonBody.ok, false);
  assert.match(res.jsonBody.message, /Something went wrong on our side.*email \S+@\S+ and I'll sort it out/);
  assert.equal(context.messages.error.length, 1);
  assert.match(context.messages.error[0], /^Signup failed\. Email send failed: 500/);
  assert.ok(!context.messages.error[0].includes("jane@example.com"));
  assert.equal(res.headers["Access-Control-Allow-Origin"] !== undefined, true, "the form can read the answer");
});
