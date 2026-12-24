const { app } = require("@azure/functions");
const config = require("../lib/config");
const store = require("../lib/store");
const mail = require("../lib/mail");
const { aggregate, hasChanges, renderWeekly } = require("../lib/digest");
const { sendOwnerReport } = require("../lib/owner-report");
const { describe, guardedOps, guardedTimer } = require("../lib/guard");

async function loadChangeLog() {
  const r = await fetch(`${config.site()}/archive/changes.json`, { headers: { "User-Agent": "almanac-subscriptions" } });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`Could not read the change log: ${r.status}`);
  return r.json();
}

/**
 * Sends the weekly digest to every confirmed subscriber, once per day at most. With `to`, sends only to that address
 * and records nothing, which is how to test it. If that address is a confirmed subscriber, its unsubscribe links work.
 */
async function sendWeekly(context, { to, days = 7, force = false } = {}) {
  const week = aggregate(await loadChangeLog(), new Date(), days);
  if (!hasChanges(week)) {
    context.log("Weekly digest: nothing changed this week, so nothing was sent.");
    return { sent: 0, reason: "nothing changed" };
  }
  if (!to && !force && (await store.getMeta("weeklyLastSent")) === week.to) {
    context.log("Weekly digest: already sent today.");
    return { sent: 0, reason: "already sent today" };
  }

  const recipients = [];
  if (to) {
    // If the address is a confirmed subscriber, its unsubscribe link is the real one, so the whole flow can be tested.
    const known = await store.getSubscriber(store.idFor(to));
    const real = known?.status === "confirmed";
    recipients.push({ email: to, id: real ? known.rowKey : "0".repeat(32), unsubToken: real ? known.unsubToken : "test" });
  }
  else for await (const s of store.confirmedSubscribers()) recipients.push({ email: s.email, id: s.rowKey, unsubToken: s.unsubToken });

  let sent = 0;
  let failed = 0;
  for (const r of recipients) {
    const unsubscribeUrl = `${config.apiBase()}/api/unsubscribe?e=${r.id}&t=${r.unsubToken}`;
    const message = renderWeekly(week, unsubscribeUrl);
    try {
      await mail.send({
        to: r.email,
        ...message,
        headers: {
          "List-Unsubscribe": `<${unsubscribeUrl}>, <mailto:${config.contactEmail()}?subject=Unsubscribe>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      });
      sent++;
    } catch (e) {
      failed++;
      context.error(`Weekly digest: could not send to one subscriber, so they miss this week's email. ${describe(e)}`);
    }
  }
  if (!to && sent > 0) await store.setMeta("weeklyLastSent", week.to);
  context.log(`Weekly digest: ${sent} sent, ${failed} failed, covering ${week.from} to ${week.to}.`);
  return { sent, failed, from: week.from, to: week.to };
}

// 14:00 UTC on Sundays, after the 11:00 UTC sync: 9 AM Eastern in winter, 10 AM in summer.
app.timer("weeklyDigest", {
  schedule: "0 0 14 * * 0",
  handler: guardedTimer("The Sunday weekly digest", async (_timer, context) => {
    try {
      await sendWeekly(context);
    } finally {
      // The owner's subscriber report goes out every Sunday, including weeks with nothing to send to subscribers.
      await sendOwnerReport(context, mail).catch((e) => context.error(`The Sunday subscriber report to the owner could not be sent. ${describe(e)}`));
    }
  }),
});

// For testing: POST /api/ops/send-report emails the subscriber report to the owner now.
app.http("sendReport", {
  methods: ["POST"],
  authLevel: "function",
  route: "ops/send-report",
  handler: guardedOps("Sending the subscriber report", async (_request, context) => ({ status: 200, jsonBody: await sendOwnerReport(context, mail) })),
});

// For testing: POST /api/ops/send-weekly?to=you@example.com&days=30 sends one copy to that address and nothing else.
// It needs the function key, so only the owner can call it.
app.http("sendWeekly", {
  methods: ["POST"],
  authLevel: "function",
  route: "ops/send-weekly",
  handler: guardedOps("Sending the weekly digest", async (request, context) => {
    const to = request.query.get("to") ?? undefined;
    const days = Number(request.query.get("days") ?? 7);
    const force = request.query.get("force") === "1";
    return { status: 200, jsonBody: await sendWeekly(context, { to, days, force }) };
  }),
});
