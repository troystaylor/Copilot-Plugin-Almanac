// Publisher logos and links for the Almanac.
//
// Microsoft Graph returns no icons or publisher links, so these come from the public Copilot Plugin Catalog
// data, which uses the same title IDs. Only the icon URL and the publisher's privacy and terms links are read.
// Each logo is downloaded and stored next to the catalog so the site serves it itself (behind sign-in)
// instead of linking to another host.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const EXPLORE = "https://www.microsoft.com/en-us/copilot/features/plugins/";
const CDN_CATALOG = "https://res.cdn.office.net/taos-platsvcs-controlplane/public-metadata/public-catalog.json";
const HEADERS = { "User-Agent": "copilot-plugin-almanac-icon-sync" };
const MAX_ICON_BYTES = 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

async function getText(url) {
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`GET ${url} failed: ${r.status}`);
  return r.text();
}

/** Finds the Catalog's current data snapshot, whose file name changes whenever it is republished. */
async function findSnapshotUrl() {
  const html = await getText(`${EXPLORE}explore`);
  const script = html.match(/src="(\/en-us\/copilot\/features\/plugins\/static\/index-[^"]+\.js)"/)?.[1];
  if (!script) throw new Error("Could not find the Catalog's script");
  const code = await getText(`https://www.microsoft.com${script}`);
  const file = code.match(/"data\/public-titles\.json":"(data\/public-titles\.[0-9a-f]+\.json)"/)?.[1];
  if (!file) throw new Error("Could not find the Catalog's data file name");
  return `${EXPLORE}${file}`;
}

const httpsUrl = (value) => (typeof value === "string" && /^https:\/\//.test(value) ? value : undefined);

/**
 * Returns the public Catalog's details by title ID, and by lowercase name for the titles Microsoft publishes.
 * The name lookup is for the entries read from Microsoft Learn, which have no Graph title ID.
 */
async function fetchPublicDetails() {
  // The website snapshot and the CDN copy are published separately and each lags new plugins by different amounts, so
  // both are read and a title found in either is used. The snapshot wins when a title is in both.
  const sources = [
    ["snapshot", async () => getText(await findSnapshotUrl())],
    ["CDN copy", () => getText(CDN_CATALOG)],
  ];
  const byId = new Map();
  const byMicrosoftName = new Map();
  let loaded = 0;
  for (const [label, read] of sources) {
    let data;
    try {
      data = JSON.parse(await read());
    } catch (e) {
      console.warn(`  Catalog ${label} unavailable (${e.message})`);
      continue;
    }
    loaded++;
    const titles = Array.isArray(data) ? data : Object.values(data).find(Array.isArray) ?? [];
    for (const t of titles) {
      const id = t.titleId ?? t.id;
      if (!id) continue;
      const details = { iconUrl: httpsUrl(t.iconUrl), privacyUrl: httpsUrl(t.privacyUrl), termsUrl: httpsUrl(t.termsOfUseUrl) };
      if (!byId.has(id)) byId.set(id, details);
      const name = typeof t.name === "string" ? t.name.toLowerCase() : "";
      if (t.publisher === "Microsoft Corporation" && name && !byMicrosoftName.has(name)) byMicrosoftName.set(name, details);
    }
  }
  if (loaded === 0) throw new Error("Neither copy of the public Catalog could be read");
  return { byId, byMicrosoftName };
}

async function downloadPng(url) {
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_ICON_BYTES) throw new Error(`unexpected size ${bytes.length}`);
  if (!PNG_SIGNATURE.every((b, i) => bytes[i] === b)) throw new Error("not a PNG");
  return bytes;
}

/**
 * Downloads logos into <dataDir>/icons/<id>.png, sets plugin.iconUrl to the static path the site serves
 * them from, and copies the publisher's privacy and terms links when the public Catalog has them. Plugins without
 * a usable logo keep no iconUrl, so the site shows its own icon.
 */
export async function addPublicDetails(plugins, dataDir, { concurrency = 8 } = {}) {
  const iconDir = join(dataDir, "icons");
  mkdirSync(iconDir, { recursive: true });
  for (const f of readdirSync(iconDir)) rmSync(join(iconDir, f));

  const { byId, byMicrosoftName } = await fetchPublicDetails();
  const detailsFor = (p) => {
    const byTitle = byId.get(p.id);
    if (byTitle || p.source !== "learn") return byTitle;
    // Salesforce is published in the Catalog as "Salesforce MCP Server".
    const name = p.name.toLowerCase();
    return byMicrosoftName.get(name) ?? byMicrosoftName.get(`${name} mcp server`);
  };
  const details = new Map(plugins.map((p) => [p, detailsFor(p)]));
  for (const p of plugins) {
    const d = details.get(p);
    p.privacyUrl = d?.privacyUrl;
    p.termsUrl = d?.termsUrl;
    delete p.iconUrl;
  }

  const queue = plugins.filter((p) => details.get(p)?.iconUrl);
  let next = 0;
  let saved = 0;
  let bytes = 0;
  const failures = [];

  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (next < queue.length) {
        const p = queue[next++];
        try {
          const png = await downloadPng(details.get(p).iconUrl);
          writeFileSync(join(iconDir, `${p.id}.png`), png);
          p.iconUrl = `/data/icons/${encodeURIComponent(p.id)}.png`;
          saved++;
          bytes += png.length;
        } catch (e) {
          failures.push(`${p.name}: ${e.message}`);
        }
      }
    }),
  );

  return { saved, bytes, withoutLogo: plugins.length - saved, failures };
}
