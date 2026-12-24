// The owner's weekly subscriber report: how many people are subscribed and what changed this week. It holds counts
// only, so the list of addresses is never copied into a mailbox. To look one address up, use /api/ops/subscriber.
const config = require("./config");
const store = require("./store");
const { usDate } = require("./digest");

/** Counts from the subscriber rows. `days` is how far back "this week" reaches. */
function summarize(rows, now = new Date(), days = 7, erased = { total: 0, recent: 0 }) {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const count = (keep) => rows.filter(keep).length;
  return {
    since,
    confirmed: count((r) => r.status === "confirmed"),
    pending: count((r) => r.status === "pending"),
    // People who unsubscribed and then had their address erased are still counted as unsubscribed.
    unsubscribed: count((r) => r.status === "unsubscribed") + erased.total,
    erased,
    joined: count((r) => r.status === "confirmed" && (r.confirmedAt ?? "") >= since),
    left: count((r) => r.status === "unsubscribed" && (r.unsubscribedAt ?? "") >= since) + erased.recent,
  };
}

function render(s, now = new Date()) {
  const date = usDate(now.toISOString().slice(0, 10));
  const total = `${s.confirmed} subscribed${s.pending ? `, ${s.pending} waiting to confirm` : ""}, ${s.unsubscribed} unsubscribed in all${s.erased.total ? ` (${s.erased.total} erased their address)` : ""}.`;
  const week = [`Joined this week: ${s.joined}`, `Unsubscribed this week: ${s.left}`];
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#201f1e;max-width:640px"><h1 style="font-size:20px;margin:0 0 4px">Weekly digest subscribers</h1><p style="margin:0;color:#605e5c">${date}</p><p style="font-size:16px">${total}</p>${week.map((line) => `<p style="margin:4px 0">${line}</p>`).join("")}<p style="margin-top:24px;color:#605e5c;font-size:12px">Counts only. No addresses are sent in this report.</p></div>`;
  const text = `Weekly digest subscribers, ${date}\n\n${total}\n\n${week.join("\n")}\n\nCounts only. No addresses are sent in this report.\n`;
  return { subject: `Almanac subscribers: ${s.confirmed} subscribed${s.joined ? `, ${s.joined} new` : ""}`, html, text };
}

/** Builds and emails the report to the site owner. */
async function sendOwnerReport(context, mail, { now = new Date() } = {}) {
  const rows = [];
  for await (const r of store.allSubscribers()) rows.push(r);
  const s = summarize(rows, now, 7, await store.erasedCounts(now, 7));
  await mail.send({ to: config.contactEmail(), ...render(s, now) });
  context.log(`Subscriber report: ${s.confirmed} subscribed, ${s.joined} joined and ${s.left} left this week.`);
  return { subscribed: s.confirmed, pending: s.pending, unsubscribed: s.unsubscribed, joined: s.joined, left: s.left, erased: s.erased.total };
}

module.exports = { summarize, render, sendOwnerReport };
