// Atom 1.0 feed of the daily change log. Pure: give it the log and it returns the XML text.
const quiet = (reasons = []) => reasons.length > 0 && reasons.every((r) => r.startsWith("republished"));

const esc = (s) =>
  String(s ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const usDate = (iso) => {
  const [y, m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}/${y}`;
};

/** What a day's entry reports: new plugins, plugins with a visible change, and removed plugins. A day with none of these is left out. */
export function visibleChanges(entry) {
  return {
    added: entry.added ?? [],
    updated: (entry.updated ?? []).filter((p) => !quiet(p.reasons)),
    removed: entry.removed ?? [],
  };
}

function section(title, items, site, hasPage, line) {
  if (items.length === 0) return "";
  const rows = items
    .map((p) => {
      const name = hasPage(p.slug) ? `<a href="${esc(`${site}/plugins/${p.slug}/`)}">${esc(p.name)}</a>` : esc(p.name);
      return `<li>${name}${p.publisher ? ` by ${esc(p.publisher)}` : ""}${line(p)}</li>`;
    })
    .join("");
  return `<h3>${title} (${items.length})</h3><ul>${rows}</ul>`;
}

/**
 * @param log   entries of changes.json: { date, added[], updated[], removed[] }
 * @param opts  site: the site's origin; limit: most days to include; updated: the feed's own updated time;
 *              hasPage: whether a slug has a page (names without one are not linked)
 */
export function renderFeed(log, { site, limit = 45, updated, hasPage = () => true } = {}) {
  const days = [...(log ?? [])]
    .filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e?.date ?? ""))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((entry) => ({ entry, ...visibleChanges(entry) }))
    .filter((d) => d.added.length + d.updated.length + d.removed.length > 0)
    .slice(0, limit);

  const domain = new URL(site).hostname;
  const feedUpdated = updated ?? (days[0] ? `${days[0].entry.date}T11:00:00Z` : "1970-01-01T00:00:00Z");

  const entries = days.map(({ entry, added, updated: changed, removed }) => {
    const parts = [];
    if (added.length) parts.push(`${added.length} new`);
    if (changed.length) parts.push(`${changed.length} updated`);
    if (removed.length) parts.push(`${removed.length} removed`);
    const content =
      section("New", added, site, hasPage, (p) => (p.summary ? `: ${esc(p.summary)}` : "")) +
      section("Updated", changed, site, hasPage, (p) => (p.reasons?.length ? `: ${esc(p.reasons.join("; "))}` : "")) +
      section("Removed", removed, site, hasPage, () => "");
    return `  <entry>
    <id>tag:${domain},${entry.date}:changes</id>
    <title>${esc(`${usDate(entry.date)}: ${parts.join(", ")}`)}</title>
    <updated>${entry.date}T11:00:00Z</updated>
    <link rel="alternate" type="text/html" href="${esc(`${site}/changelog/`)}"/>
    <content type="html">${esc(content)}</content>
  </entry>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${esc(`${site}/feed.xml`)}</id>
  <title>Copilot Plugin Almanac: changes</title>
  <subtitle>New, updated and removed Microsoft Copilot plugins, one entry per day with changes. Unofficial.</subtitle>
  <updated>${feedUpdated}</updated>
  <link rel="self" type="application/atom+xml" href="${esc(`${site}/feed.xml`)}"/>
  <link rel="alternate" type="text/html" href="${esc(`${site}/`)}"/>
  <author><name>Troy Taylor</name><uri>https://troystaylor.com</uri></author>
${entries.join("\n")}
</feed>
`;
}
