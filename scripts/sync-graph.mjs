// Syncs the tenant's Copilot plugin catalog from Microsoft Graph into the Almanac data file.
//
//   node scripts/sync-graph.mjs [--env-file <path>] [--out <dir>] [--concurrency 6] [--limit N]
//                               [--include-private] [--no-icons] [--no-learn]
//
// Reads TENANT_ID, CLIENT_ID and CLIENT_SECRET from the environment (or --env-file). With --managed-identity
// (or MANAGED_IDENTITY=1) it signs in as the managed identity of the Azure job it runs in instead. The identity
// needs the CopilotPackages.Read.All application permission with admin consent.
//
// The output contains only catalog content. Tenant governance fields (availability, usage, owners) and
// connector vault references (which encode tenant and app IDs) are never copied.
import { readFileSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { addPublicDetails } from "./lib/icons.mjs";
import { addSiteIcons } from "./lib/site-icons.mjs";
import { addSkillSources } from "./lib/skill-sources.mjs";
import { fetchAdminPublishedConnectors, mergeAdminPublished } from "./lib/learn-connectors.mjs";
import { getManagedIdentityToken } from "./lib/azure-auth.mjs";
import { labelTags } from "./lib/categories.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2));
const outDir = resolve(args.out ?? join(here, "..", "public", "data"));
const concurrency = Number(args.concurrency ?? 6);
const limit = args.limit ? Number(args.limit) : Infinity;
const includePrivate = args["include-private"] === true;

// Admin-published federated connectors are first-party entries that Microsoft publishes for these vendors.
const FCC_NAMES = new Set(["benchling", "salesforce", "servicenow", "snowflake"]);

/** The admin-published connectors are classed as tenant "lob" or "shared" packages but published by Microsoft. */
const isAdminPublished = (p) =>
  FCC_NAMES.has(String(p.displayName).toLowerCase()) && p.publisher === "Microsoft Corporation";

const GRAPH = "https://graph.microsoft.com/beta/copilot/admin/catalog/packages";

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

const useManagedIdentity = args["managed-identity"] === true || process.env.MANAGED_IDENTITY === "1";

function loadEnv() {
  const env = { ...process.env };
  if (useManagedIdentity) return env;
  if (args["env-file"]) {
    for (const line of readFileSync(resolve(args["env-file"]), "utf8").split(/\r?\n/)) {
      const i = line.indexOf("=");
      if (i > 0 && !line.startsWith("#")) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  for (const k of ["TENANT_ID", "CLIENT_ID", "CLIENT_SECRET"]) {
    if (!env[k]) throw new Error(`Missing ${k}. Set it in the environment or pass --env-file.`);
  }
  return env;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Graph {
  constructor(env) {
    this.env = env;
    this.token = null;
    this.expires = 0;
  }

  async getToken() {
    if (this.token && Date.now() < this.expires - 5 * 60_000) return this.token;

    if (useManagedIdentity) {
      const { token, expiresOn } = await getManagedIdentityToken("https://graph.microsoft.com");
      this.token = token;
      this.expires = expiresOn;
      return token;
    }

    // A new client secret can take up to a minute to propagate.
    for (let attempt = 0; attempt < 12; attempt++) {
      const r = await fetch(`https://login.microsoftonline.com/${this.env.TENANT_ID}/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: this.env.CLIENT_ID,
          client_secret: this.env.CLIENT_SECRET,
          scope: "https://graph.microsoft.com/.default",
          grant_type: "client_credentials",
        }),
      });
      const body = await r.json();
      if (body.access_token) {
        this.token = body.access_token;
        this.expires = Date.now() + body.expires_in * 1000;
        return this.token;
      }
      const retryable = /AADSTS7000215|AADSTS7000222|AADSTS700016/.test(JSON.stringify(body));
      if (!retryable || attempt === 11) throw new Error(`Token request failed: ${body.error_description?.split("\r")[0] ?? r.status}`);
      await sleep(10_000);
    }
  }

  async get(url) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const r = await fetch(url, { headers: { Authorization: `Bearer ${await this.getToken()}` } });
      if (r.ok) return r.json();
      if (r.status === 401) {
        this.token = null;
        continue;
      }
      if (r.status === 429 || r.status >= 500) {
        const wait = Number(r.headers.get("retry-after")) * 1000 || Math.min(30_000, 1000 * 2 ** attempt);
        await sleep(wait);
        continue;
      }
      throw new Error(`GET ${url.replace(/\?.*/, "")} failed: ${r.status}`);
    }
    throw new Error(`GET ${url.replace(/\?.*/, "")} failed after retries`);
  }
}

function plainText(html, max) {
  const text = String(html ?? "")
    .replace(/<(br|\/p|\/li|\/h\d)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(" "));
  return `${cut.slice(0, stop > max * 0.6 ? stop : max).replace(/[\s,;:.-]+$/, "")}…`;
}

const humanize = (id) =>
  id
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/\s+/)
    .map((w, i) => (i === 0 || w === w.toUpperCase() ? w : w.toLowerCase()))
    .join(" ");

function parseDefinition(element) {
  try {
    return typeof element.definition === "string" ? JSON.parse(element.definition) : element.definition;
  } catch {
    return null;
  }
}

/** Skills that ship with a plugin are published on Microsoft's public skill CDN; keep only that location. */
function publicSkillPath(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === "https:" && u.hostname === "res.cdn.office.net" ? u.href.replace(/\/+$/, "") : undefined;
  } catch {
    return undefined;
  }
}

function normalize(detail) {
  const groups = Object.fromEntries((detail.elementDetails ?? []).map((g) => [g.elementType, g.elements ?? []]));

  const skills = (groups.AgentSkills ?? [])
    .map(parseDefinition)
    .filter((d) => d?.frontmatter?.name)
    .map((d) => ({
      folder: d.folder ?? `skills/${d.frontmatter.name}`,
      name: d.frontmatter.name,
      description: d.frontmatter.description ?? "",
      sourceUrl: publicSkillPath(d.microsoftmatter?.public_skill_path),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const connectors = (groups.AgentConnectors ?? [])
    .map((el) => ({ el, def: parseDefinition(el) }))
    .filter(({ def }) => def)
    .map(({ el, def }) => ({
      id: def.id ?? el.id,
      displayName: def.displayName ?? def.id ?? el.id,
      description: def.description ?? "",
      mcpServerUrl: def.toolSource?.remoteMcpServer?.mcpServerUrl ?? null,
      authType: def.toolSource?.remoteMcpServer?.authorization?.type ?? null,
    }));

  const name = detail.displayName;
  const publisherType = isAdminPublished(detail) ? "fcc" : detail.type === "firstParty" ? "microsoft" : "partner";
  const shortDescription = plainText(detail.shortDescription, 200);

  return {
    id: detail.id,
    name,
    publisher: detail.publisher ?? "",
    publisherType,
    shortDescription,
    description: plainText(detail.longDescription, 700) || shortDescription,
    tags: labelTags((detail.categories ?? []).map(humanize)),
    connectors,
    skills,
    version: detail.version ?? undefined,
    updated: detail.lastModifiedDateTime ?? undefined,
    source: "graph",
  };
}

async function mapLimit(items, n, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

async function main() {
  const graph = new Graph(loadEnv());

  console.log("Listing packages...");
  let url = `${GRAPH}?$filter=${encodeURIComponent("elementTypes/any(e:e eq 'ToolPlugins')")}`;
  const listed = [];
  while (url) {
    const page = await graph.get(url);
    listed.push(...page.value);
    url = page["@odata.nextLink"];
    console.log(`  ${listed.length} packages`);
  }

  const wanted = listed
    .filter((p) => p.elementTypes?.some((t) => t === "AgentSkills" || t === "AgentConnectors"))
    .filter((p) => includePrivate || p.type === "firstParty" || p.type === "thirdParty" || isAdminPublished(p))
    .slice(0, limit);
  console.log(`Fetching details for ${wanted.length} plugins (of ${listed.length} listed)...`);

  let done = 0;
  const failures = [];
  const plugins = (
    await mapLimit(wanted, concurrency, async (p) => {
      try {
        const detail = await graph.get(`${GRAPH}/${encodeURIComponent(p.id)}`);
        if (++done % 50 === 0) console.log(`  ${done}/${wanted.length}`);
        return normalize(detail);
      } catch (e) {
        failures.push({ id: p.id, name: p.displayName, error: e.message });
        return null;
      }
    })
  ).filter((p) => p && (p.skills.length || p.connectors.length));

  plugins.sort((a, b) => a.name.localeCompare(b.name));

  console.log("Reading published skill files...");
  const sources = await addSkillSources(plugins, concurrency);
  console.log(`  ${sources.withFiles} of ${sources.total} skills have published files (${sources.files} files)`);

  if (args["no-learn"] !== true) {
    console.log("Reading the admin-published connectors from Microsoft Learn...");
    try {
      const learn = await fetchAdminPublishedConnectors();
      const merged = mergeAdminPublished(plugins, learn);
      console.log(`  ${learn.length} connectors documented: ${merged.added} added, ${merged.linked} already in the catalog`);
    } catch (e) {
      // The site keeps a curated copy of these entries, so a failed read only makes them stale for a night.
      console.warn(`  Learn connectors skipped: ${e.message}`);
    }
  }

  if (args["no-icons"] !== true) {
    console.log("Adding logos and publisher links...");
    try {
      const icons = await addPublicDetails(plugins, outDir);
      console.log(`  ${icons.saved} logos saved, ${icons.withoutLogo} plugins without a logo`);
      const site = await addSiteIcons(plugins, outDir);
      console.log(`  ${site.found} of ${site.tried} remaining plugins got their publisher's website icon`);
    } catch (e) {
      console.warn(`  Logos skipped: ${e.message}`);
    }
  }

  mkdirSync(outDir, { recursive: true });
  const target = join(outDir, "catalog.json");
  const temp = `${target}.tmp`;
  writeFileSync(temp, JSON.stringify({ generatedAt: new Date().toISOString(), plugins }, null, 2));
  renameSync(temp, target);

  const skills = plugins.reduce((n, p) => n + p.skills.length, 0);
  const withUrl = plugins.reduce((n, p) => n + p.connectors.filter((c) => c.mcpServerUrl).length, 0);
  console.log(`Wrote ${target}`);
  console.log(`${plugins.length} plugins, ${skills} skills, ${withUrl} connectors with an MCP URL, ${failures.length} failures`);
  for (const f of failures.slice(0, 10)) console.log(`  failed: ${f.name} (${f.id}): ${f.error}`);
  if (failures.length > wanted.length * 0.05) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`Sync failed: ${e.message}`);
  process.exit(1);
});
