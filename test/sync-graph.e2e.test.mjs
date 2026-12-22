import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeTemp, runScript, repoRoot } from "./support/run.mjs";

const SCRIPT = join(repoRoot, "scripts", "sync-graph.mjs");
const CDN = "https://res.cdn.office.net/skills/abc/1.0";

const skillDef = (name, description, path) =>
  JSON.stringify({ folder: `skills/${name}`, frontmatter: { name, description }, microsoftmatter: { public_skill_path: path } });
const connectorDef = (id, name, url) =>
  JSON.stringify({ id, displayName: name, description: `${name} connector`, toolSource: { remoteMcpServer: { mcpServerUrl: url, authorization: { type: "OAuthPluginVault" } } } });

const summary = (id, displayName, type, elementTypes, publisher = "Pub") => ({ id, displayName, type, publisher, elementTypes });
const detail = (s, extra = {}) => ({ ...s, shortDescription: `<p>${s.displayName} &amp; more</p>`, longDescription: "<p>Long text.<br>Second line.</p>", categories: ["ITAdmin"], version: "1.2.0", lastModifiedDateTime: "2026-12-20T10:00:00Z", elementDetails: [], ...extra });

function fixtureWithPlugins() {
  const ms = summary("T_ms", "Microsoft Thing", "firstParty", ["ToolPlugins", "AgentSkills", "AgentConnectors"], "Microsoft Corporation");
  const partner = summary("T_partner", "Partner Thing", "thirdParty", ["ToolPlugins", "AgentConnectors"]);
  const priv = summary("T_priv", "Private Thing", "lob", ["ToolPlugins", "AgentConnectors"]);
  const bare = summary("T_bare", "Bare Thing", "thirdParty", ["ToolPlugins"]);
  const empty = summary("T_empty", "Empty Thing", "thirdParty", ["ToolPlugins", "AgentSkills"]);
  const sf = summary("T_sf", "Salesforce", "lob", ["ToolPlugins", "AgentConnectors"], "Microsoft Corporation");
  const throttled = summary("T_thr", "Throttled Thing", "thirdParty", ["ToolPlugins", "AgentConnectors"]);
  return {
    listPages: [[ms, partner, priv], [bare, empty, sf, throttled]],
    details: {
      T_ms: detail(ms, {
        elementDetails: [
          { elementType: "AgentSkills", elements: [{ definition: skillDef("zeta", "Last skill", `${CDN}/zeta/`) }, { definition: skillDef("alpha", "First skill", "https://evil.example/alpha") }, { definition: "not json" }] },
          { elementType: "AgentConnectors", elements: [{ id: "c1", definition: connectorDef("c1", "MS connector", "https://mcp.ms.example/mcp") }] },
        ],
      }),
      T_partner: detail(partner, { categories: ["NewsWeather", "UtilitiesTools"], elementDetails: [{ elementType: "AgentConnectors", elements: [{ id: "p1", definition: connectorDef("p1", "Partner connector", "https://mcp.partner.example/mcp") }] }] }),
      T_priv: detail(priv, { elementDetails: [{ elementType: "AgentConnectors", elements: [{ id: "x1", definition: connectorDef("x1", "Private connector", "https://mcp.private.example/mcp") }] }] }),
      T_empty: detail(empty),
      T_sf: detail(sf, { elementDetails: [{ elementType: "AgentConnectors", elements: [{ id: "sf1", definition: connectorDef("sf1", "Salesforce", "https://api.salesforce.com/mcp") }] }] }),
      T_thr: { ...detail(throttled, { elementDetails: [{ elementType: "AgentConnectors", elements: [{ id: "t1", definition: connectorDef("t1", "Throttled connector", "https://mcp.thr.example/mcp") }] }] }), throttleOnce: true },
    },
    // The index of a folder outside the CDN is served too, so only the code that refuses the address keeps it out.
    skillIndexes: { [`${CDN}/zeta/index.json`]: { files: [{ path: "files/SKILL.md", size: 123 }] }, "https://evil.example/alpha/index.json": { files: [{ path: "files/SKILL.md", size: 1 }] } },
  };
}

