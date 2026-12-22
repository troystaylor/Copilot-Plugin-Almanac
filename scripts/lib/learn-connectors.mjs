// Reads Microsoft's documentation of the admin-published federated connectors from Microsoft Learn.
//
// The Graph catalog only lists an admin-published connector (Salesforce, ServiceNow, Benchling, Snowflake) when
// the tenant it is read from has published it. The Learn overview page lists all of them, with the MCP endpoint
// format and authentication, and most have their own setup page. This turns those pages into catalog entries.
//
// Learn pages are server-rendered HTML with plain tables, so a few regular expressions are enough. A change in
// the page layout should make this throw or return nothing, never return wrong data, so the caller treats a
// failure as "skip the Learn entries tonight".
const LEARN = "https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors";
const OVERVIEW = "admin-published-federated-connectors";
const HEADERS = { "User-Agent": "Copilot-Plugin-Almanac (+https://pluginalmanac.com)" };

// Only for products where the category is obvious. Everything else is left untagged.
const TAGS = { salesforce: ["CRM"], servicenow: ["IT admin"], snowflake: ["Data analytics"] };

const ENTITIES = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " ", "&amp;": "&" };

const decode = (s) => s.replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (m) => ENTITIES[m]);
const text = (html) => decode(html.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
// The product is now "Microsoft Copilot". "Microsoft 365 admin center" is a different name and stays.
const brand = (s) => s.replace(/Microsoft 365 Copilot/g, "Microsoft Copilot");
const clip = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

async function fetchHtml(page) {
  const r = await fetch(`${LEARN}/${page}`, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${page}: HTTP ${r.status}`);
  return r.text();
}

const meta = (html, name) => {
  const m = new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(html);
  return m ? decode(m[1]) : undefined;
};

const tables = (html) => [...html.matchAll(/<table>([\s\S]*?)<\/table>/g)].map((m) => m[1]);
const rows = (table) => [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
const cells = (row) => [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => m[1]);

/** The paragraphs of the section that starts at the heading with this id, up to the next heading. */
function section(html, id) {
  const start = html.indexOf(`<h2 id="${id}"`);
  if (start < 0) return [];
  const rest = html.slice(start + 1);
  const end = rest.search(/<h2[ >]/);
  const body = end < 0 ? rest : rest.slice(0, end);
  return [...body.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => text(m[1])).filter(Boolean);
}

/** Rows of the table that lists the connectors: name, the page it links to (if any), endpoint format, auth. */
function parseOverview(html) {
  const start = html.indexOf('<h2 id="connectors-available-through-this-path"');
  if (start < 0) throw new Error("The connector table was not found on the overview page.");
  const table = tables(html.slice(start))[0];
  if (!table) throw new Error("The connector table was not found on the overview page.");

  return rows(table)
    .map(cells)
    .filter((c) => c.length === 3 && !/<th/.test(c[0]) && /<code>/.test(c[1]))
    .map(([name, endpoint, auth]) => ({
      name: text(name).replace(/\s*\(preview\)\s*$/i, ""),
      page: /href="([^"#?]+)"/.exec(name)?.[1],
      endpoint: text(endpoint),
      auth: text(auth),
    }));
}

/** The first sentences of a page's Overview, a one-line summary and the skills table when it has one. */
function parsePage(html) {
  const paragraphs = section(html, "overview");
  const skills = [];
  for (const table of tables(html)) {
    const [head, ...body] = rows(table).map(cells);
    if (head?.length !== 2 || text(head[0]) !== "Skill" || text(head[1]) !== "Description") continue;
    for (const [name, description] of body) {
      if (name && description) skills.push({ name: text(name), description: text(description) });
    }
  }
  return { paragraphs, skills, updated: meta(html, "updated_at") };
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Fetches the overview page and each connector's own page and returns catalog entries.
 * Entries are shaped like the ones the Graph sync produces, with source "learn".
 */
export async function fetchAdminPublishedConnectors() {
  const overviewHtml = await fetchHtml(OVERVIEW);
  const listed = parseOverview(overviewHtml);
  if (listed.length === 0) throw new Error("The overview page lists no connectors.");
  const overviewUpdated = meta(overviewHtml, "updated_at");

  const plugins = [];
  for (const c of listed) {
    let page = { paragraphs: [], skills: [], updated: undefined };
    if (c.page) {
      try {
        page = parsePage(await fetchHtml(c.page));
      } catch (e) {
        console.warn(`  ${c.name}: its Learn page was skipped (${e.message})`);
      }
    }

    const hasPlaceholder = /[<{]/.test(c.endpoint);
    const summary =
      page.paragraphs.length > 0
        ? brand(page.paragraphs[0])
        : `Connects Microsoft Copilot to ${c.name} at query time through your organization's MCP endpoint.`;
    const description =
      page.paragraphs.length > 0
        ? brand(page.paragraphs.slice(0, 2).join(" "))
        : `${summary} The endpoint or the sign-in is specific to your organization, so an administrator publishes the connector from the connector gallery in the Microsoft 365 admin center.`;

    plugins.push({
      id: `learn-${slug(c.name)}`,
      name: c.name,
      publisher: "Microsoft Corporation",
      publisherType: "fcc",
      shortDescription: clip(summary.split(/(?<=\.)\s/)[0], 200),
      description: clip(description, 1500),
      tags: TAGS[slug(c.name)] ?? [],
      updated: page.updated ?? overviewUpdated,
      docsUrl: `${LEARN}/${c.page ?? OVERVIEW}`,
      connectors: [
        {
          id: `${slug(c.name)}-mcp`,
          displayName: c.name,
          description: `${c.name}'s MCP server, published to Microsoft Copilot as an admin-published connector.`,
          mcpServerUrl: hasPlaceholder ? null : c.endpoint,
          ...(hasPlaceholder ? { mcpUrlPattern: c.endpoint } : {}),
          authType: c.auth,
        },
      ],
      skills: page.skills.map((s) => ({ folder: `skills/${s.name}`, name: s.name, description: s.description })),
      source: "learn",
    });
  }
  return plugins;
}

/**
 * Adds the Learn entries to the plugins from Graph. A plugin that Graph already has, matched by name, keeps its
 * Graph data and only gains the documentation link. Returns how many entries were added and how many were linked.
 */
export function mergeAdminPublished(plugins, learn) {
  const byName = new Map(plugins.map((p) => [p.name.toLowerCase(), p]));
  let added = 0;
  let linked = 0;
  for (const l of learn) {
    const existing = byName.get(l.name.toLowerCase());
    if (existing) {
      existing.docsUrl = l.docsUrl;
      linked++;
    } else {
      plugins.push(l);
      added++;
    }
  }
  plugins.sort((a, b) => a.name.localeCompare(b.name));
  return { added, linked };
}
