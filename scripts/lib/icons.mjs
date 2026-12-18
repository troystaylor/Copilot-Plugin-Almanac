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

/** Returns a Map of title ID to { iconUrl, privacyUrl, termsUrl } from the public Catalog. */
async function fetchPublicDetails() {
  let data;
  try {
    data = JSON.parse(await getText(await findSnapshotUrl()));
  } catch (e) {
    console.warn(`  Catalog snapshot unavailable (${e.message}); trying the CDN copy`);
    data = JSON.parse(await getText(CDN_CATALOG));
  }
  const titles = Array.isArray(data) ? data : Object.values(data).find(Array.isArray) ?? [];
  const index = new Map();
  for (const t of titles) {
    const id = t.titleId ?? t.id;
    if (!id) continue;
    index.set(id, { iconUrl: httpsUrl(t.iconUrl), privacyUrl: httpsUrl(t.privacyUrl), termsUrl: httpsUrl(t.termsOfUseUrl) });
  }
  return index;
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
 * a usable logo keep no iconUrl, so the site shows its letter tile.
 */
export async function addPublicDetails(plugins, dataDir, { concurrency = 8 } = {}) {
  const iconDir = join(dataDir, "icons");
  mkdirSync(iconDir, { recursive: true });
  for (const f of readdirSync(iconDir)) rmSync(join(iconDir, f));

  const index = await fetchPublicDetails();
  for (const p of plugins) {
    const d = index.get(p.id);
    p.privacyUrl = d?.privacyUrl;
    p.termsUrl = d?.termsUrl;
    delete p.iconUrl;
  }

  const queue = plugins.filter((p) => index.get(p.id)?.iconUrl);
  let next = 0;
  let saved = 0;
  let bytes = 0;
  const failures = [];

  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (next < queue.length) {
        const p = queue[next++];
        try {
          const png = await downloadPng(index.get(p.id).iconUrl);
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