async function sync(fixture, extraArgs = []) {
  const out = makeTemp("almanac-sync-out-");
  const result = await runScript({
    script: SCRIPT,
    args: ["--managed-identity", "--out", out, "--no-learn", "--no-icons", ...extraArgs],
    fixture,
    handler: "graph-handler.mjs",
  });
  const file = join(out, "catalog.json");
  return { ...result, out, catalog: existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null };
}

test("the sync keeps plugins with skills or MCP connectors, follows paging, and leaves out private ones", async () => {
  const r = await sync(fixtureWithPlugins());
  try {
    assert.equal(r.code, 0, r.output);
    const names = r.catalog.plugins.map((p) => p.name);
    assert.deepEqual(names, ["Microsoft Thing", "Partner Thing", "Salesforce", "Throttled Thing"], "sorted by name; private, bare and empty plugins are left out");
    assert.ok(r.requests.filter((q) => q.url.includes("?page=1")).length === 1, "the second page of the list was read");
  } finally {
    rmSync(r.out, { recursive: true, force: true });
  }
});

test("plugin fields are normalised: plain-text descriptions, publisher type, labelled categories, sorted skills", async () => {
  const r = await sync(fixtureWithPlugins());
  try {
    const byName = Object.fromEntries(r.catalog.plugins.map((p) => [p.name, p]));
    const ms = byName["Microsoft Thing"];
    assert.equal(ms.publisherType, "microsoft");
    assert.equal(ms.shortDescription, "Microsoft Thing & more");
    assert.equal(ms.description, "Long text. Second line.");
    assert.deepEqual(ms.tags, ["IT admin"]);
    assert.equal(ms.version, "1.2.0");
    assert.equal(ms.updated, "2026-12-20T10:00:00Z");
    assert.equal(ms.source, "graph");
    assert.deepEqual(ms.skills.map((s) => s.name), ["alpha", "zeta"], "an unparseable skill is dropped and the rest are sorted");
    assert.deepEqual(ms.connectors[0], { id: "c1", displayName: "MS connector", description: "MS connector connector", mcpServerUrl: "https://mcp.ms.example/mcp", authType: "OAuthPluginVault" });
    assert.equal(byName["Partner Thing"].publisherType, "partner");
    assert.deepEqual(byName["Partner Thing"].tags, ["News and weather", "Utilities and tools"]);
    assert.equal(byName.Salesforce.publisherType, "fcc", "Microsoft's admin-published connectors are marked");
  } finally {
    rmSync(r.out, { recursive: true, force: true });
  }
});

test("only skill folders on Microsoft's public CDN are linked, and their files are listed", async () => {
  const r = await sync(fixtureWithPlugins());
  try {
    const skills = Object.fromEntries(r.catalog.plugins.find((p) => p.name === "Microsoft Thing").skills.map((s) => [s.name, s]));
    assert.equal(skills.zeta.sourceUrl, `${CDN}/zeta`);
    assert.deepEqual(skills.zeta.files, [{ path: "files/SKILL.md", size: 123 }]);
    assert.equal(skills.alpha.sourceUrl, undefined, "a skill path outside the CDN is never published");
  } finally {
    rmSync(r.out, { recursive: true, force: true });
  }
});

test("a throttled request is retried and uses the managed identity token", async () => {
  const r = await sync(fixtureWithPlugins());
  try {
    const thr = r.requests.filter((q) => q.url.endsWith("/T_thr"));
    assert.deepEqual(thr.map((q) => q.status), [429, 200]);
    assert.ok(r.requests.filter((q) => q.url.startsWith("https://graph.microsoft.com")).every((q) => q.headers.authorization === "Bearer graph-token"));
  } finally {
    rmSync(r.out, { recursive: true, force: true });
  }
});

