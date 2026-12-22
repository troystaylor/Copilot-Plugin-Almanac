// A stand-in logo for plugins the public Catalog has not listed yet: the icon on the website of the company that runs the
// plugin's MCP server.
//
// This is a guess. The MCP server's host is not always the brand's own site, so hosts of generic platforms are skipped
// and an icon must be a reasonably large, roughly square PNG. A logo from the public Catalog (see icons.mjs) always wins,
// because this only runs for plugins that have none, and the files are rebuilt on every sync.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const HEADERS = { "User-Agent": "copilot-plugin-almanac-icon-sync", Accept: "text/html,image/png,*/*" };
const MAX_ICON_BYTES = 1024 * 1024;
const MAX_HTML_BYTES = 512 * 1024;
const MIN_SIZE = 48;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

// Hosts that belong to a hosting or cloud platform rather than to the plugin's publisher.
const GENERIC_HOSTS = [
  "azurewebsites.net", "azure-api.net", "azurecontainerapps.io", "azure.com", "cloudapp.azure.com", "windows.net",
  "microsoft.com", "cloud.microsoft", "office.com", "office.net", "powerplatform.com", "dynamics.com",
  "vercel.app", "netlify.app", "herokuapp.com", "onrender.com", "railway.app", "fly.dev", "workers.dev", "pages.dev",
  "amazonaws.com", "cloudfront.net", "run.app", "cloudfunctions.net", "googleusercontent.com", "ngrok.io", "ngrok.app",
  "github.io", "supabase.co", "trycloudflare.com", "loca.lt", "lovable.app", "replit.app", "repl.co",
];
const TWO_PART_SUFFIXES = new Set(["co.uk", "com.au", "co.nz", "co.jp", "com.br", "co.in", "com.sg", "co.za"]);

const isGeneric = (host) => GENERIC_HOSTS.some((g) => host === g || host.endsWith(`.${g}`));

/** The host to try first, then its parent domain (mcp.example.com becomes example.com). Empty for hosts that can't be the brand's. */
export function candidateHosts(mcpUrl) {
  let host;
  try {
    host = new URL(String(mcpUrl).replace(/\{[^}]*\}/g, "x")).hostname.toLowerCase();
  } catch {
    return [];
  }
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || host === "localhost" || isGeneric(host)) return [];
  const labels = host.split(".");
  const keep = TWO_PART_SUFFIXES.has(labels.slice(-2).join(".")) ? 3 : 2;
  const parent = labels.length > keep ? labels.slice(-keep).join(".") : null;
  return [...new Set([parent, host].filter(Boolean))];
}

/** Width and height of a PNG, read from its header. */
export function pngSize(bytes) {
  if (bytes.length < 24 || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

const fits = (size) => size && size.width >= MIN_SIZE && size.height >= MIN_SIZE && size.width / size.height > 0.8 && size.width / size.height < 1.25;

async function get(url, accept) {
  const r = await fetch(url, { headers: { ...HEADERS, Accept: accept }, redirect: "follow", signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (!/^https:\/\//.test(r.url)) throw new Error("redirected away from https");
  return r;
}

/** Icon links in a page, best first: Apple touch icons, then the largest declared sizes. */
export function iconLinks(html, baseUrl) {
  const found = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /rel\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    if (!/\bicon\b/.test(rel)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href || /\.(svg|ico)(\?|$)/i.test(href) || href.startsWith("data:")) continue;
    const size = Number(/sizes\s*=\s*["'](\d+)x\d+["']/i.exec(tag)?.[1] ?? 0);
    try {
      found.push({ url: new URL(href, baseUrl).href, score: (rel.includes("apple-touch") ? 1000 : 0) + size });
    } catch {
      // ignore a link that is not a valid address
    }
  }
  return found.sort((a, b) => b.score - a.score).map((f) => f.url);
}

async function findIcon(host) {
  const base = `https://${host}/`;
  const urls = [];
  try {
    const page = await get(base, "text/html");
    const html = (await page.text()).slice(0, MAX_HTML_BYTES);
    urls.push(...iconLinks(html, page.url));
  } catch {
    // fall back to the usual file names below
  }
  urls.push(`${base}apple-touch-icon.png`, `${base}favicon.png`);
  for (const url of [...new Set(urls)].slice(0, 5)) {
    try {
      const r = await get(url, "image/png,image/*");
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length === 0 || bytes.length > MAX_ICON_BYTES) continue;
      if (fits(pngSize(bytes))) return bytes;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/**
 * Fills in `iconUrl` for plugins that still have none, saving the file as <dataDir>/icons/<id>.png like the Catalog logos.
 * Returns how many were found.
 */
export async function addSiteIcons(plugins, dataDir, { concurrency = 6 } = {}) {
  const queue = plugins.filter((p) => !p.iconUrl && p.source !== "learn" && p.connectors?.length);
  const byHost = new Map();
  let next = 0;
  let found = 0;

  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (next < queue.length) {
        const p = queue[next++];
        const hosts = candidateHosts(p.connectors[0].mcpServerUrl ?? p.connectors[0].mcpUrlPattern);
        for (const host of hosts) {
          if (!byHost.has(host)) byHost.set(host, findIcon(host));
          const bytes = await byHost.get(host);
          if (!bytes) continue;
          writeFileSync(join(dataDir, "icons", `${p.id}.png`), bytes);
          p.iconUrl = `/data/icons/${encodeURIComponent(p.id)}.png`;
          found++;
          break;
        }
      }
    }),
  );
  return { found, tried: queue.length };
}
