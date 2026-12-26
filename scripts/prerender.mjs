// Runs after `vite build`. Turns the single-page app into something search engines can index:
//
//   dist/data/catalog.json        the catalog with the curated connectors merged in and a URL slug on each plugin
//   dist/plugins/<slug>/index.html  one page per plugin, with its own title, description and canonical URL, and the
//                                   plugin's details as plain HTML that the app replaces when it starts
//   dist/index.html               the same for the home page, with links to every plugin
//   dist/404.html                 the app shell, so an unknown address still loads the app
//   dist/changelog/index.html     the changelog page (the app fills it in from changes.json)
//   dist/sitemap.xml              every page
//   dist/feed.xml                 Atom feed of the daily change log
//
// Nothing here needs a server. GitHub Pages serves the files as they are.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { assignSlugs, mergeCurated } from "./lib/curated.mjs";
import { labelTags } from "./lib/categories.mjs";
import { usDate } from "./lib/dates.mjs";
import { historyFor } from "./lib/versions.mjs";
import { computeRelated } from "./lib/related.mjs";
import { renderFeed, visibleChanges } from "./lib/feed.mjs";

const SITE = "https://pluginalmanac.com";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`;
};
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const shell = readFileSync(join(dist, "index.html"), "utf8");

/** The app shell with its title, description, canonical URL and social tags set for one page, and the static content inside the root. */
function page({ title, description, path, content, jsonLd }) {
  const url = `${SITE}${path}`;
  return shell
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${esc(description)}$2`)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(title)}$2`)
    .replace(/(<meta\s+property="og:description"\s+content=")[^"]*(")/, `$1${esc(description)}$2`)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`)
    .replace('<div id="root"></div>', `<div id="root">${content}</div>`)
    .replace("</head>", () => (jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script></head>` : "</head>"));
}

/** schema.org description of a plugin, for search engines. A removed plugin carries no version, since none is current. */
function pluginJsonLd(p) {
  const ld = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: p.name,
    description: clip(p.description || p.shortDescription, 300),
    url: `${SITE}/plugins/${p.slug}/`,
    applicationCategory: p.tags?.[0] ?? "Copilot plugin",
    operatingSystem: "Microsoft Copilot",
    publisher: { "@type": "Organization", name: p.publisher },
  };
  if (p.version && !p.removed) ld.softwareVersion = p.version;
  if (p.updated) ld.dateModified = String(p.updated).slice(0, 10);
  return ld;
}

function pluginContent(p, current) {
  const successor = current
    ? ` A current entry with the same name is <a href="/plugins/${current.slug}/">in the catalog</a>${
        current.publisherType === "fcc"
          ? ". It is an admin-published connector, so you can still add it from the connector gallery in the Microsoft 365 admin center (Copilot > Connectors)"
          : ""
      }.`
    : "";
  const removedNote = p.removed
    ? `<p><strong>No longer in the catalog.</strong> Last seen ${esc(usDate(p.removed.lastSeen))}, noticed missing on ${esc(usDate(p.removed.on))}. This page is kept as a record that the plugin existed.${successor}</p>`
    : "";
  const connectors = p.connectors.length
    ? `<h2>MCP servers</h2><ul>${p.connectors
        .map(
          (c) =>
            `<li><strong>${esc(c.displayName)}</strong>: ${esc(clip(c.description, 300))}${
              c.mcpServerUrl ? ` <code>${esc(c.mcpServerUrl)}</code>` : c.mcpUrlPattern ? ` Endpoint format: <code>${esc(c.mcpUrlPattern)}</code>` : ""
            }${c.authType ? ` (${esc(c.authType)})` : ""}</li>`,
        )
        .join("")}</ul>`
    : "";
  const skills = p.skills.length
    ? `<h2>Skills (${p.skills.length})</h2><ul>${p.skills
        .map((s) => `<li><strong>${esc(s.name)}</strong>: ${esc(clip(s.description, 300))}</li>`)
        .join("")}</ul>`
    : "";
  const links = (slugs) => (slugs ?? []).filter((s) => nameBySlug.has(s)).map((s) => `<li><a href="/plugins/${esc(s)}/">${esc(nameBySlug.get(s))}</a></li>`).join("");
  const relatedHtml = `${p.related?.length ? `<h2>Related plugins</h2><ul>${links(p.related)}</ul>` : ""}${p.morePublisher?.length ? `<h2>More from ${esc(p.publisher)}</h2><ul>${links(p.morePublisher)}</ul>` : ""}`;
  const history = p.versionHistory
    ? `<h2>Version history</h2><ul>${p.versionHistory.map((v) => `<li>${esc(v.version)}, ${esc(usDate(v.date))}</li>`).join("")}</ul>`
    : "";
  return `<main><p><a href="/">Copilot Plugin Almanac</a></p><h1>${esc(p.name)}</h1>${removedNote}<p>${esc(p.publisher)}${p.version && !p.removed ? ` · version ${esc(p.version)}` : ""}</p><p>${esc(
    clip(p.description || p.shortDescription, 1500),
  )}</p>${p.docsUrl ? `<p><a href="${esc(p.docsUrl)}">Setup documentation on Microsoft Learn</a></p>` : ""}${history}${connectors}${skills}${relatedHtml}</main>`;
}

const catalogPath = join(dist, "data", "catalog.json");
const curatedPath = join(dist, "curated", "admin-published-connectors.json");
const catalog = read(catalogPath);
const curated = existsSync(curatedPath) ? read(curatedPath).plugins : [];
const merged = mergeCurated(catalog, curated, (file) => existsSync(join(dist, "curated", "icons", file)));
// Plugins that have left the catalog stay on the site as history (see scripts/lib/archive.mjs).
const archivePath = join(dist, "archive", "removed.json");
// A product that is still live under the same name is not history, whichever source it now comes from.
const liveNames = new Set(merged.plugins.map((p) => p.name.trim().toLowerCase()));
const archived = (existsSync(archivePath) ? read(archivePath) : []).filter((p) => !liveNames.has(p.name.trim().toLowerCase()));
const assigned = assignSlugs(merged.plugins, archived);
// Version history (see scripts/lib/versions.mjs), shown on a plugin's page when it has more than one version.
const versionsPath = join(dist, "archive", "versions.json");
const versions = existsSync(versionsPath) ? read(versionsPath) : {};
const withHistory = (p) => {
  const versionHistory = historyFor(versions, p.id);
  return versionHistory ? { ...p, versionHistory } : p;
};
// A plugin's first sighting is only a real "added" date if it came after record-keeping began.
const firstSeen = (id) => versions[id]?.[0]?.seen;
const recordsBegan = Object.keys(versions).map(firstSeen).filter(Boolean).sort()[0];
const withLabels = (p) => ({ ...p, tags: labelTags(p.tags) });
const withAddedOn = (p) => {
  const seen = firstSeen(p.id);
  return seen && seen > recordsBegan ? { ...p, addedOn: seen } : p;
};
const labelled = assigned.live.map(withHistory).map(withAddedOn).map(withLabels);
// Related plugins and other plugins from the same publisher, as slugs (the app looks the names up).
const relations = computeRelated(labelled);
const plugins = labelled.map((p) => {
  const r = relations.get(p.slug);
  return {
    ...p,
    ...(r?.related.length ? { related: r.related } : {}),
    ...(r?.morePublisher.length ? { morePublisher: r.morePublisher } : {}),
  };
});
const nameBySlug = new Map(plugins.map((p) => [p.slug, p.name]));
const removed = assigned.removed.map(withHistory).map(withLabels);
write(catalogPath, JSON.stringify({ ...merged, plugins, removed }));

for (const p of [...plugins, ...removed]) {
  write(
    join(dist, "plugins", p.slug, "index.html"),
    page({
      title: `${p.name}${p.removed ? " (removed)" : ""} | Copilot Plugin Almanac`,
      description: p.removed
        ? `${p.name} is no longer in the Copilot plugin catalog. Last seen ${usDate(p.removed.lastSeen)}.`
        : clip(p.shortDescription || p.description, 155),
      path: `/plugins/${p.slug}/`,
      jsonLd: pluginJsonLd(p),
      content: pluginContent(p, p.removed ? plugins.find((l) => l.name.toLowerCase() === p.name.toLowerCase()) : undefined),
    }),
  );
}

// Addresses that used to be a plugin's page and now belong to a live plugin (public/curated/aliases.json) forward to it.
const aliasesPath = join(dist, "curated", "aliases.json");
const aliases = existsSync(aliasesPath) ? read(aliasesPath) : {};
for (const [from, to] of Object.entries(aliases)) {
  if (!plugins.some((p) => p.slug === to)) continue;
  const target = `${SITE}/plugins/${to}/`;
  write(
    join(dist, "plugins", from, "index.html"),
    `<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>Moved | Copilot Plugin Almanac</title><link rel="canonical" href="${target}"><meta http-equiv="refresh" content="0; url=/plugins/${to}/"></head><body><p>This page moved to <a href="/plugins/${to}/">${target}</a>.</p></body></html>`,
  );
}

const homeTitle = "Copilot Plugin Almanac";
const homeDescription =
  "A browsable reference of Microsoft Copilot plugins, MCP servers and skills, synced nightly. Search the catalog and download a ready-to-edit project for any plugin.";
const homeContent = `<main><h1>${homeTitle}</h1><p>${esc(homeDescription)}</p><h2>All plugins (${plugins.length})</h2><ul>${plugins
  .map((p) => `<li><a href="/plugins/${p.slug}/">${esc(p.name)}</a>: ${esc(clip(p.shortDescription, 140))}</li>`)
  .join("")}</ul></main>`;
write(join(dist, "index.html"), page({ title: homeTitle, description: homeDescription, path: "/", content: homeContent }));
write(join(dist, "404.html"), page({ title: homeTitle, description: homeDescription, path: "/", content: "" }));

// The changelog is its own page. The app shows it from /archive/changes.json; the static copy below is what a crawler
// that does not run scripts reads, and it covers the latest days only.
const changesPath = join(root, "public", "archive", "changes.json");
// A renamed plugin's earlier entries still carry its old address, so they are moved to the current one through the
// aliases. The published copy is what the app, the MCP server and the weekly email read.
const pageSlugs = new Set([...plugins, ...removed].map((p) => p.slug));
const atCurrentAddress = (p) => (!pageSlugs.has(p.slug) && pageSlugs.has(aliases[p.slug]) ? { ...p, slug: aliases[p.slug] } : p);
const changeLog = (existsSync(changesPath) ? read(changesPath) : []).map((e) => ({
  ...e,
  added: (e.added ?? []).map(atCurrentAddress),
  updated: (e.updated ?? []).map(atCurrentAddress),
  removed: (e.removed ?? []).map(atCurrentAddress),
}));
if (existsSync(changesPath)) write(join(dist, "archive", "changes.json"), JSON.stringify(changeLog));
const unlinked = new Set(changeLog.flatMap((e) => [...e.added, ...e.updated, ...e.removed]).map((p) => p.slug).filter((s) => !pageSlugs.has(s)));
if (unlinked.size) console.warn(`::warning file=public/curated/aliases.json::Change log entries with no page (renamed plugin?): ${[...unlinked].join(", ")}`);
const changelogDescription = "New, updated and removed Microsoft Copilot plugins, day by day, as seen by the Copilot Plugin Almanac's nightly sync.";
const changelogSection = (title, items, line) =>
  items.length
    ? `<h3>${title} (${items.length})</h3><ul>${items
        .map((p) => `<li>${pageSlugs.has(p.slug) ? `<a href="/plugins/${esc(p.slug)}/">${esc(p.name)}</a>` : esc(p.name)}${p.publisher ? ` by ${esc(p.publisher)}` : ""}${line(p)}</li>`)
        .join("")}</ul>`
    : "";
const changelogDays = [...changeLog]
  .filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e?.date ?? ""))
  .sort((a, b) => b.date.localeCompare(a.date))
  .map((entry) => ({ entry, ...visibleChanges(entry) }))
  .filter((d) => d.added.length + d.updated.length + d.removed.length > 0)
  .slice(0, 30);
write(
  join(dist, "changelog", "index.html"),
  page({
    title: "Changelog | Copilot Plugin Almanac",
    description: changelogDescription,
    path: "/changelog/",
    content: `<main><p><a href="/">Copilot Plugin Almanac</a></p><h1>Changelog</h1><p>${esc(changelogDescription)} Also available as an <a href="/feed.xml">Atom feed</a>.</p>${changelogDays
      .map(
        (d) =>
          `<h2>${esc(usDate(d.entry.date))}</h2>${changelogSection("New", d.added, (p) => (p.summary ? `: ${esc(p.summary)}` : ""))}${changelogSection("Updated", d.updated, (p) => (p.reasons?.length ? `: ${esc(p.reasons.join("; "))}` : ""))}${changelogSection("Removed", d.removed, () => "")}`,
      )
      .join("")}</main>`,
  }),
);

// Small standalone pages for the weekly-digest signup. They do not load the app, so they open instantly.
function simplePage({ title, path, body, index = false }) {
  const url = `${SITE}${path}`;
  write(
    join(dist, path.replace(/^\//, ""), "index.html"),
    `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)} | Copilot Plugin Almanac</title>
