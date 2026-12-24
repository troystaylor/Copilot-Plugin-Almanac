const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const s = require("./support");
const store = require("../src/lib/store");

beforeEach(s.reset);

const OWNER = "owner@example.test";
const runTimer = (context = s.makeContext()) => s.call("weeklyDigest", {}, context).then(() => context);
const sendWeeklyEndpoint = (query, context = s.makeContext()) => s.call("sendWeekly", s.makeRequest({ method: "POST", query }), context);
const digestMail = () => s.network.sent.filter((m) => m.to !== OWNER);
const ownerMail = () => s.sentTo(OWNER);

function seed() {
  const a = s.addSubscriber("a@example.com", { status: "confirmed" });
  const b = s.addSubscriber("b@example.com", { status: "confirmed" });
  s.addSubscriber("pending@example.com", { status: "pending" });
  s.addSubscriber("left@example.com", { status: "unsubscribed" });
  return { a, b };
}

test("the digest goes to each confirmed subscriber only, each with their own unsubscribe link and the one-click headers", async () => {
  const { a, b } = seed();
  s.network.changeLog = s.busyChangeLog();
  const context = await runTimer();

  assert.deepEqual(digestMail().map((m) => m.to).sort(), ["a@example.com", "b@example.com"]);
  for (const sub of [a, b]) {
    const [mail] = s.sentTo(sub.email);
    const url = `https://api.example.test/api/unsubscribe?e=${sub.rowKey}&t=${sub.unsubToken}`;
    assert.ok(mail.text.includes(url), "text body has the subscriber's own link");
    assert.ok(mail.html.includes(url.replace("&", "&amp;")), "the HTML footer links to it too");
    assert.equal(mail.headers["List-Unsubscribe"], `<${url}>, <mailto:${OWNER}?subject=Unsubscribe>`);
    assert.equal(mail.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    assert.equal(mail.from, "DoNotReply@mail.example.test");
    assert.match(mail.subject, /^Copilot Plugin Almanac weekly: 1 new/);
    assert.match(mail.text, /fresh-plugin/);
    assert.deepEqual(mail.replyTo.map((r) => r.address), [OWNER]);
  }
  assert.ok(!s.sentTo("a@example.com")[0].text.includes(b.unsubToken));
  assert.equal(await store.getMeta("weeklyLastSent"), s.isoDay(0));
  assert.match(context.messages.log.join("\n"), /2 sent, 0 failed/);
  assert.equal(context.messages.error.length, 0);
});

test("a week with only quiet republished updates sends no digest", async () => {
  seed();
  s.network.changeLog = s.quietChangeLog();
  const context = await runTimer();
  assert.equal(digestMail().length, 0);
  assert.equal(await store.getMeta("weeklyLastSent"), null);
  assert.match(context.messages.log.join("\n"), /nothing changed/);
});

test("a missing change log (404) is treated as an empty week", async () => {
  seed();
  s.network.changeLogStatus = 404;
  await runTimer();
  assert.equal(digestMail().length, 0);
  assert.equal(ownerMail().length, 1);
});

test("the digest is not sent twice on the same day", async () => {
  seed();
  s.network.changeLog = s.busyChangeLog();
  await runTimer();
  assert.equal(digestMail().length, 2);
  const context = await runTimer();
  assert.equal(digestMail().length, 2, "no second digest");
  assert.match(context.messages.log.join("\n"), /already sent today/);
});

test("force=1 on the ops endpoint sends again the same day", async () => {
  seed();
  s.network.changeLog = s.busyChangeLog();
  await runTimer();
  const res = await sendWeeklyEndpoint({ force: "1" });
  assert.equal(res.jsonBody.sent, 2);
  assert.equal(digestMail().length, 4);
});

test("a failure for one subscriber is logged with context.error and the others still get the digest", async () => {
  seed();
  s.network.changeLog = s.busyChangeLog();
  s.network.failFor.add("a@example.com");
  const context = await runTimer();
  assert.deepEqual(digestMail().map((m) => m.to), ["b@example.com"]);
  assert.equal(context.messages.error.length, 1);
  assert.match(context.messages.error[0], /could not send to one subscriber.*500/);
  assert.ok(!context.messages.error[0].includes("a@example.com"), "the address is not logged");
  assert.match(context.messages.log.join("\n"), /1 sent, 1 failed/);
  assert.equal(await store.getMeta("weeklyLastSent"), s.isoDay(0), "someone got it, so today counts as sent");
});

test("when every send fails the day is not marked as sent", async () => {
  s.addSubscriber("a@example.com");
  s.network.changeLog = s.busyChangeLog();
  s.network.failFor.add("a@example.com");
  await runTimer();
  assert.equal(await store.getMeta("weeklyLastSent"), null);
});

test("the owner report is emailed to the contact address after the digest", async () => {
  seed();
  s.network.changeLog = s.busyChangeLog();
  await runTimer();
  assert.equal(ownerMail().length, 1);
  assert.equal(s.network.sent.at(-1).to, OWNER, "report follows the digest");
  const report = ownerMail()[0];
  assert.match(report.subject, /^Almanac subscribers: 2 subscribed/);
  assert.doesNotMatch(report.text + report.html, /[ab]@example\.com/, "no addresses are emailed");
  assert.equal(report.headers, null, "no unsubscribe headers on the owner's own report");
});

test("the owner report goes out even when there was nothing to send to subscribers", async () => {
  seed();
  s.network.changeLog = s.quietChangeLog();
  await runTimer();
  assert.equal(digestMail().length, 0);
  assert.equal(ownerMail().length, 1);
});

test("the owner report still goes out when the change log cannot be read", async () => {
  seed();
  s.network.changeLogStatus = 500;
  await assert.rejects(runTimer(), /Could not read the change log: 500/);
  assert.equal(ownerMail().length, 1);
});

test("a failing owner report is logged with context.error and does not throw", async () => {
  seed();
  s.network.changeLog = s.busyChangeLog();
  s.network.failFor.add(OWNER);
  const context = await runTimer();
  assert.equal(digestMail().length, 2, "subscribers still got their digest");
  assert.equal(context.messages.error.length, 1);
  assert.match(context.messages.error[0], /^The Sunday subscriber report to the owner could not be sent\. Email send failed: 500/);
});

test("send-weekly with ?to= sends only to that address, with a placeholder unsubscribe link, and records nothing", async () => {
  seed();
  s.network.changeLog = s.busyChangeLog();
  const before = s.table.rows();
  const res = await sendWeeklyEndpoint({ to: "tester@example.com" });
  assert.equal(res.status, 200);
  assert.equal(res.jsonBody.sent, 1);
  assert.deepEqual(s.network.sent.map((m) => m.to), ["tester@example.com"]);
  assert.ok(s.network.sent[0].headers["List-Unsubscribe"].includes(`e=${"0".repeat(32)}&t=test`));
  assert.equal(await store.getMeta("weeklyLastSent"), null);
  assert.deepEqual(s.table.rows(), before, "no rows changed");
  // And it can be repeated: a test send never counts as the weekly send.
  await sendWeeklyEndpoint({ to: "tester@example.com" });
  assert.equal(s.network.sent.length, 2);
});

test("send-weekly with ?to= for a confirmed subscriber uses their real unsubscribe token", async () => {
  const { a } = seed();
  s.network.changeLog = s.busyChangeLog();
  await sendWeeklyEndpoint({ to: "a@example.com" });
  assert.equal(s.network.sent.length, 1);
  assert.ok(s.network.sent[0].text.includes(`/api/unsubscribe?e=${a.rowKey}&t=${a.unsubToken}`));
  assert.equal(await store.getMeta("weeklyLastSent"), null);
});

test("send-weekly with ?to= for a pending or unsubscribed address does not leak a real token", async () => {
  seed();
  s.network.changeLog = s.busyChangeLog();
  await sendWeeklyEndpoint({ to: "pending@example.com" });
  assert.ok(s.network.sent[0].text.includes(`e=${"0".repeat(32)}&t=test`));
});

test("send-weekly honours ?days= to widen the window", async () => {
  s.addSubscriber("a@example.com");
  s.network.changeLog = [{ date: s.isoDay(-20), added: [s.plugin("older")], updated: [], removed: [] }];
  assert.equal((await sendWeeklyEndpoint({})).jsonBody.sent, 0);
  const res = await sendWeeklyEndpoint({ days: "30" });
  assert.equal(res.jsonBody.sent, 1);
  assert.match(s.network.sent[0].text, /older/);
});

test("send-report emails the owner and returns the counts", async () => {
  s.addSubscriber("a@example.com", { status: "confirmed", confirmedAt: s.isoAgo(1) });
  s.addSubscriber("b@example.com", { status: "confirmed", confirmedAt: s.isoAgo(30) });
  s.addSubscriber("p@example.com", { status: "pending" });
  s.addSubscriber("l@example.com", { status: "unsubscribed", unsubscribedAt: s.isoAgo(2) });
  const res = await s.call("sendReport", s.makeRequest({ method: "POST" }), s.makeContext());
  assert.equal(res.status, 200);
  assert.deepEqual(res.jsonBody, { subscribed: 2, pending: 1, unsubscribed: 1, joined: 1, left: 1, erased: 0 });
  assert.equal(ownerMail().length, 1);
  assert.equal(s.network.sent.length, 1);
});

test("nothing outside the fake network was contacted", () => {
  assert.deepEqual(s.network.unexpected, []);
});
