const { app } = require("@azure/functions");
const config = require("../lib/config");
const store = require("../lib/store");
const mail = require("../lib/mail");
const { aggregate, hasChanges, renderWeekly } = require("../lib/digest");
const { sendOwnerReport } = require("../lib/owner-report");
const { parsePicks, pluginIndex } = require("../lib/picks");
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
  if (!to && !force && (await store.getMeta("weeklyLastSent")) === week.to) {
    context.log("Weekly digest: already sent today.");
    return { sent: 0, reason: "already sent today" };
  }

  const recipient = (email, row) => ({ email, id: row?.rowKey ?? "0".repeat(32), unsubToken: row?.unsubToken ?? "test", picks: parsePicks(row?.plugins) });
  let recipients = [];
  if (to) {
    // If the address is a confirmed subscriber, its links and chosen plugins are the real ones, so the whole flow can be tested.
    const found = await store.getSubscriber(store.idFor(to));
    recipients.push(recipient(to, found?.status === "confirmed" ? found : null));
  }
  else for await (const s of store.confirmedSubscribers()) recipients.push(recipient(s.email, s));

  // Followers of chosen plugins also hear about a quiet week. Everyone else is only written to when something changed.
  if (!hasChanges(week)) recipients = recipients.filter((r) => r.picks.length);
  if (!recipients.length && !hasChanges(week)) {
    context.log("Weekly digest: nothing changed this week, so nothing was sent.");
    return { sent: 0, reason: "nothing changed" };
  }
  // Read before anything is sent, so a catalog problem fails the whole run and it can be sent again.
  const index = recipients.some((r) => r.picks.length) ? await pluginIndex() : null;

  let sent = 0;
  let failed = 0;
  for (const r of recipients) {
    const query = `e=${r.id}&t=${r.unsubToken}`;
    const unsubscribeUrl = `${config.apiBase()}/api/unsubscribe?${query}`;
    const follow = r.picks.length ? { count: r.picks.length, slugs: new Set(r.picks.map((id) => index.get(id)?.slug).filter(Boolean)) } : null;
    const message = renderWeekly(week, unsubscribeUrl, `${config.apiBase()}/api/preferences?${query}`, follow);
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
