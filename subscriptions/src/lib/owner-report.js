// The owner's weekly subscriber report: how many people are subscribed, who they are, and what changed this week.
const config = require("./config");
const store = require("./store");
const { usDate } = require("./digest");

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Counts and address lists from the subscriber rows. `days` is how far back "this week" reaches. */
function summarize(rows, now = new Date(), days = 7) {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const confirmed = rows.filter((r) => r.status === "confirmed");
  const by = (a, b) => a.email.localeCompare(b.email);
  return {
    since,
    confirmed: confirmed.sort(by),
    pending: rows.filter((r) => r.status === "pending").length,
    unsubscribed: rows.filter((r) => r.status === "unsubscribed").length,
    joined: confirmed.filter((r) => (r.confirmedAt ?? "") >= since).sort(by),
    left: rows.filter((r) => r.status === "unsubscribed" && (r.unsubscribedAt ?? "") >= since).sort(by),
  };
}

function render(s, now = new Date()) {
  const list = (rows) => (rows.length ? `<ul style="margin:4px 0 0;padding-left:20px">${rows.map((r) => `<li>${esc(r.email)}</li>`).join("")}</ul>` : `<p style="margin:4px 0;color:#605e5c">None.</p>`);
  const textList = (rows) => (rows.length ? rows.map((r) => `  ${r.email}`).join("\n") : "  None.");
  const h = (t) => `<h2 style="font-size:16px;margin:22px 0 4px">${esc(t)}</h2>`;
  const date = usDate(now.toISOString().slice(0, 10));
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#201f1e;max-width:640px"><h1 style="font-size:20px;margin:0 0 4px">Weekly digest subscribers</h1><p style="margin:0;color:#605e5c">${esc(date)}</p><p style="font-size:16px"><strong>${s.confirmed.length}</strong> subscribed${s.pending ? `, ${s.pending} waiting to confirm` : ""}, ${s.unsubscribed} unsubscribed and kept on the do-not-email list.</p>${h(`Joined this week (${s.joined.length})`)}${list(s.joined)}${h(`Unsubscribed this week (${s.left.length})`)}${list(s.left)}${h(`All subscribers (${s.confirmed.length})`)}${list(s.confirmed)}<p style="margin-top:24px;color:#605e5c;font-size:12px">Addresses of people who erased theirs are gone and not counted. This message is for the site owner only.</p></div>`;
  const text = `Weekly digest subscribers, ${date}\n\n${s.confirmed.length} subscribed${s.pending ? `, ${s.pending} waiting to confirm` : ""}, ${s.unsubscribed} unsubscribed.\n\nJoined this week (${s.joined.length})\n${textList(s.joined)}\n\nUnsubscribed this week (${s.left.length})\n${textList(s.left)}\n\nAll subscribers (${s.confirmed.length})\n${textList(s.confirmed)}\n`;
  return { subject: `Almanac subscribers: ${s.confirmed.length} subscribed${s.joined.length ? `, ${s.joined.length} new` : ""}`, html, text };
}

/** Builds and emails the report to the site owner. */
async function sendOwnerReport(context, mail, { now = new Date() } = {}) {
  const rows = [];
  for await (const r of store.allSubscribers()) rows.push(r);
  const s = summarize(rows, now);
  await mail.send({ to: config.contactEmail(), ...render(s, now) });
  context.log(`Subscriber report: ${s.confirmed.length} subscribed, ${s.joined.length} joined and ${s.left.length} left this week.`);
  return { subscribed: s.confirmed.length, pending: s.pending, unsubscribed: s.unsubscribed, joined: s.joined.length, left: s.left.length };
}

module.exports = { summarize, render, sendOwnerReport };