${index ? `<link rel="canonical" href="${url}">` : '<meta name="robots" content="noindex">'}
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>
body{font-family:"Segoe UI",Arial,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;color:#201f1e;line-height:1.55}
a{color:#0f6cbd}h1{font-size:26px}h2{font-size:18px;margin-top:28px}
@media (prefers-color-scheme:dark){body{background:#1b1a19;color:#f3f2f1}a{color:#6cb8f6}}
</style>
</head>
<body>
<nav aria-label="Site"><p><a href="/">Copilot Plugin Almanac</a> · <a href="/changelog/">Changelog</a> · <a href="/developers/">For developers</a> · <a href="/privacy/">Privacy</a></p></nav>
<main>
${body}
</main></body>
</html>
`,
  );
}

simplePage({
  title: "Subscribed",
  path: "/subscribed/",
  body: "<h1>You're subscribed</h1><p>Thanks. You'll get the weekly digest on Sundays. Every email has an unsubscribe link and a link to choose which plugins you hear about.</p><p><a href=\"/\">Back to the catalog</a></p>",
});
simplePage({
  title: "Erased",
  path: "/deleted/",
  body: "<h1>You're unsubscribed and your address is erased</h1><p>I've removed your email address completely, so nothing more will be sent. If you change your mind, you can sign up again from the home page.</p><p><a href=\"/\">Back to the catalog</a></p>",
});
simplePage({
  title: "Unsubscribed",
  path: "/unsubscribed/",
  body: "<h1>You're unsubscribed</h1><p>You won't get the weekly digest anymore. If that was a mistake, you can sign up again from the home page.</p><p><a href=\"/\">Back to the catalog</a></p>",
});
simplePage({
  title: "That link didn't work",
  path: "/subscription-problem/",
  body: "<h1>That link didn't work</h1><p>It may have expired (confirmation links last 7 days) or already been used. You can sign up again from the home page, or email <a href=\"mailto:troy@troystaylor.com\">troy@troystaylor.com</a> and I'll sort it out.</p><p><a href=\"/\">Back to the catalog</a></p>",
});
simplePage({
  title: "Privacy",
  path: "/privacy/",
  index: true,
  body: `<h1>Privacy</h1>
<p>Copilot Plugin Almanac is an unofficial community reference, run by Troy Taylor. It is not affiliated with or endorsed by Microsoft.</p>
<h2>Browsing the site</h2>
<p>The site sets no cookies and doesn't follow you around. It does count visits, anonymously, to learn which plugins are popular. When you open a page, search, use a filter, download a project or click a link that leaves the site, your browser sends a small event to Azure Application Insights. An event holds what happened (for example the plugin you viewed, or the words you searched for), the site you came from (such as www.google.com, never the full address), your browser and operating system type, and a random ID that groups one page visit's events. The ID lives only in the page's memory, is never written to your device, and is forgotten when you leave or reload the page. Your IP address is used to work out an approximate country and is then discarded, not stored. Events are kept for 90 days.</p>
<p>Don't type personal details into the search box. Search words are recorded, and I read them in aggregate to see what is missing from the catalog.</p>
<p>Nothing is recorded if your browser sends Do Not Track or Global Privacy Control. Visiting <a href="/?notrack=1">pluginalmanac.com/?notrack=1</a> turns counting off in this browser (<a href="/?notrack=0">?notrack=0</a> turns it back on).</p>
<p>The site is hosted on GitHub Pages, which keeps its own server logs under <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub's privacy statement</a>.</p>
<p>The most-viewed plugins of the past month are shown in a Popular plugins list on the home page, and the catalog can be sorted by popularity. These show only rankings, never visitor counts or anything about individuals.</p>
<h2>The weekly digest</h2>
<p><strong>Who is responsible:</strong> Troy Taylor, an individual, runs this site and decides how your data is used (the data controller). Contact: <a href="mailto:troy@troystaylor.com">troy@troystaylor.com</a>.</p>
<p><strong>What I collect:</strong> your email address, which plugins you chose (if you didn't ask for everything), when you signed up and confirmed, when you last changed your choice, which version of the signup wording you saw, and whether you are subscribed. To limit abuse of the form, I count recent requests against a short one-way hash of your IP address, and confirmation emails against a one-way hash of your email address. These counts are kept for up to three days. The IP address itself is not stored.</p>
<p><strong>Why, and on what basis:</strong> to send you the confirmation message and the weekly digest, limited to your chosen plugins (plus brand-new ones) if you chose any. The basis is your consent, which you give by submitting the form and then confirming through the link I email you. You can withdraw it at any time, and withdrawing does not affect anything done before. You can change your choice of plugins from the link in any digest. I don't use your address for anything else, and I don't sell or share it.</p>
<p><strong>How long I keep it:</strong> a signup you never confirm is erased after 30 days. A confirmed subscription is kept while you are subscribed. If you unsubscribe, I stop sending the digest and keep your address marked as unsubscribed (my legitimate interest in respecting your choice), until you ask me to erase it. You only get the digest again if you sign up and confirm again. If someone types your address into the form, you get at most a few emails a day asking you to confirm or approve, and nothing changes unless you do.</p>
<p><strong>Who handles it:</strong> Microsoft Azure acts as my processor. Your address is stored in Azure's US East 2 region, on a private network, and the emails are sent through Azure Communication Services. Because that is in the United States, your data leaves the European Economic Area and the UK. Microsoft's data protection terms cover the transfer.</p>
<h2>Your rights</h2>
<p>You can ask me for a copy of the data I hold about you, to correct it, to erase it, to restrict or object to its use, and to receive it in a portable format. You can withdraw consent whenever you like. Every email has an Unsubscribe link, and the page it opens also offers <em>Unsubscribe and erase my address</em>, which removes your address completely. I keep only a running count of how many people have unsubscribed and erased their address, with no address or other detail attached. You can also email <a href="mailto:troy@troystaylor.com">troy@troystaylor.com</a> and I will answer within a month. If you are unhappy with how I handle your data, you can complain to your local data protection authority.</p><h2>Questions</h2>
<p><a href="mailto:troy@troystaylor.com">troy@troystaylor.com</a></p>`,
});
simplePage({
  title: "For developers",
  path: "/developers/",
  index: true,
  body: `<h1>For developers</h1>
<p>The Almanac is built to be used from tools as well as from a browser. Everything here is read-only, needs no sign-in, and is <strong>unofficial</strong>: it is not affiliated with or endorsed by Microsoft, it is best-effort with no service-level agreement, and the data can lag the live catalog by a day. For anything that matters, check the publisher's own documentation.</p>

<h2>Ask it from an AI assistant (MCP)</h2>
<p>A public MCP server answers questions about the catalog. Endpoint: <code>https://mcp.pluginalmanac.com/api/mcp</code> (Streamable HTTP, no authentication). Tools: <code>search_plugins</code>, <code>get_plugin</code>, <code>get_skill_file</code> (reads a skill's SKILL.md or another listed file as text), <code>list_changes</code>, <code>list_categories</code> and <code>popular_plugins</code>.</p>
<p>Visual Studio Code, in <code>.vscode/mcp.json</code>:</p>
<pre><code>{ "servers": { "plugin-almanac": { "type": "http", "url": "https://mcp.pluginalmanac.com/api/mcp" } } }</code></pre>
<p>Claude Code:</p>
<pre><code>claude mcp add --transport http plugin-almanac https://mcp.pluginalmanac.com/api/mcp</code></pre>
<p>Any other MCP client that supports remote HTTP servers can use the same address.</p>

<h2>Teach your coding assistant to use it</h2>
<p>Two skills, <code>find-copilot-plugins</code> and <code>build-on-an-existing-plugin</code>, check the Almanac before you build and then start your project from a match. They work in GitHub Copilot CLI and Claude Code:</p>
<pre><code>copilot plugin marketplace add troystaylor/Copilot-Plugin-Almanac
copilot plugin install plugin-almanac@plugin-almanac

claude plugin marketplace add troystaylor/Copilot-Plugin-Almanac
claude plugin install plugin-almanac@plugin-almanac</code></pre>

<h2>Build a plugin with Work IQ Dev Tools (WIQD)</h2>
<p>Every plugin page has a <strong>Download .zip</strong> button that produces a project laid out the way <code>wiqd plugin create</code> writes it, and the commands to validate, provision and share it:</p>
<pre><code>wiqd plugin validate --mode source --env dev
wiqd auth login --interactive
wiqd plugin provision --env dev
wiqd plugin share --env dev --scope users --email you@yourcompany.com</code></pre>
<p>New to WIQD? <a href="https://microsoft.github.io/wiqd/getting-started/installation/">Install it</a> or read the <a href="https://microsoft.github.io/wiqd/getting-started/quickstart/">quickstart</a>.</p>

<h2>Search and scaffold from the WIQD CLI</h2>
<p>A WIQD extension adds <code>wiqd almanac search</code>, <code>show</code>, <code>changes</code> and <code>scaffold</code>, with no sign-in. <code>scaffold</code> builds a normal WIQD project from a catalog entry by running <code>wiqd plugin create</code>, <code>add connector</code> and <code>add skill</code>. It lives in <a href="https://github.com/troystaylor/Copilot-Plugin-Almanac/tree/main/wiqd-extension">wiqd-extension/</a> in the repository and is not published to npm yet, so install it from a clone using the steps in its README.</p>

<h2>The data files</h2>
<ul>
<li><a href="/data/catalog.json">/data/catalog.json</a>: every plugin and every removed plugin, with connectors, skills, versions and pages. About 3 MB.</li>
<li><a href="/archive/changes.json">/archive/changes.json</a>: the daily change log (new, updated, removed), kept for 120 days.</li>
<li><a href="/feed.xml">/feed.xml</a>: the same change log as an Atom feed, one entry per day with changes, for a feed reader or a flow.</li>
<li><a href="/archive/popularity.json">/archive/popularity.json</a>: the most visited plugins over the past 30 days, as an order only.</li>
<li><a href="/sitemap.xml">/sitemap.xml</a>: every page.</li>
</ul>
<p>Please cache these rather than fetching them on every request. Skill files belong to their publishers, except the community-written Salesforce skills (MIT), so check the terms before you reuse them.</p>

<h2>Contact</h2>
<p>Something wrong, or something you need? <a href="https://github.com/troystaylor/Copilot-Plugin-Almanac/issues">Open an issue</a> or email <a href="mailto:troy@troystaylor.com">troy@troystaylor.com</a>.</p>`,
});
const lastmod = String(catalog.generatedAt ?? "").slice(0, 10);
const urls = ["/", "/changelog/", "/privacy/", "/developers/", ...[...plugins, ...removed].map((p) => `/plugins/${p.slug}/`)];
write(
  join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${SITE}${u}</loc>${/^\d{4}-\d{2}-\d{2}$/.test(lastmod) ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`)
    .join("\n")}\n</urlset>\n`,
);

write(join(dist, "feed.xml"), renderFeed(changeLog, { site: SITE, hasPage: (slug) => pageSlugs.has(slug) }));

console.log(`Prerendered ${plugins.length} plugin pages and ${removed.length} removed-plugin pages, the home page, 404.html, sitemap.xml and feed.xml.`);
