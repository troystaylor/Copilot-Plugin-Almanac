// Test support for the MCP server: the real function handler and data layer with no network.
//   - app.http captured, so the handler can be called directly
//   - an isolated global fetch that serves fixture documents for the three public files and throws on any other URL
// Require this file first in every mcp.*.test.js file. It does not touch the existing support.js.
const SITE = "https://almanac.example.test";
process.env.ALMANAC_SITE_URL = `${SITE}/`; // trailing slash on purpose: it must be trimmed

const { app } = require("@azure/functions");
const registrations = new Map();
app.http = (name, options) => registrations.set(name, options);
require("../src/functions/mcp.js");

const lib = require("../src/lib/almanac-mcp");

const DAY = 86_400_000;
const isoDay = (now, offset = 0) => new Date(now.getTime() + offset * DAY).toISOString().slice(0, 10);

// ---------- fixture data ----------

const plugin = (slug, name, extra = {}) => ({
  id: `P_${slug}`,
  name,
  slug,
  publisher: "Contoso",
  publisherType: "partner",
  shortDescription: `${name} short description.`,
  description: `${name} long description.`,
  tags: [],
  connectors: [],
  skills: [],
  source: "graph",
  internalNote: "SECRET-FIXTURE-INTERNAL",
  iconUrl: "/data/icons/secret-icon.png",
  ...extra,
});
const connector = (id, extra = {}) => ({ id, displayName: `${id} server`, description: `The ${id} MCP server.`, mcpServerUrl: `https://${id}.example.test/mcp`, authType: "OAuthPluginVault", ...extra });
const skill = (name, description, files = []) => ({ name, description, folder: `skills/${name}`, sourceUrl: "https://cdn.example.test/secret-skill-source", files: files.map((path) => ({ path, size: 10 })) });

const HUGE_SKILLS = Array.from({ length: 200 }, (_, i) =>
  skill(`bulk-skill-${i}`, `Bulk skill number ${i}. ${"Lorem ipsum dolor sit amet. ".repeat(40)}`, Array.from({ length: 60 }, (_, f) => `files/references/long/path/segment/file-${i}-${f}.md`)),
);

const catalogFixture = () => ({
  generatedAt: "2026-12-22T05:00:00Z",
  plugins: [
    plugin("contoso-mail", "Contoso Mail", {
      publisher: "Contoso Ltd",
      shortDescription: "Read and triage your Contoso mailbox.",
      description: "Contoso Mail lets Copilot read and triage mail.",
      tags: ["Email", "Productivity"],
      connectors: [connector("contoso-mail", { mcpServerUrl: undefined, mcpUrlPattern: "https://{tenant}.contoso.example.test/mcp" })],
      skills: [skill("triage-inbox", "Sort the inbox by urgency", ["files/SKILL.md", "files/references/rules.md"]), skill("draft-reply", "Draft a polite reply")],
      version: "2.1.0",
      updated: "2026-12-20T08:00:00Z",
      addedOn: "2026-11-01",
      versionHistory: [
        { version: "2.0.0", date: "2026-12-01" },
        { version: "2.1.0", date: "2026-12-20" },
        { version: "1.0.0", date: "2026-11-01" },
      ],
      docsUrl: "https://docs.contoso.example.test/mail",
      privacyUrl: "https://contoso.example.test/privacy",
      termsUrl: "https://contoso.example.test/terms",
    }),
    plugin("fabrikam-docs", "Fabrikam Docs", {
      publisher: "Microsoft Corporation",
      publisherType: "microsoft",
      tags: ["Docs", "Productivity"],
      connectors: [connector("fabrikam-docs")],
      version: "1.0.0",
      updated: "2026-12-15T08:00:00Z",
      addedOn: "2026-12-15",
    }),
    plugin("northwind-calendar", "Northwind Calendar", {
      publisher: "Northwind Traders",
      tags: ["Calendar"],
      skills: [skill("schedule-meeting", "Book rooms and find a time that suits everyone")],
      version: "0.9.0",
      updated: "2026-12-18T08:00:00Z",
      addedOn: "2026-10-01",
    }),
    plugin("adatum-sales", "Adatum Sales", {
      publisher: "Microsoft Corporation",
      publisherType: "microsoft",
      tags: ["Sales", "Email"],
      connectors: [connector("adatum-a"), connector("adatum-b")],
      skills: ["a", "b", "c", "d", "e"].map((n) => skill(`sales-${n}`, `Sales helper ${n}`)),
      version: "3.0.0",
      updated: "2026-12-01T08:00:00Z",
      addedOn: "2026-09-01",
    }),
    plugin("tailspin-fcc", "Tailspin FCC", { publisher: "Tailspin Toys", publisherType: "fcc", tags: ["Docs"], updated: "2026-11-01T08:00:00Z" }),
    plugin("woodgrove-finance", "Woodgrove Finance", {
      publisher: "Woodgrove Bank",
      tags: ["Finance"],
      description: `${"Woodgrove finance description sentence. ".repeat(100)}END-OF-LONG-DESCRIPTION`,
      connectors: [connector("woodgrove")],
      version: "1.2.3",
      updated: "2026-12-10T08:00:00Z",
      addedOn: "2026-12-10",
    }),
    plugin("litware-bulk", "Litware Bulk", { publisher: "Litware", tags: ["Docs"], skills: HUGE_SKILLS, version: "5.0.0", updated: "2026-12-05T08:00:00Z", addedOn: "2026-12-05" }),
    plugin("wingtip-hr", "Wingtip HR", { publisher: "Wingtip", tags: ["HR"], skills: [skill("leave-balance", "Check how much leave you have")] }),
  ],
  removed: [
    plugin("old-plugin", "Old Plugin", { publisher: "Contoso Ltd", tags: ["Email"], updated: "2026-06-01T08:00:00Z", removed: { on: "2026-12-12", lastSeen: "2026-12-11" } }),
  ],
});

