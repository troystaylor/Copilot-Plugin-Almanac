// A public, read-only, stateless MCP server over the Almanac's published data (catalog, change log, popularity).
// This module holds the data layer (cached fetches of the three public JSON files), the six tools and the JSON-RPC
// protocol handling. src/functions/mcp.js is the thin HTTP wrapper around it. No storage, no secrets, no new dependencies.

const SERVER_INFO = { name: "copilot-plugin-almanac", title: "Copilot Plugin Almanac", version: "1.1.0" };
const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS =
  "Read-only directory of Microsoft Copilot plugins (their MCP connectors and skills), from pluginalmanac.com. " +
  "Use search_plugins to find plugins, get_plugin for full detail on one (including related plugins), " +
  "get_skill_file to read a skill's instructions, list_changes for what is new or updated, " +
  "list_categories for the category names and popular_plugins for the most visited plugins.";

const CACHE_TTL_MS = 5 * 60_000;
const RETRY_AFTER_FAILURE_MS = 30_000;
const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT = "almanac-mcp";
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 60_000;
const MAX_STRING = 200;
const DAY_MS = 86_400_000;

// Skill files are read only from places the Almanac already trusts: the Microsoft CDN that hosts publishers' skill
// files, and the instruction files the Almanac itself serves.
const SKILL_FILE_HOSTS = ["https://res.cdn.office.net/"];
const CURATED_SKILLS_PATH = "/curated/skills/";
const MAX_SKILL_FILE_BYTES = 1_000_000;
const MAX_SKILL_CONTENT_BYTES = 25_000;

const PUBLISHER_TYPES = ["microsoft", "partner", "fcc"];
const SORTS = ["updated", "name", "popular", "added", "skills"];

const siteUrl = () => (process.env.ALMANAC_SITE_URL || "https://pluginalmanac.com").replace(/\/+$/, "");

// ---------- errors ----------

/** The caller's input was wrong: becomes a JSON-RPC -32602 error. */
class InvalidParams extends Error {}
/** The public data could not be fetched and there is no earlier copy: becomes a tool-level error. */
class DataUnavailable extends Error {}

// ---------- data layer ----------

const DOCUMENTS = {
  catalog: { path: "/data/catalog.json", valid: (v) => v && typeof v === "object" && Array.isArray(v.plugins), optional: false },
  changes: { path: "/archive/changes.json", valid: Array.isArray, optional: false },
  popularity: { path: "/archive/popularity.json", valid: (v) => v && typeof v === "object" && !Array.isArray(v), optional: true },
};

/**
 * Cached access to the three public documents. Each is kept in memory for `ttlMs` and refetched lazily. If a refetch
 * fails and an earlier copy exists, that copy is served and the next attempt waits 30 seconds. Concurrent callers
 * share one fetch. The popularity file is optional: when missing or unreachable with no copy, it reads as null.
 */