test("the catalog is written atomically, with a generation time and no leftover temp file", async () => {
  const r = await sync(fixtureWithPlugins());
  try {
    assert.deepEqual(readdirSync(r.out), ["catalog.json"]);
    assert.ok(Date.now() - Date.parse(r.catalog.generatedAt) < 60_000);
    assert.match(r.stdout, /4 plugins, 2 skills, 4 connectors with an MCP URL, 0 failures/);
  } finally {
    rmSync(r.out, { recursive: true, force: true });
  }
});

test("when too many plugin details fail the run reports failure but still names what failed", async () => {
  const f = fixtureWithPlugins();
  delete f.details.T_partner;
  delete f.details.T_sf;
  const r = await sync(f);
  try {
    assert.equal(r.code, 1);
    assert.match(r.stdout, /failed: Partner Thing \(T_partner\)/);
  } finally {
    rmSync(r.out, { recursive: true, force: true });
  }
});

test("the Microsoft Learn entries are merged in, and a page layout change only skips them", async () => {
  const LEARN = "https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors";
  const f = fixtureWithPlugins();
  f.learn = {
    "admin-published-federated-connectors": `<h2 id="connectors-available-through-this-path">x</h2><table><tr><th>Name</th><th>Endpoint</th><th>Auth</th></tr><tr><td>Salesforce</td><td><code>https://api.salesforce.com/mcp</code></td><td>OAuth</td></tr><tr><td>Benchling</td><td><code>https://{t}.benchling.com/mcp</code></td><td>OAuth</td></tr></table>`,
  };
  const out = makeTemp("almanac-sync-out-");
  try {
    const r = await runScript({ script: SCRIPT, args: ["--managed-identity", "--out", out, "--no-icons"], fixture: f, handler: "graph-handler.mjs" });
    assert.equal(r.code, 0, r.output);
    const catalog = JSON.parse(readFileSync(join(out, "catalog.json"), "utf8"));
    const names = catalog.plugins.map((p) => p.name);
    assert.ok(names.includes("Benchling"), "missing from Graph, added from Learn");
    assert.equal(names.filter((n) => n === "Salesforce").length, 1, "already in Graph, only linked");
    assert.equal(catalog.plugins.find((p) => p.name === "Salesforce").docsUrl, `${LEARN}/admin-published-federated-connectors`);

    const broken = await runScript({ script: SCRIPT, args: ["--managed-identity", "--out", out, "--no-icons"], fixture: { ...f, learn: { "admin-published-federated-connectors": "<html>redesigned</html>" } }, handler: "graph-handler.mjs" });
    assert.equal(broken.code, 0, "a Learn failure must not fail the sync");
    assert.match(broken.output, /Learn connectors skipped/);
    assert.ok(!JSON.parse(readFileSync(join(out, "catalog.json"), "utf8")).plugins.some((p) => p.name === "Benchling"));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("logos being unavailable does not stop the catalog being written", async () => {
  const out = makeTemp("almanac-sync-out-");
  try {
    const r = await runScript({ script: SCRIPT, args: ["--managed-identity", "--out", out, "--no-learn"], fixture: fixtureWithPlugins(), handler: "graph-handler.mjs" });
    assert.equal(r.code, 0, r.output);
    assert.match(r.output, /Logos skipped: Neither copy of the public Catalog could be read/);
    assert.ok(existsSync(join(out, "catalog.json")));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("without a managed identity or credentials the sync stops with a clear message and writes nothing", async () => {
  const out = makeTemp("almanac-sync-out-");
  try {
    const r = await runScript({ script: SCRIPT, args: ["--out", out], env: { TENANT_ID: "", CLIENT_ID: "", CLIENT_SECRET: "", MANAGED_IDENTITY: "" }, fixture: {}, handler: "graph-handler.mjs" });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Missing TENANT_ID/);
    assert.ok(!existsSync(join(out, "catalog.json")));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
