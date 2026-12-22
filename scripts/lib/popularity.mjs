// Popularity reporting: reads the anonymous usage events the site sends to Application Insights (src/analytics.ts)
// from the Log Analytics workspace behind it, then produces the public popularity ranking and the weekly owner report.
import { getManagedIdentityToken } from "./azure-auth.mjs";

const SITE = "https://pluginalmanac.com";
// A plugin needs at least this many separate visits before it can be called popular, so one person can't move the list.
export const MIN_POPULAR_SESSIONS = 3;
export const POPULAR_SIZE = 6;
export const POPULAR_DAYS = 30;

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Runs a Kusto query against the workspace as the job's managed identity, which needs the "Log Analytics Reader" role.
 * Returns the first table as an array of row objects.
 */
export async function queryWorkspace(workspaceId, query) {
  const { token } = await getManagedIdentityToken("https://api.loganalytics.io");
  const r = await fetch(`https://api.loganalytics.io/v1/workspaces/${workspaceId}/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!r.ok) throw new Error(`Log Analytics query failed: ${r.status} ${(await r.text()).slice(0, 900)}`);
  const { tables } = await r.json();
  const table = tables?.[0];
  if (!table) return [];
  return table.rows.map((row) => Object.fromEntries(table.columns.map((c, i) => [c.name, row[i]])));
}

const EVENTS = (days, offset = 0) =>
  // Google's crawler renders pages as Chrome on Android 6.0 without saying so, and real Chrome on Android reports 10 or later, so that platform is excluded.
  `AppEvents | where TimeGenerated between (ago(${days + offset}d) .. ago(${offset}d)) | where ClientOS !startswith "Android 6" | extend p = Properties`;

/** Plugins ranked by distinct visits that viewed them, with downloads counting extra. */
export const popularityQuery = (days = 7) => `${EVENTS(days)}
| where Name in ("plugin_view", "scaffold_download") and tostring(p.removed) != "true"
| summarize pageViews = dcountif(SessionId, Name == "plugin_view"), downloads = dcountif(SessionId, Name == "scaffold_download") by slug = tostring(p.slug)
| where isnotempty(slug)
| extend score = pageViews + 2 * downloads
| order by score desc, pageViews desc`;

/**
 * The ranking the site publishes: every plugin with any visits, best first (used for sorting), and the few with enough
 * visits to be featured. Only the order is published, never the counts.
 */
export function rankPopularity(rows, { min = MIN_POPULAR_SESSIONS, size = POPULAR_SIZE } = {}) {
  const order = rows.map((r) => r.slug);
  const top = rows.filter((r) => Number(r.pageViews) >= min).slice(0, size).map((r) => r.slug);
  return { order, top };
}

/** The weekly report's queries, run for the last `days` days and for the same length of time before that. */
export function reportQueries(days = 7) {
  const totals = (offset) => `${EVENTS(days, offset)}
| summarize visits = dcount(SessionId), pluginViews = countif(Name == "plugin_view"), downloads = countif(Name == "scaffold_download"), searches = countif(Name == "search"), docsClicks = countif(Name == "outbound_click" and tostring(p.host) == "learn.microsoft.com")`;
  return {
    totals: totals(0),
    previous: totals(days),
    plugins: `${EVENTS(days)}
| where Name in ("plugin_view", "scaffold_download", "outbound_click") and isnotempty(tostring(p.slug))
| summarize pageViews = countif(Name == "plugin_view"), visits = dcountif(SessionId, Name == "plugin_view"), downloads = countif(Name == "scaffold_download"), docsClicks = countif(Name == "outbound_click" and tostring(p.host) == "learn.microsoft.com"), name = take_anyif(tostring(p["name"]), isnotempty(tostring(p["name"]))) by slug = tostring(p.slug)
| order by pageViews desc, downloads desc
| take 15`,
    searches: `${EVENTS(days)}
| where Name == "search"
| summarize searches = count(), visits = dcount(SessionId), minResults = min(toint(p.results)) by term = tostring(p.term)
| order by searches desc
| take 15`,
    noResults: `${EVENTS(days)}
| where Name == "search" and toint(p.results) == 0
| summarize searches = count() by term = tostring(p.term)
| order by searches desc
| take 10`,
    referrers: `${EVENTS(days)}
| where Name in ("home_view", "plugin_view") and isnotempty(tostring(p.referrer))
| summarize visits = dcount(SessionId) by referrer = tostring(p.referrer)
| order by visits desc
| take 10`,
    entry: `${EVENTS(days)}
| where Name == "plugin_view"
| summarize pageViews = count() by via = tostring(p["via"])
| order by pageViews desc`,
    removed: `${EVENTS(days)}
| where Name == "plugin_view" and tostring(p.removed) == "true"
| summarize pageViews = count() by name = tostring(p["name"])
| order by pageViews desc
| take 5`,
  };
}

export async function runReport(workspaceId, days = 7) {
  const q = reportQueries(days);
  const entries = await Promise.all(Object.entries(q).map(async ([k, v]) => [k, await queryWorkspace(workspaceId, v)]));
  const out = Object.fromEntries(entries);
  return { ...out, days, totals: out.totals[0] ?? {}, previous: out.previous[0] ?? {} };
}

function change(now, before) {
  const n = Number(now ?? 0);
  const b = Number(before ?? 0);
  if (!b) return n ? "new" : "–";
  const pct = Math.round(((n - b) / b) * 100);
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

function table(headers, rows) {
  if (rows.length === 0) return `<p style="color:#605e5c">Nothing yet.</p>`;
  const th = headers.map((h) => `<th style="text-align:left;padding:4px 12px 4px 0;border-bottom:1px solid #e1dfdd;font-weight:600">${esc(h)}</th>`).join("");
  const body = rows
    .map((r) => `<tr>${r.map((c) => `<td style="padding:4px 12px 4px 0;border-bottom:1px solid #f3f2f1">${c}</td>`).join("")}</tr>`)
    .join("");
  return `<table style="border-collapse:collapse;font-size:13px"><tr>${th}</tr>${body}</table>`;
}

const textTable = (rows) => (rows.length ? rows.map((r) => `  ${r.join("  |  ")}`).join("\n") : "  Nothing yet.");

export function renderReport(report, endDate) {
  const { totals: t, previous: p } = report;
  const pluginRows = report.plugins.map((r) => [r.slug, r.name || r.slug, r.pageViews, r.visits, r.downloads, r.docsClicks]);
  const h2 = (s) => `<h2 style="font-size:16px;margin:24px 0 8px">${esc(s)}</h2>`;

  const stat = (label, key) => `${esc(label)}: <strong>${t[key] ?? 0}</strong> (${change(t[key], p[key])} vs the week before)`;
  const statLines = [stat("Visits", "visits"), stat("Plugin page views", "pluginViews"), stat("Project downloads", "downloads"), stat("Searches", "searches"), stat("Setup docs clicks", "docsClicks")];

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#201f1e;max-width:700px">
<h1 style="font-size:20px;margin:0 0 4px">Copilot Plugin Almanac usage</h1>
<p style="margin:0;color:#605e5c">The last ${report.days} days to ${esc(endDate)}. Anonymous counts; visitors who send Do Not Track or Global Privacy Control are not included.</p>
<p style="line-height:1.7">${statLines.join("<br>")}</p>
${h2("Most viewed plugins")}
${table(["Plugin", "Views", "Visits", "Downloads", "Docs clicks"], report.plugins.map((r) => [`<a href="${SITE}/plugins/${esc(r.slug)}/">${esc(r.name || r.slug)}</a>`, r.pageViews, r.visits, r.downloads, r.docsClicks]))}
${h2("What people searched for")}
${table(["Search", "Times", "Visits"], report.searches.map((r) => [esc(r.term), r.searches, r.visits]))}
${h2("Searches that found nothing (content gaps)")}
${table(["Search", "Times"], report.noResults.map((r) => [esc(r.term), r.searches]))}
${h2("Where visitors came from")}
${table(["Site", "Visits"], report.referrers.map((r) => [esc(r.referrer), r.visits]))}
${h2("How plugin pages were opened")}
${table(["Path", "Views"], report.entry.map((r) => [esc(r.via || "unknown"), r.pageViews]))}
${report.removed.length ? `${h2("Removed plugins still being viewed")}${table(["Plugin", "Views"], report.removed.map((r) => [esc(r.name), r.pageViews]))}` : ""}
<p style="margin-top:28px;color:#605e5c;font-size:12px">Full detail is in the Almanac usage workbook in the Azure portal (Application Insights, appi-almanac). Counts run low because some browsers and extensions block analytics.</p>
</div>`;

  const text = `Copilot Plugin Almanac usage, last ${report.days} days to ${endDate}\n\n${statLines.map((s) => s.replace(/<[^>]+>/g, "")).join("\n")}\n\nMost viewed plugins (slug | name | views | visits | downloads | docs clicks)\n${textTable(pluginRows)}\n\nSearches\n${textTable(report.searches.map((r) => [r.term, r.searches, r.visits]))}\n\nSearches that found nothing\n${textTable(report.noResults.map((r) => [r.term, r.searches]))}\n\nReferrers\n${textTable(report.referrers.map((r) => [r.referrer, r.visits]))}\n\nHow plugin pages were opened\n${textTable(report.entry.map((r) => [r.via || "unknown", r.pageViews]))}\n`;
  return { html, text };
}
