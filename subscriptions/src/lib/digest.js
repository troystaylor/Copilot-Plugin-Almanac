// The weekly digest and the confirmation email: what goes in them and how they look.
const config = require("./config");

const MAX_LISTED = 50;

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`;
};

/** MM/DD/YYYY from a YYYY-MM-DD date. */
const usDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  return m ? `${m[2]}/${m[3]}/${m[1]}` : String(iso);
};

const isoDay = (d) => d.toISOString().slice(0, 10);

/**
 * Combines the nightly change log into one week. A plugin that was new this week and then updated stays "new", and one
 * that was added and removed within the week is left out. Entries are { date, added, updated, removed }.
 */
function aggregate(log, now = new Date(), days = 7) {
  const since = isoDay(new Date(now.getTime() - days * 86_400_000));
  const recent = log.filter((e) => e.date > since && e.date <= isoDay(now));
  const added = new Map();
  const updated = new Map();
  const removed = new Map();
  for (const e of recent) {
    for (const p of e.added ?? []) added.set(p.slug, p);
    for (const p of e.updated ?? []) {
      // A plugin that was only republished, with no change anyone could see, is not news for subscribers.
      const reasons = (p.reasons ?? []).filter((r) => !/^republished/.test(r));
      if (reasons.length === 0) continue;
      const prev = updated.get(p.slug);
      updated.set(p.slug, { ...p, reasons: [...new Set([...(prev?.reasons ?? []), ...reasons])] });
    }
    for (const p of e.removed ?? []) removed.set(p.slug, p);
  }
  for (const slug of added.keys()) {
    updated.delete(slug);
    if (removed.has(slug)) {
      added.delete(slug);
      removed.delete(slug);
    }
  }
  for (const slug of removed.keys()) updated.delete(slug);
  const byName = (a, b) => a.name.localeCompare(b.name);
  return {
    from: since,
    to: isoDay(now),
    added: [...added.values()].sort(byName),
    updated: [...updated.values()].sort(byName),
    removed: [...removed.values()].sort(byName),
  };
}

const hasChanges = (a) => a.added.length + a.updated.length + a.removed.length > 0;

function section(title, items, render) {
  if (items.length === 0) return { html: "", text: "" };
  const shown = items.slice(0, MAX_LISTED);
  const more = items.length - shown.length;
  const html = `<h2 style="font-size:16px;margin:24px 0 8px">${esc(title)} (${items.length})</h2><ul style="padding-left:20px;margin:0">${shown
    .map((i) => `<li style="margin:0 0 10px">${render(i).html}</li>`)
    .join("")}</ul>${more ? `<p style="color:#605e5c">and ${more} more on the site.</p>` : ""}`;
  const text = `${title} (${items.length})\n${shown.map((i) => `- ${render(i).text}`).join("\n")}${more ? `\n...and ${more} more on the site.` : ""}\n\n`;
  return { html, text };
}

const pageUrl = (slug) => `${config.site()}/plugins/${slug}/`;

const wrap = (inner, footerHtml) =>
  `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#201f1e;max-width:640px">${inner}<hr style="border:none;border-top:1px solid #e1dfdd;margin:28px 0 12px"><div style="color:#605e5c;font-size:12px;line-height:1.5">${footerHtml}</div></div>`;

/**
 * The week as one follower of chosen plugins sees it: their plugins' updates and removals, plus every new plugin.
 * `slugs` are the current page addresses of the plugins they chose.
 */
function forFollower(week, slugs) {
  const mine = (p) => slugs.has(p.slug);
  return { ...week, updated: week.updated.filter(mine), removed: week.removed.filter(mine) };
}

/** One sentence saying what a choice of plugins means. `names` is null when they can't be looked up. */
function describeChoice(names, count) {
  if (!count) return "Your email covers everything that changed in the catalog.";
  const list = names?.length ? `: ${names.join(", ")}` : "";
  return `Your email covers the ${count === 1 ? "plugin" : `${count} plugins`} you chose${list}, plus every brand-new plugin.`;
}

/**
 * The weekly email. `follow` is null for someone who gets everything, or { count, slugs } for chosen plugins, who
 * also get a note when none of theirs changed.
 */
