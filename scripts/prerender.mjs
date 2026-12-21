// Runs after `vite build`. Turns the single-page app into something search engines can index:
//
//   dist/data/catalog.json        the catalog with the curated connectors merged in and a URL slug on each plugin
//   dist/plugins/<slug>/index.html  one page per plugin, with its own title, description and canonical URL, and the
//                                   plugin's details as plain HTML that the app replaces when it starts
//   dist/index.html               the same for the home page, with links to every plugin
//   dist/404.html                 the app shell, so an unknown address still loads the app
//   dist/sitemap.xml              every page
//
// Nothing here needs a server. GitHub Pages serves the files as they are.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { assignSlugs, mergeCurated } from "./lib/curated.mjs";
import { usDate } from "./lib/dates.mjs";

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
function page({ title, description, path, content }) {
  const url = `${SITE}${path}`;
  return shell
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${esc(description)}$2`)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(title)}$2`)
    .replace(/(<meta\s+property="og:description"\s+content=")[^"]*(")/, `$1${esc(description)}$2`)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`)
    .replace('<div id="root"></div>', `<div id="root">${content}</div>`);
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
  return `<main><p><a href="/">Copilot Plugin Almanac</a></p><h1>${esc(p.name)}</h1>${removedNote}<p>${esc(p.publisher)}</p><p>${esc(
    clip(p.description || p.shortDescription, 1500),
  )}</p>${p.docsUrl ? `<p><a href="${esc(p.docsUrl)}">Setup documentation on Microsoft Learn</a></p>` : ""}${connectors}${skills}</main>`;
}

const catalogPath = join(dist, "data", "catalog.json");
const curatedPath = join(dist, "curated", "admin-published-connectors.json");
const catalog = read(catalogPath);
const curated = existsSync(curatedPath) ? read(curatedPath).plugins : [];
const merged = mergeCurated(catalog, curated, (file) => existsSync(join(dist, "curated", "icons", file)));
// Plugins that have left the catalog stay on the site as history (see scripts/lib/archive.mjs).
const archivePath = join(dist, "archive", "removed.json");
const archived = existsSync(archivePath) ? read(archivePath) : [];
const { live: plugins, removed } = assignSlugs(merged.plugins, archived);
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
      content: pluginContent(p, p.removed ? plugins.find((l) => l.name.toLowerCase() === p.name.toLowerCase()) : undefined),
    }),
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

const lastmod = String(catalog.generatedAt ?? "").slice(0, 10);
const urls = ["/", ...[...plugins, ...removed].map((p) => `/plugins/${p.slug}/`)];
write(
  join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${SITE}${u}</loc>${/^\d{4}-\d{2}-\d{2}$/.test(lastmod) ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`)
    .join("\n")}\n</urlset>\n`,
);

console.log(`Prerendered ${plugins.length} plugin pages and ${removed.length} removed-plugin pages, the home page, 404.html and sitemap.xml.`);