/** A change log laid out around `now`: today, 2 days ago, 12 days ago and 60 days ago. */
const changesFixture = (now) => [
  { date: isoDay(now, -60), added: [{ name: "Ancient", publisher: "Contoso", slug: "ancient", summary: "Added long ago." }], updated: [], removed: [] },
  {
    date: isoDay(now, -12),
    added: [],
    updated: [{ name: "Twelve", publisher: "Contoso", slug: "twelve", reasons: ["version 1.0.0 to 1.1.0"] }],
    removed: [{ name: "Gone", publisher: "Contoso", slug: "gone" }],
  },
  { date: isoDay(now, -2), added: [{ name: "Fresh Add", publisher: "Contoso", slug: "fresh-add", summary: "A new plugin." }], updated: [], removed: [] },
  {
    date: isoDay(now, 0),
    added: [],
    updated: [
      { name: "Real Update", publisher: "Contoso", slug: "real-update", reasons: ["version 1.0.3 to 1.1.0", "2 skills added"] },
      { name: "Quiet One", publisher: "Contoso", slug: "quiet-one", reasons: ["republished"] },
      { name: "Quiet Two", publisher: "Contoso", slug: "quiet-two", reasons: ["republished, no change to version, skills or server (updated 12/21/2026 to 12/22/2026)"] },
    ],
    removed: [],
  },
];

const popularityFixture = () => ({ generatedAt: "2026-12-22T05:00:00Z", days: 30, top: ["contoso-mail", "not-in-catalog"], order: ["fabrikam-docs", "contoso-mail", "adatum-sales"] });

// ---------- fake network ----------

const PATHS = { "/data/catalog.json": "catalog", "/archive/changes.json": "changes", "/archive/popularity.json": "popularity" };

const network = {
  calls: [],
  docs: {},
  /** name -> HTTP status to answer with, or "throw" to fail the request. */
  fail: {},
  /** Plain-text body to serve instead of the document, e.g. to test invalid JSON. */
  raw: {},
  unexpected: [],
  /** Skill file URL -> body text, HTTP status number, or "throw". Anything else is an unexpected call. */
  files: {},
  fileCalls: [],
  reset(now = new Date()) {
    this.calls.length = 0;
    this.unexpected.length = 0;
    this.files = {};
    this.fileCalls.length = 0;
    this.fail = {};
    this.raw = {};
    this.docs = { catalog: catalogFixture(), changes: changesFixture(now), popularity: popularityFixture() };
  },
  count: (name) => network.calls.filter((c) => c.name === name).length,
};

async function fakeFetch(url, init = {}) {
  const u = String(url);
  const method = (init.method ?? "GET").toUpperCase();
  if (method === "GET" && u in network.files) {
    network.fileCalls.push({ url: u, init });
    const f = network.files[u];
    if (f === "throw") throw new Error("network down");
    if (typeof f === "number") return new Response("", { status: f });
    return new Response(f, { status: 200 });
  }
  const path = u.startsWith(SITE) ? u.slice(SITE.length) : null;
  const name = path && PATHS[path];
  if (method !== "GET" || !name) {
    network.unexpected.push(`${method} ${u}`);
    throw new Error(`Unexpected network call: ${method} ${u}`);
  }
  network.calls.push({ name, url: u, init });
  const failure = network.fail[name];
  if (failure === "throw") throw new Error("network down");
  if (failure) return new Response("", { status: failure });
  if (name in network.raw) return new Response(network.raw[name], { status: 200 });
  const doc = network.docs[name];
  if (doc === undefined) return new Response("", { status: 404 });
  return new Response(JSON.stringify(doc), { status: 200, headers: { "Content-Type": "application/json" } });
}
globalThis.fetch = fakeFetch;
network.reset();

// ---------- request and context ----------

function makeRequest({ method = "POST", headers = {}, body } = {}) {
  const raw = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  return {
    method,
    headers: new Headers(headers),
    query: new URLSearchParams(),
    text: async () => raw,
    json: async () => JSON.parse(raw),
  };
}
const makeContext = () => {
  const messages = { log: [], warn: [], error: [] };
  return { messages, log: (m) => messages.log.push(String(m)), warn: (m) => messages.warn.push(String(m)), error: (m) => messages.error.push(String(m)) };
};

const registered = () => {
  const r = registrations.get("mcp");
  if (!r) throw new Error("The mcp function was not registered.");
  return r;
};

/** Sends a request to the registered handler and returns { status, headers, text, json }. */
async function send(options, context = makeContext()) {
  const res = await registered().handler(makeRequest(options), context);
  const text = res.body ?? "";
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, headers: res.headers ?? {}, text, json, context };
}

let nextId = 1;
/** POSTs one JSON-RPC request and returns the response. */
const rpc = (method, params, extra = {}) => send({ body: { jsonrpc: "2.0", id: nextId++, method, ...(params === undefined ? {} : { params }) }, ...extra });
const callTool = (name, args) => rpc("tools/call", { name, arguments: args });

module.exports = { SITE, lib, network, send, rpc, callTool, makeRequest, makeContext, registered, registrations, isoDay, catalogFixture, changesFixture, popularityFixture };