function renderWeekly(fullWeek, unsubscribeUrl, preferencesUrl, follow = null) {
  const week = follow ? forFollower(fullWeek, follow.slugs) : fullWeek;
  const quiet = follow && !week.updated.length && !week.removed.length && !week.added.some((p) => follow.slugs.has(p.slug));
  const note = !quiet ? "" : follow.count === 1 ? "The plugin you follow didn't change this week." : `None of the ${follow.count} plugins you follow changed this week.`;
  const range = `${usDate(week.from)} to ${usDate(week.to)}`;
  const news = section("New plugins", week.added, (p) => ({
    html: `<a href="${pageUrl(p.slug)}"><strong>${esc(p.name)}</strong></a> by ${esc(p.publisher)}<br><span style="color:#605e5c">${esc(clip(p.summary, 180))}</span>`,
    text: `${p.name} (${p.publisher}): ${pageUrl(p.slug)}\n  ${clip(p.summary, 180)}`,
  }));
  const changed = section("Updated plugins", week.updated, (p) => ({
    html: `<a href="${pageUrl(p.slug)}"><strong>${esc(p.name)}</strong></a> by ${esc(p.publisher)}<br><span style="color:#605e5c">${esc((p.reasons ?? []).join(", "))}</span>`,
    text: `${p.name} (${p.publisher}): ${(p.reasons ?? []).join(", ")}\n  ${pageUrl(p.slug)}`,
  }));
  const gone = section("Removed plugins (kept on the site as history)", week.removed, (p) => ({
    html: `<a href="${pageUrl(p.slug)}">${esc(p.name)}</a> by ${esc(p.publisher)}`,
    text: `${p.name} (${p.publisher}): ${pageUrl(p.slug)}`,
  }));
  const reason = `You're getting this because you subscribed to the weekly digest at ${config.site()}.${follow ? ` ${describeChoice(null, follow.count)}` : ""}`;
  const html = wrap(
    `<h1 style="font-size:20px;margin:0 0 4px">Copilot Plugin Almanac</h1><p style="margin:0;color:#605e5c">What changed in the catalog, ${esc(range)}.</p>${note ? `<p>${esc(note)}</p>` : ""}${news.html}${changed.html}${gone.html}<p style="margin-top:24px"><a href="${config.site()}/">Browse everything on the site</a></p>`,
    `${esc(reason)} <a href="${esc(preferencesUrl)}">Choose which plugins you hear about</a> or <a href="${esc(unsubscribeUrl)}">Unsubscribe</a> at any time. <a href="${config.site()}/privacy/">Privacy</a>. Questions: <a href="mailto:${config.contactEmail()}">${config.contactEmail()}</a>. This is an unofficial community reference, not affiliated with or endorsed by Microsoft.`,
  );
  const text = `Copilot Plugin Almanac\nWhat changed in the catalog, ${range}.\n\n${note ? `${note}\n\n` : ""}${news.text}${changed.text}${gone.text}Browse everything: ${config.site()}/\n\n--\n${reason}\nChoose which plugins you hear about: ${preferencesUrl}\nUnsubscribe: ${unsubscribeUrl}\nPrivacy: ${config.site()}/privacy/\nQuestions: ${config.contactEmail()}\n`;
  const counts = [week.added.length && `${week.added.length} new`, week.updated.length && `${week.updated.length} updated`, week.removed.length && `${week.removed.length} removed`]
    .filter(Boolean)
    .join(", ");
  return { subject: `Copilot Plugin Almanac weekly: ${counts || "no changes to your plugins"} (${usDate(week.to)})`, html, text };
}

const button = (url, label) =>
  `<p><a href="${esc(url)}" style="display:inline-block;background:#0f6cbd;color:#fff;padding:10px 18px;border-radius:4px;text-decoration:none">${label}</a></p>`;
const smallPrint = () =>
  `Sent from ${config.site()}. <a href="${config.site()}/privacy/">Privacy</a>. Questions: <a href="mailto:${config.contactEmail()}">${config.contactEmail()}</a>.`;

/** `names` are the chosen plugins' names (null if they can't be looked up); `count` is how many, 0 for everything. */
function renderConfirmation(confirmUrl, names = [], count = names?.length ?? 0) {
  const choice = describeChoice(names, count);
  const html = wrap(
    `<h1 style="font-size:20px;margin:0 0 12px">Confirm your subscription</h1><p>Someone, hopefully you, asked to get the Copilot Plugin Almanac weekly digest of new and updated plugins at this address.</p><p>${esc(choice)}</p>${button(confirmUrl, "Confirm subscription")}<p>If that wasn't you, ignore this email and nothing will be sent. The link expires in 7 days.</p>`,
    smallPrint(),
  );
  const text = `Confirm your subscription\n\nSomeone, hopefully you, asked to get the Copilot Plugin Almanac weekly digest of new and updated plugins at this address.\n\n${choice}\n\nConfirm: ${confirmUrl}\n\nIf that wasn't you, ignore this email and nothing will be sent. The link expires in 7 days.\n\n${config.site()}/privacy/\n`;
  return { subject: "Confirm your Copilot Plugin Almanac subscription", html, text };
}

/** For someone already subscribed who used the signup form again: a link to approve the change. */
function renderChangeRequest(url, names = []) {
  const asked = names === null ? "to add more plugins" : names.length ? `to add ${names.join(", ")}` : "to include everything that changed";
  const lead = `Someone, hopefully you, asked to change your Copilot Plugin Almanac weekly email ${asked}.`;
  const html = wrap(
    `<h1 style="font-size:20px;margin:0 0 12px">Change your weekly email?</h1><p>${esc(lead)}</p>${button(url, "Review and save")}<p>Nothing changes unless you select Save on that page. If that wasn't you, ignore this email.</p>`,
    smallPrint(),
  );
  const text = `Change your weekly email?\n\n${lead}\n\nReview and save: ${url}\n\nNothing changes unless you select Save on that page. If that wasn't you, ignore this email.\n\n${config.site()}/privacy/\n`;
  return { subject: "Change your Copilot Plugin Almanac weekly email?", html, text };
}

module.exports = { aggregate, hasChanges, describeChoice, renderWeekly, renderConfirmation, renderChangeRequest, usDate };