function createDataSource({ fetchImpl, now = () => Date.now(), baseUrl, ttlMs = CACHE_TTL_MS, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  const cache = new Map();
  const inflight = new Map();

  async function fetchJson(name) {
    const doc = DOCUMENTS[name];
    const doFetch = fetchImpl ?? globalThis.fetch;
    const url = `${baseUrl ? baseUrl() : siteUrl()}${doc.path}`;
    const res = await doFetch(url, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404 && doc.optional) return { missing: true };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_DOCUMENT_BYTES) throw new Error("document too large");
    const value = JSON.parse(text);
    if (!doc.valid(value)) throw new Error("unexpected document shape");
    return { value };
  }

  async function refresh(name) {
    const entry = cache.get(name);
    try {
      const { value, missing } = await fetchJson(name);
      cache.set(name, { value: missing ? null : value, at: now() });
      return missing ? null : value;
    } catch {
      if (entry) {
        // Serve the stale copy and hold off retrying for a short while.
        entry.at = now() - ttlMs + RETRY_AFTER_FAILURE_MS;
        return entry.value;
      }
      if (DOCUMENTS[name].optional) {
        cache.set(name, { value: null, at: now() - ttlMs + RETRY_AFTER_FAILURE_MS });
        return null;
      }
      throw new DataUnavailable("The Almanac data could not be loaded right now. Try again in a minute.");
    }
  }

  async function load(name) {
    const entry = cache.get(name);
    if (entry && now() - entry.at < ttlMs) return entry.value;
    if (!inflight.has(name)) inflight.set(name, refresh(name).finally(() => inflight.delete(name)));
    return inflight.get(name);
  }

  return {
    getCatalog: () => load("catalog"),
    getChanges: () => load("changes"),
    getPopularity: () => load("popularity"),
    /** One skill file as UTF-8 text. Redirects are refused so a trusted address cannot lead somewhere else. */
    async getText(url) {
      const doFetch = fetchImpl ?? globalThis.fetch;
      const res = await doFetch(url, {
        method: "GET",
        headers: { "User-Agent": USER_AGENT, Accept: "text/markdown, text/plain, */*" },
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (Number(res.headers?.get?.("content-length")) > MAX_SKILL_FILE_BYTES) throw new Error("file too large");
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > MAX_SKILL_FILE_BYTES) throw new Error("file too large");
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    },
    now: () => new Date(now()),
    reset() {
      cache.clear();
      inflight.clear();
    },
  };
}

/** The process-wide source used by the deployed function. */
const defaultDataSource = createDataSource();

// ---------- helpers ----------

const str = (v) => (typeof v === "string" ? v : "");
const arr = (v) => (Array.isArray(v) ? v : []);
const slugOf = (p) => str(p.slug) || str(p.id);
const pageUrl = (slug) => `${siteUrl()}/plugins/${encodeURIComponent(slug)}/`;
const oneLine = (s) => str(s).replace(/\s+/g, " ").trim();
const clip = (s, n) => {
  const t = oneLine(s);
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`;
};
const dateOnly = (s) => (str(s).match(/^\d{4}-\d{2}-\d{2}/) ?? [""])[0];
const byteLength = (s) => Buffer.byteLength(s, "utf8");
const isQuiet = (reasons) => arr(reasons).every((r) => /^republished/.test(str(r)));

function indexCatalog(catalog) {
  const live = arr(catalog.plugins).filter((p) => p && typeof p === "object");
  const removed = arr(catalog.removed).filter((p) => p && typeof p === "object");
  return { live, removed };
}

// ---------- argument validation ----------

function readArgs(args, spec) {
  if (args === undefined || args === null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) throw new InvalidParams("arguments must be an object");
  const out = {};
  for (const [key, rule] of Object.entries(spec)) {
    let v = args[key];
    if (v === undefined || v === null) {
      if (rule.required) throw new InvalidParams(`${key} is required`);
      if (rule.default !== undefined) out[key] = rule.default;
      continue;
    }
    if (rule.type === "string") {
      if (typeof v !== "string") throw new InvalidParams(`${key} must be a string`);
      v = v.trim();
      if (v.length > MAX_STRING) throw new InvalidParams(`${key} must be at most ${MAX_STRING} characters`);
      if (rule.enum && v !== "" && !rule.enum.includes(v)) throw new InvalidParams(`${key} must be one of: ${rule.enum.join(", ")}`);
      if (rule.required && v === "") throw new InvalidParams(`${key} must not be empty`);
      if (v === "") {
        if (rule.default !== undefined) out[key] = rule.default;
        continue;
      }
    } else if (rule.type === "integer") {
      if (typeof v !== "number" || !Number.isInteger(v)) throw new InvalidParams(`${key} must be an integer`);
      if (v < rule.min || v > rule.max) throw new InvalidParams(`${key} must be between ${rule.min} and ${rule.max}`);
    } else if (rule.type === "boolean") {
      if (typeof v !== "boolean") throw new InvalidParams(`${key} must be true or false`);
    }
    out[key] = v;
  }
  return out;
}

// ---------- response building ----------

/** A tool result: readable text plus the same facts as structured data. */
function result(text, structured, isError = false) {
  const r = { content: [{ type: "text", text }], structuredContent: structured };
  if (isError) r.isError = true;
  return r;
}
const toolError = (message) => result(message, { error: message }, true);

const sizeOf = (r) => byteLength(r.content[0].text) + byteLength(JSON.stringify(r.structuredContent));

/** Renders with `render(n)` for the largest n (down from `total`) whose response fits the size budget. */
function fitByCount(total, render) {
  let n = total;
  for (;;) {
    const r = render(n);
    if (n <= 0 || sizeOf(r) <= MAX_RESPONSE_BYTES) return r;
    n = n > 10 ? Math.floor(n * 0.8) : n - 1;
  }
}

// ---------- plugin summaries ----------

function summarize(p) {
  const slug = slugOf(p);
  const s = {
    name: str(p.name),
    slug,
    publisher: str(p.publisher),
    publisherType: str(p.publisherType),
    shortDescription: clip(p.shortDescription, 300),
    tags: arr(p.tags).filter((t) => typeof t === "string"),
    version: str(p.version) || null,
    updated: str(p.updated) || null,
    skillCount: arr(p.skills).length,
    mcpConnectorCount: arr(p.connectors).length,
    url: pageUrl(slug),
  };
  if (p.removed && typeof p.removed === "object") s.removed = { on: str(p.removed.on) || null, lastSeen: str(p.removed.lastSeen) || null };
  return s;
}

function summaryLine(s, i) {
  const bits = [`${s.publisher} (${s.publisherType})`];
  if (s.version) bits.push(`v${s.version}`);
  if (s.updated) bits.push(`updated ${dateOnly(s.updated)}`);
  bits.push(`${s.mcpConnectorCount} MCP, ${s.skillCount} skills`);
  if (s.removed) bits.push(`REMOVED${s.removed.on ? ` ${s.removed.on}` : ""}`);
  return `${i + 1}. ${s.name} [${s.slug}] - ${bits.join(" · ")}\n   ${s.shortDescription}\n   ${s.url}`;
}

// ---------- tools ----------

const matchesQuery = (plugin, q) => {
  if (!q) return true;
  const hay = [
    str(plugin.name),
    str(plugin.publisher),
    str(plugin.shortDescription),
    ...arr(plugin.tags).filter((t) => typeof t === "string"),
    ...arr(plugin.skills).flatMap((s) => [str(s?.name), str(s?.description)]),
  ]
    .join(" ")
    .toLowerCase();
  return q.toLowerCase().split(/\s+/).every((term) => hay.includes(term));
};

function comparator(sort, rank) {
  const byName = (a, b) => str(a.name).localeCompare(str(b.name));
  const byUpdated = (a, b) => str(b.updated).localeCompare(str(a.updated));
  if (sort === "name") return byName;
  if (sort === "added") return (a, b) => str(b.addedOn).localeCompare(str(a.addedOn)) || byUpdated(a, b) || byName(a, b);
  if (sort === "popular") {
    const place = (p) => rank.get(slugOf(p)) ?? Number.MAX_SAFE_INTEGER;
    return (a, b) => place(a) - place(b) || byUpdated(a, b) || byName(a, b);
  }
  if (sort === "skills") return (a, b) => arr(b.skills).length - arr(a.skills).length || byName(a, b);
  return (a, b) => byUpdated(a, b) || byName(a, b);
}

const popularityOrder = (pop) => [...new Set([...arr(pop?.top), ...arr(pop?.order)].filter((s) => typeof s === "string"))];

async function searchPlugins(args, ds) {
  const a = readArgs(args, {
    query: { type: "string" },
    publisherType: { type: "string", enum: PUBLISHER_TYPES },
    category: { type: "string" },
    sort: { type: "string", enum: SORTS, default: "updated" },
    limit: { type: "integer", min: 1, max: 25, default: 10 },
    includeRemoved: { type: "boolean", default: false },
    hasMcpServer: { type: "boolean" },
    hasSkills: { type: "boolean" },
  });
  const catalog = await ds.getCatalog();
  const { live, removed } = indexCatalog(catalog);
  let pool = live;
  if (a.includeRemoved) {
    const seen = new Set(live.map(slugOf));
    pool = [...live, ...removed.filter((p) => !seen.has(slugOf(p)))];
  }
  const category = a.category?.toLowerCase();
  const matched = pool.filter(
    (p) =>
      (!a.publisherType || p.publisherType === a.publisherType) &&
      (!category || arr(p.tags).some((t) => typeof t === "string" && t.toLowerCase() === category)) &&
      (!a.hasMcpServer || arr(p.connectors).length > 0) &&
      (!a.hasSkills || arr(p.skills).length > 0) &&
      matchesQuery(p, a.query ?? ""),
  );
  let popularityNote = "";
  let rank = new Map();
  if (a.sort === "popular") {
    const order = popularityOrder(await ds.getPopularity());
    rank = new Map(order.map((s, i) => [s, i]));
    if (order.length === 0) popularityNote = "Popularity data is not available, so ties fall back to most recently updated.";
  }
  const top = matched.sort(comparator(a.sort, rank)).slice(0, a.limit).map(summarize);
  const filters = [a.query && `query "${a.query}"`, a.publisherType && `publisherType ${a.publisherType}`, a.category && `category "${a.category}"`, a.hasMcpServer && "has an MCP server", a.hasSkills && "has skills"]
    .filter(Boolean)
    .join(", ");

  return fitByCount(top.length, (n) => {
    const shown = top.slice(0, n);
    const truncated = n < top.length;
    const head = `${matched.length} plugin${matched.length === 1 ? "" : "s"} matched${filters ? ` (${filters})` : ""}, sorted by ${a.sort}; showing ${shown.length}.`;
    const notes = [popularityNote, truncated ? `Output was shortened to fit the size limit; ${top.length - n} more result(s) omitted. Narrow the search for the rest.` : "", matched.length > top.length ? "Raise limit (max 25) or narrow the query to see others." : ""].filter(Boolean);
    const text = [head, ...shown.map(summaryLine), ...notes].join("\n");
    return result(text, { total: matched.length, returned: shown.length, truncated, sort: a.sort, plugins: shown, ...(popularityNote && { note: popularityNote }) });
  });
}

function findPlugin(catalog, needle) {
  const { live, removed } = indexCatalog(catalog);
  const all = [...live, ...removed];
  const key = needle.toLowerCase();
  const bySlug = all.find((p) => slugOf(p).toLowerCase() === key);
  if (bySlug) return { plugin: bySlug, others: [] };
  const byId = all.find((p) => str(p.id).toLowerCase() === key);
  if (byId) return { plugin: byId, others: [] };
  const byName = all.filter((p) => str(p.name).toLowerCase() === key);
  if (byName.length) return { plugin: byName[0], others: byName.slice(1) };
  return { plugin: null, others: [], all };
}

function describePlugin(p, level) {
  const description = oneLine(p.description);
  const history = arr(p.versionHistory)
    .filter((v) => v && typeof v === "object")
    .map((v) => ({ version: str(v.version), date: str(v.date) }))
    .sort((x, y) => y.date.localeCompare(x.date))
    .slice(0, level.history);
  const skills = arr(p.skills)
    .filter((s) => s && typeof s === "object")
    .slice(0, level.skills);
  const d = {
    name: str(p.name),
    slug: slugOf(p),
    publisher: str(p.publisher),
    publisherType: str(p.publisherType),
    url: pageUrl(slugOf(p)),
    shortDescription: clip(p.shortDescription, 400),
    description: description.length > level.description ? `${description.slice(0, level.description - 1).trimEnd()}…` : description,
    tags: arr(p.tags).filter((t) => typeof t === "string"),
    version: str(p.version) || null,
    versionHistory: history,
    updated: str(p.updated) || null,
    addedOn: str(p.addedOn) || null,
    connectors: arr(p.connectors)
      .filter((c) => c && typeof c === "object")
      .slice(0, 50)
      .map((c) => ({
        displayName: str(c.displayName),
        description: clip(c.description, level.item),
        mcpServerUrl: str(c.mcpServerUrl) || null,
        ...(c.mcpUrlPattern ? { mcpUrlPattern: str(c.mcpUrlPattern) } : {}),
        authType: str(c.authType) || null,
      })),
    skills: skills.map((s) => ({
      name: str(s.name),
      description: clip(s.description, level.item),
      files: arr(s.files)
        .map((f) => str(f?.path))
        .filter(Boolean)
        .slice(0, level.files),
    })),
    docsUrl: str(p.docsUrl) || null,
    privacyUrl: str(p.privacyUrl) || null,
    termsUrl: str(p.termsUrl) || null,
  };
  const notes = [];
  if (description.length > level.description) notes.push("description shortened");
  if (arr(p.skills).length > skills.length) notes.push(`${arr(p.skills).length - skills.length} more skill(s) not listed`);
  if (arr(p.skills).some((s) => arr(s?.files).length > level.files)) notes.push("file lists shortened");
  if (arr(p.versionHistory).length > history.length) notes.push("older version history not listed");
  if (p.removed && typeof p.removed === "object") d.removed = { on: str(p.removed.on) || null, lastSeen: str(p.removed.lastSeen) || null };
  if (notes.length) d.truncated = notes;
  return d;
}

/** The plugins the catalog lists as related to `p` and as more from its publisher, as name, slug and page URL. Live plugins only. */
function relatedLinks(p, live) {
  const bySlug = new Map(live.map((x) => [slugOf(x), x]));
  const pick = (slugs) =>
    arr(slugs)
      .filter((s) => typeof s === "string")
      .flatMap((s) => bySlug.get(s) ?? [])
      .slice(0, 10)
      .map((x) => ({ name: str(x.name), slug: slugOf(x), url: pageUrl(slugOf(x)) }));
  if (p.removed) return { related: [], morePublisher: [] };
  return { related: pick(p.related), morePublisher: pick(p.morePublisher) };
}

function pluginText(d) {
  const lines = [
    `${d.name} [${d.slug}] - ${d.publisher} (${d.publisherType})${d.removed ? ` - REMOVED${d.removed.on ? ` ${d.removed.on}` : ""}` : ""}`,
    d.url,
    d.version ? `Version ${d.version}${d.updated ? `, updated ${dateOnly(d.updated)}` : ""}${d.addedOn ? `, added ${dateOnly(d.addedOn)}` : ""}` : "",
    d.tags.length ? `Tags: ${d.tags.join(", ")}` : "",
    "",
    d.description || d.shortDescription,
    "",
    `MCP connectors (${d.connectors.length}):`,
    ...d.connectors.map((c) => `- ${c.displayName}: ${c.mcpServerUrl ?? c.mcpUrlPattern ?? "no server URL listed"} [auth: ${c.authType ?? "unknown"}]${c.description ? `\n  ${c.description}` : ""}`),
    `Skills (${d.skills.length}):`,
    ...d.skills.map((s) => `- ${s.name}: ${s.description}${s.files.length ? `\n  files: ${s.files.join(", ")}` : ""}`),
    d.versionHistory.length ? `Version history: ${d.versionHistory.map((v) => `${v.version} (${dateOnly(v.date)})`).join(", ")}` : "",
    d.related?.length ? `Related plugins: ${d.related.map((r) => `${r.name} [${r.slug}]`).join(", ")}` : "",
    d.morePublisher?.length ? `More from ${d.publisher}: ${d.morePublisher.map((r) => `${r.name} [${r.slug}]`).join(", ")}` : "",
    d.docsUrl ? `Docs: ${d.docsUrl}` : "",
    d.privacyUrl ? `Privacy: ${d.privacyUrl}` : "",
    d.termsUrl ? `Terms: ${d.termsUrl}` : "",
    d.truncated ? `Note: ${d.truncated.join("; ")}.` : "",
  ];
  return lines.filter((l, i) => l !== "" || lines[i - 1] !== "").join("\n").trim();
}

const DETAIL_LEVELS = [
  { description: 1500, item: 400, files: 25, skills: 100, history: 20 },
  { description: 1500, item: 250, files: 8, skills: 100, history: 10 },
  { description: 800, item: 160, files: 0, skills: 60, history: 5 },
  { description: 400, item: 100, files: 0, skills: 25, history: 3 },
  { description: 300, item: 60, files: 0, skills: 8, history: 0 },
];

async function getPlugin(args, ds) {
  const a = readArgs(args, { slug: { type: "string", required: true } });
  const catalog = await ds.getCatalog();
  const found = findPlugin(catalog, a.slug);
  if (!found.plugin) {
    const key = a.slug.toLowerCase();
    const near = found.all
      .filter((p) => slugOf(p).toLowerCase().includes(key) || str(p.name).toLowerCase().includes(key))
      .slice(0, 5)
      .map((p) => slugOf(p));
    const msg = `No plugin found with slug or name "${a.slug}".${near.length ? ` Did you mean: ${near.join(", ")}?` : " Use search_plugins to look for it."}`;
    return result(msg, { error: msg, suggestions: near }, true);
  }
  let out;
  const links = relatedLinks(found.plugin, indexCatalog(catalog).live);
  for (const level of DETAIL_LEVELS) {
    const d = describePlugin(found.plugin, level);
    d.related = links.related;
    d.morePublisher = links.morePublisher;
    if (found.others.length) d.otherPluginsWithSameName = found.others.map(slugOf);
    out = result(pluginText(d), d);
    if (sizeOf(out) <= MAX_RESPONSE_BYTES) break;
  }
  return out;
}

async function listChanges(args, ds) {
  const a = readArgs(args, {
    days: { type: "integer", min: 1, max: 120, default: 7 },
    includeQuiet: { type: "boolean", default: false },
  });
  const log = await ds.getChanges();
  const now = ds.now();
  const since = new Date(now.getTime() - a.days * DAY_MS).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const days = log
    .filter((e) => e && typeof e === "object" && str(e.date) > since && str(e.date) <= today)
    .sort((x, y) => str(y.date).localeCompare(str(x.date)))
    .map((e) => {
      const item = (p) => ({ name: str(p.name), slug: str(p.slug), publisher: str(p.publisher), url: pageUrl(str(p.slug)) });
      const updated = arr(e.updated).filter((p) => p && typeof p === "object");
      return {
        date: str(e.date),
        added: arr(e.added).filter((p) => p && typeof p === "object").map((p) => ({ ...item(p), summary: clip(p.summary, 200) })),
        updated: updated
          .filter((p) => a.includeQuiet || !isQuiet(p.reasons))
          .map((p) => ({ ...item(p), reasons: arr(p.reasons).filter((r) => typeof r === "string").map((r) => clip(r, 200)), ...(isQuiet(p.reasons) && { quiet: true }) })),
        removed: arr(e.removed).filter((p) => p && typeof p === "object").map(item),
      };
    })
    .filter((d) => d.added.length + d.updated.length + d.removed.length > 0);

  const total = days.reduce((n, d) => n + d.added.length + d.updated.length + d.removed.length, 0);
  const totals = {
    added: days.reduce((n, d) => n + d.added.length, 0),
    updated: days.reduce((n, d) => n + d.updated.length, 0),
    removed: days.reduce((n, d) => n + d.removed.length, 0),
  };

  return fitByCount(total, (budget) => {
    let left = budget;
    const take = (list) => {
      const kept = list.slice(0, Math.max(left, 0));
      left -= kept.length;
      return kept;
    };
    const shown = days.map((d) => ({ date: d.date, added: take(d.added), updated: take(d.updated), removed: take(d.removed) })).filter((d) => d.added.length + d.updated.length + d.removed.length > 0);
    const truncated = budget < total;
    const lines = [
      `Changes in the last ${a.days} day${a.days === 1 ? "" : "s"} (${since} exclusive to ${today}): ${totals.added} added, ${totals.updated} updated, ${totals.removed} removed${a.includeQuiet ? "" : " (quiet republishes hidden)"}.`,
    ];
    for (const d of shown) {
      lines.push("", d.date);
      for (const p of d.added) lines.push(`  + Added: ${p.name} (${p.publisher}) [${p.slug}] - ${p.summary}`);
      for (const p of d.updated) lines.push(`  ~ Updated: ${p.name} (${p.publisher}) [${p.slug}] - ${p.reasons.join("; ")}`);
      for (const p of d.removed) lines.push(`  - Removed: ${p.name} (${p.publisher}) [${p.slug}]`);
    }
    if (truncated) lines.push("", `Output was shortened to fit the size limit; ${total - budget} more change(s) omitted. Use a smaller days value for the rest.`);
    return result(lines.join("\n"), { days: a.days, from: since, to: today, totals, truncated, changes: shown });
  });
}

async function listCategories(args, ds) {
  readArgs(args, {});
  const { live } = indexCatalog(await ds.getCatalog());
  const counts = new Map();
  for (const p of live) for (const t of new Set(arr(p.tags).filter((x) => typeof x === "string" && x))) counts.set(t, (counts.get(t) ?? 0) + 1);
  const categories = [...counts].map(([name, plugins]) => ({ name, plugins })).sort((x, y) => y.plugins - x.plugins || x.name.localeCompare(y.name));
  const text = `${categories.length} categories across ${live.length} plugins. Pass a name as the category in search_plugins.\n${categories.map((c) => `- ${c.name}: ${c.plugins}`).join("\n")}`;
  return result(text, { totalPlugins: live.length, categories });
}

async function popularPlugins(args, ds) {
  const a = readArgs(args, { limit: { type: "integer", min: 1, max: 25, default: 10 } });
  const popularity = await ds.getPopularity();
  const order = popularityOrder(popularity);
  if (order.length === 0) {
    const msg = "Popularity data is not available right now, so there is no popular list. Use search_plugins with sort 'updated' or 'added' instead.";
    return result(msg, { available: false, plugins: [] });
  }
  const { live } = indexCatalog(await ds.getCatalog());
  const bySlug = new Map(live.map((p) => [slugOf(p), p]));
  const picked = order.flatMap((s) => bySlug.get(s) ?? []).slice(0, a.limit).map(summarize);
  if (picked.length === 0) return result("None of the plugins in the popularity list are in the catalog.", { available: true, plugins: [] });
  return fitByCount(picked.length, (n) => {
    const shown = picked.slice(0, n);
    const truncated = n < picked.length;
    const days = Number.isInteger(popularity.days) ? ` over the last ${popularity.days} days` : "";
    const text = [`Most visited plugins${days}, most popular first; showing ${shown.length}.`, ...shown.map(summaryLine), truncated ? "Output was shortened to fit the size limit." : ""].filter(Boolean).join("\n");
    return result(text, { available: true, returned: shown.length, truncated, plugins: shown });
  });
}

const baseName = (path) => path.split("/").pop().toLowerCase();

/** Where a skill's published files can be read from, or null when they are not hosted anywhere the Almanac trusts. */
function skillBaseUrl(sourceUrl) {
  const u = str(sourceUrl);
  if (!u || u.split("/").includes("..")) return null;
  if (SKILL_FILE_HOSTS.some((h) => u.startsWith(h))) return u.replace(/\/+$/, "");
  if (u.startsWith(CURATED_SKILLS_PATH)) return `${siteUrl()}${u.replace(/\/+$/, "")}`;
  return null;
}

function clipBytes(text, maxBytes) {
  if (byteLength(text) <= maxBytes) return { text, truncated: false };
  let end = Math.min(text.length, maxBytes);
  while (end > 0 && byteLength(text.slice(0, end)) > maxBytes) end = Math.floor(end * 0.95);
  return { text: text.slice(0, end), truncated: true };
}

async function getSkillFile(args, ds) {
  const a = readArgs(args, { slug: { type: "string", required: true }, skill: { type: "string", required: true }, path: { type: "string" } });
  const found = findPlugin(await ds.getCatalog(), a.slug);
  if (!found.plugin) return toolError(`No plugin found with slug or name "${a.slug}". Use search_plugins to look for it.`);
  const plugin = found.plugin;
  const skills = arr(plugin.skills).filter((s) => s && typeof s === "object");
  const key = a.skill.toLowerCase();
  const skill = skills.find((s) => str(s.name).toLowerCase() === key) ?? skills.find((s) => str(s.folder).split("/").pop().toLowerCase() === key);
  if (!skill) {
    const names = skills.slice(0, 20).map((s) => str(s.name)).filter(Boolean);
    return toolError(`${str(plugin.name)} has no skill named "${a.skill}".${names.length ? ` Its skills: ${names.join(", ")}.` : " It publishes no skills."}`);
  }
  const files = arr(skill.files).map((f) => str(f?.path)).filter((p) => p && !p.split("/").includes(".."));
  if (files.length === 0) return toolError(`The skill "${str(skill.name)}" has no published files.`);
  const wanted = a.path?.toLowerCase();
  const path = wanted ? files.find((f) => f.toLowerCase() === wanted) : (files.find((f) => baseName(f) === "skill.md") ?? files[0]);
  if (!path) return toolError(`The skill "${str(skill.name)}" has no file "${a.path}". Its files: ${files.slice(0, 30).join(", ")}.`);
  const base = skillBaseUrl(skill.sourceUrl);
  if (!base) return toolError(`The files for "${str(skill.name)}" are not hosted anywhere the Almanac can read. Open ${pageUrl(slugOf(plugin))} to download them.`);

  let content;
  try {
    content = await ds.getText(`${base}/${path.split("/").map(encodeURIComponent).join("/")}`);
  } catch {
    return toolError(`Could not read ${path} for "${str(skill.name)}" right now. It may be missing, too large (over 1 MB) or not text. Try again later, or download it from ${pageUrl(slugOf(plugin))}.`);
  }
  const clipped = clipBytes(content, MAX_SKILL_CONTENT_BYTES);
  const others = files.filter((f) => f !== path).slice(0, 30);
  const head = `${str(plugin.name)} / ${str(skill.name)} / ${path}${clipped.truncated ? ` (first ${MAX_SKILL_CONTENT_BYTES} bytes of ${byteLength(content)})` : ""}`;
  const text = [head, "", clipped.text, ...(others.length ? ["", `Other files in this skill: ${others.join(", ")}`] : [])].join("\n");
  return result(text, {
    plugin: slugOf(plugin),
    skill: str(skill.name),
    path,
    truncated: clipped.truncated,
    bytes: byteLength(content),
    otherFiles: others,
    content: clipped.text,
  });
}

const ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const str200 = { type: "string", maxLength: MAX_STRING };
const limitProp = { type: "integer", minimum: 1, maximum: 25, default: 10 };

const TOOLS = [
  {
    name: "search_plugins",
    title: "Search plugins",
    description:
      "Search the Almanac's catalog of Microsoft Copilot plugins. Every whitespace-separated term in query must appear (case-insensitive) in the plugin's name, publisher, short description, tags, or any skill name or description. Filter by publisherType, category, hasMcpServer and hasSkills, sort, and cap results with limit. Returns compact summaries with page URLs; use get_plugin for full detail.",
    inputSchema: {
      type: "object",
      properties: {
        query: { ...str200, description: "Words to look for, e.g. 'salesforce crm'. Omit to list everything." },
        publisherType: { type: "string", enum: PUBLISHER_TYPES, description: "Who published it: microsoft, partner or fcc." },
        category: { ...str200, description: "Exact category (tag) name, such as 'Email'. See list_categories." },
        sort: { type: "string", enum: SORTS, default: "updated", description: "updated (default, newest first), name, popular, added (newest first) or skills (most first)." },
        limit: { ...limitProp, description: "Maximum results, 1 to 25 (default 10)." },
        includeRemoved: { type: "boolean", default: false, description: "Also include plugins that have been removed from the store." },
        hasMcpServer: { type: "boolean", description: "Set true to return only plugins that ship at least one MCP server." },
        hasSkills: { type: "boolean", description: "Set true to return only plugins that ship at least one skill." },
      },
    },
    run: searchPlugins,
  },
  {
    name: "get_plugin",
    title: "Get plugin detail",
    description:
      "Full detail for one plugin: description, publisher, version history, tags, every MCP connector (server URL and auth type), every skill with its published file paths, related plugins and more from the same publisher, docs/privacy/terms links, and removal info. Pass the slug from search results, or an exact plugin name. Use get_skill_file to read a skill's instructions.",
    inputSchema: {
      type: "object",
      properties: { slug: { ...str200, minLength: 1, description: "The plugin slug (e.g. 'salesforce-sobject-reads') or its exact name, case-insensitive." } },
      required: ["slug"],
    },
    run: getPlugin,
  },
  {
    name: "get_skill_file",
    title: "Read a skill file",
    description:
      "Read one of a plugin's published skill files as text, by default the skill's SKILL.md, so you can see exactly what the skill instructs without downloading the plugin. Pass the plugin slug and the skill name from get_plugin. Optionally pass path to read another file listed for that skill. Long files are cut at 25,000 bytes. Only files the catalog lists for that skill can be read.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { ...str200, minLength: 1, description: "The plugin slug or exact plugin name." },
        skill: { ...str200, minLength: 1, description: "The skill name (or its folder name), as listed by get_plugin." },
        path: { ...str200, description: "A file path listed for the skill, such as 'files/references/rules.md'. Omit for SKILL.md." },
      },
      required: ["slug", "skill"],
    },
    run: getSkillFile,
  },
  {
    name: "list_changes",
    title: "List recent changes",
    description:
      "What changed in the Almanac recently: plugins added, updated (with the reasons, such as a new version or new skills) and removed, newest day first. Quiet republishes with no visible change are hidden unless includeQuiet is true.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "integer", minimum: 1, maximum: 120, default: 7, description: "How many days back to look, 1 to 120 (default 7)." },
        includeQuiet: { type: "boolean", default: false, description: "Also show updates that were only a republish with no visible change." },
      },
    },
    run: listChanges,
  },
  {
    name: "list_categories",
    title: "List categories",
    description: "List the plugin categories (tags) with how many plugins are in each, largest first. Use a name as the category filter in search_plugins.",
    inputSchema: { type: "object", properties: {} },
    run: listCategories,
  },
  {
    name: "popular_plugins",
    title: "Popular plugins",
    description: "The most visited plugins on the Almanac recently, most popular first, as compact summaries. Says so if popularity data is not available.",
    inputSchema: { type: "object", properties: { limit: { ...limitProp, description: "Maximum results, 1 to 25 (default 10)." } } },
    run: popularPlugins,
  },
];

const toolByName = new Map(TOOLS.map((t) => [t.name, t]));
const listTools = () => TOOLS.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema, annotations: { title, ...ANNOTATIONS } }));

/** Runs a tool. Tool-level failures come back as isError results; bad input throws InvalidParams. `report(level, text)` hears about failures the caller does not see the cause of. */
async function runTool(name, args, ds = defaultDataSource, report = () => {}) {
  const tool = toolByName.get(name);
  if (!tool) throw new InvalidParams(`Unknown tool: ${name}`);
  try {
    return await tool.run(args, ds);
  } catch (err) {
    if (err instanceof InvalidParams) throw err;
    if (err instanceof DataUnavailable) {
      report("warn", `MCP tool ${name} could not load the Almanac data, so it told the client to try again. Check that pluginalmanac.com/data/catalog.json is reachable.`);
      return toolError(err.message);
    }
    report("error", `MCP tool ${name} failed unexpectedly. ${err?.name ?? "Error"}: ${String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 300)}`);
    return toolError("The tool failed unexpectedly. Try again later.");
  }
}

// ---------- JSON-RPC ----------

const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const rpcResult = (id, value) => ({ jsonrpc: "2.0", id, result: value });
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Handles one parsed JSON-RPC message. Returns { status, body } where body is a JSON-RPC response, or null for a
 * notification (the HTTP layer answers 202 with no body). Never throws.
 */
async function handleMessage(message, ds = defaultDataSource, report = () => {}) {
  if (Array.isArray(message)) return { status: 400, body: rpcError(null, -32600, "Batch requests are not supported. Send one JSON-RPC message per POST.") };
  if (!isPlainObject(message) || message.jsonrpc !== "2.0") return { status: 400, body: rpcError(null, -32600, "Invalid Request: expected a JSON-RPC 2.0 object.") };

  const hasId = Object.prototype.hasOwnProperty.call(message, "id");
  if (typeof message.method !== "string") {
    // A response to a server request: this server sends none, so there is nothing to do.
    if (hasId && ("result" in message || "error" in message)) return { status: 202, body: null };
    return { status: 400, body: rpcError(hasId ? message.id : null, -32600, "Invalid Request: method is required.") };
  }
  if (!hasId) return { status: 202, body: null };
  const id = message.id;
  if (typeof id !== "string" && typeof id !== "number") return { status: 400, body: rpcError(null, -32600, "Invalid Request: id must be a string or number.") };
  const params = message.params;
  if (params !== undefined && !isPlainObject(params)) return { status: 200, body: rpcError(id, -32602, "Invalid params: params must be an object.") };

  try {
    switch (message.method) {
      case "initialize": {
        const requested = params?.protocolVersion;
        if (typeof requested !== "string") return { status: 200, body: rpcError(id, -32602, "Invalid params: protocolVersion is required.") };
        return {
          status: 200,
          body: rpcResult(id, {
            protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions: INSTRUCTIONS,
          }),
        };
      }
      case "ping":
        return { status: 200, body: rpcResult(id, {}) };
      case "tools/list":
        return { status: 200, body: rpcResult(id, { tools: listTools() }) };
      case "tools/call": {
        if (typeof params?.name !== "string" || !params.name) return { status: 200, body: rpcError(id, -32602, "Invalid params: name is required.") };
        return { status: 200, body: rpcResult(id, await runTool(params.name, params.arguments, ds, report)) };
      }
      default:
        return { status: 200, body: rpcError(id, -32601, `Method not found: ${message.method.slice(0, 100)}`) };
    }
  } catch (err) {
    if (err instanceof InvalidParams) return { status: 200, body: rpcError(id, -32602, `Invalid params: ${err.message}`) };
    report("error", `MCP ${String(message.method).slice(0, 60)} failed unexpectedly. ${err?.name ?? "Error"}: ${String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 300)}`);
    return { status: 200, body: rpcError(id, -32603, "Internal error") };
  }
}

module.exports = {
  SERVER_INFO,
  SUPPORTED_VERSIONS,
  MAX_RESPONSE_BYTES,
  createDataSource,
  defaultDataSource,
  handleMessage,
  listTools,
  runTool,
  InvalidParams,
  DataUnavailable,
};
