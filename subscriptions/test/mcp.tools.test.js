const s = require("./mcp.support");
const test = require("node:test");
const assert = require("node:assert/strict");

const { lib, network } = s;

const NOW = new Date("2026-12-22T12:00:00Z");
const makeDs = () => lib.createDataSource({ now: () => NOW.getTime(), baseUrl: () => s.SITE });

let ds;
test.beforeEach(() => {
  network.reset(NOW);
  ds = makeDs();
});

const run = (name, args) => lib.runTool(name, args, ds);
const slugs = (r) => r.structuredContent.plugins.map((p) => p.slug);
const size = (r) => Buffer.byteLength(r.content[0].text) + Buffer.byteLength(JSON.stringify(r.structuredContent));

// ---------- search_plugins ----------

test("search: no query lists everything live, newest update first, 10 by default", async () => {
  const r = await run("search_plugins", {});
  assert.equal(r.isError, undefined);
  assert.equal(r.structuredContent.total, 8);
  assert.equal(r.structuredContent.returned, 8);
  assert.deepEqual(slugs(r), ["contoso-mail", "northwind-calendar", "fabrikam-docs", "woodgrove-finance", "litware-bulk", "adatum-sales", "tailspin-fcc", "wingtip-hr"]);
  assert.ok(!slugs(r).includes("old-plugin"));
});

test("search: compact result fields", async () => {
  const r = await run("search_plugins", { query: "contoso mail" });
  assert.deepEqual(Object.keys(r.structuredContent.plugins[0]).sort(), ["mcpConnectorCount", "name", "publisher", "publisherType", "shortDescription", "skillCount", "slug", "tags", "updated", "url", "version"]);
  assert.deepEqual(r.structuredContent.plugins[0], {
    name: "Contoso Mail",
    slug: "contoso-mail",
    publisher: "Contoso Ltd",
    publisherType: "partner",
    shortDescription: "Read and triage your Contoso mailbox.",
    tags: ["Email", "Productivity"],
    version: "2.1.0",
    updated: "2026-12-20T08:00:00Z",
    skillCount: 2,
    mcpConnectorCount: 1,
    url: `${s.SITE}/plugins/contoso-mail/`,
  });
  assert.match(r.content[0].text, /Contoso Mail/);
});

test("search: every term must match, in name, publisher, short description, tags, skill name or skill description, any case", async () => {
  assert.deepEqual(slugs(await run("search_plugins", { query: "MAIL" })), ["contoso-mail", "adatum-sales"]); // name, and the Email tag
  assert.deepEqual(slugs(await run("search_plugins", { query: "northwind" })), ["northwind-calendar"]); // publisher
  assert.deepEqual(slugs(await run("search_plugins", { query: "mailbox" })), ["contoso-mail"]); // short description
  assert.deepEqual(slugs(await run("search_plugins", { query: "finance" })).sort(), ["woodgrove-finance"]); // tag and name
  assert.deepEqual(slugs(await run("search_plugins", { query: "triage-inbox" })), ["contoso-mail"]); // skill name
  assert.deepEqual(slugs(await run("search_plugins", { query: "rooms suits" })), ["northwind-calendar"]); // skill description
  assert.deepEqual(slugs(await run("search_plugins", { query: "contoso rooms" })), []); // terms from different plugins
  assert.deepEqual(slugs(await run("search_plugins", { query: "  contoso   mail  " })), ["contoso-mail"]);
  const none = await run("search_plugins", { query: "zzzz-nothing" });
  assert.equal(none.structuredContent.total, 0);
  assert.equal(none.isError, undefined);
  assert.match(none.content[0].text, /0 plugins matched/);
});

test("search: the long description is not searched, matching the website", async () => {
  assert.deepEqual(slugs(await run("search_plugins", { query: "END-OF-LONG-DESCRIPTION" })), []);
});

test("search: publisherType and category filters", async () => {
  assert.deepEqual(slugs(await run("search_plugins", { publisherType: "microsoft" })), ["fabrikam-docs", "adatum-sales"]);
  assert.deepEqual(slugs(await run("search_plugins", { publisherType: "fcc" })), ["tailspin-fcc"]);
  assert.deepEqual(slugs(await run("search_plugins", { category: "email" })), ["contoso-mail", "adatum-sales"]);
  assert.deepEqual(slugs(await run("search_plugins", { category: "Email", publisherType: "microsoft" })), ["adatum-sales"]);
  assert.deepEqual(slugs(await run("search_plugins", { category: "Em" })), []); // exact category, not a prefix
  assert.deepEqual(slugs(await run("search_plugins", { category: "Docs", query: "fabrikam" })), ["fabrikam-docs"]);
});

test("search: sorting", async () => {
  assert.deepEqual(slugs(await run("search_plugins", { sort: "name" })), ["adatum-sales", "contoso-mail", "fabrikam-docs", "litware-bulk", "northwind-calendar", "tailspin-fcc", "wingtip-hr", "woodgrove-finance"]);
  const added = slugs(await run("search_plugins", { sort: "added" }));
  assert.deepEqual(added.slice(0, 6), ["fabrikam-docs", "woodgrove-finance", "litware-bulk", "contoso-mail", "northwind-calendar", "adatum-sales"]); // no addedOn last
  assert.deepEqual(slugs(await run("search_plugins", { sort: "skills" })).slice(0, 3), ["litware-bulk", "adatum-sales", "contoso-mail"]);
  // popular: contoso-mail, fabrikam-docs, adatum-sales per popularity.json, then the rest by update
  assert.deepEqual(slugs(await run("search_plugins", { sort: "popular" })).slice(0, 5), ["contoso-mail", "fabrikam-docs", "adatum-sales", "northwind-calendar", "woodgrove-finance"]);
});

test("search: sort popular works, with a note, when popularity is missing", async () => {
  delete network.docs.popularity;
  const r = await run("search_plugins", { sort: "popular" });
  assert.equal(r.isError, undefined);
  assert.match(r.content[0].text, /Popularity data is not available/);
  assert.equal(slugs(r)[0], "contoso-mail"); // falls back to updated order
});

test("search: limit caps results and says more exist", async () => {
  const r = await run("search_plugins", { limit: 3 });
  assert.equal(r.structuredContent.returned, 3);
  assert.equal(r.structuredContent.total, 8);
  assert.match(r.content[0].text, /Raise limit/);
  assert.equal((await run("search_plugins", { limit: 1 })).structuredContent.returned, 1);
});

test("search: removed plugins are hidden unless includeRemoved", async () => {
  assert.deepEqual(slugs(await run("search_plugins", { query: "old" })), []);
  const r = await run("search_plugins", { query: "old plugin", includeRemoved: true });
  assert.deepEqual(slugs(r), ["old-plugin"]);
  assert.deepEqual(r.structuredContent.plugins[0].removed, { on: "2026-12-12", lastSeen: "2026-12-11" });
  assert.match(r.content[0].text, /REMOVED/);
  const all = await run("search_plugins", { includeRemoved: true, limit: 25 });
  assert.equal(all.structuredContent.total, 9);
  assert.equal(all.structuredContent.plugins.filter((p) => p.removed).length, 1);
});

test("search: output stays under the size limit even with many long results", async () => {
  const doc = s.catalogFixture();
  doc.plugins = Array.from({ length: 60 }, (_, i) => ({ ...doc.plugins[0], slug: `plugin-${i}`, id: `p${i}`, name: `Plugin ${i}`, shortDescription: "x".repeat(900), tags: Array.from({ length: 80 }, (_, t) => `tag-number-${t}-with-a-long-name`) }));
  network.docs.catalog = doc;
  const r = await run("search_plugins", { limit: 25 });
  assert.ok(size(r) <= lib.MAX_RESPONSE_BYTES, `size ${size(r)}`);
  assert.equal(r.structuredContent.truncated, true);
  assert.ok(r.structuredContent.returned < 25);
  assert.match(r.content[0].text, /shortened/);
});

// ---------- get_plugin ----------

test("get_plugin by slug returns full detail", async () => {
  const r = await run("get_plugin", { slug: "contoso-mail" });
  assert.equal(r.isError, undefined);
  const d = r.structuredContent;
  assert.equal(d.name, "Contoso Mail");
  assert.equal(d.publisher, "Contoso Ltd");
  assert.equal(d.version, "2.1.0");
  assert.deepEqual(d.versionHistory.map((v) => v.version), ["2.1.0", "2.0.0", "1.0.0"]);
  assert.equal(d.addedOn, "2026-11-01");
  assert.equal(d.url, `${s.SITE}/plugins/contoso-mail/`);
  assert.equal(d.docsUrl, "https://docs.contoso.example.test/mail");
  assert.equal(d.privacyUrl, "https://contoso.example.test/privacy");
  assert.equal(d.termsUrl, "https://contoso.example.test/terms");
  assert.deepEqual(d.connectors, [{ displayName: "contoso-mail server", description: "The contoso-mail MCP server.", mcpServerUrl: null, mcpUrlPattern: "https://{tenant}.contoso.example.test/mcp", authType: "OAuthPluginVault" }]);
  assert.deepEqual(d.skills, [
    { name: "triage-inbox", description: "Sort the inbox by urgency", files: ["files/SKILL.md", "files/references/rules.md"] },
    { name: "draft-reply", description: "Draft a polite reply", files: [] },
  ]);
  assert.match(r.content[0].text, /https:\/\/\{tenant\}\.contoso\.example\.test\/mcp/);
  assert.match(r.content[0].text, /files\/references\/rules\.md/);
});

test("get_plugin accepts an exact name, case-insensitively, and the slug in any case", async () => {
  assert.equal((await run("get_plugin", { slug: "CONTOSO MAIL" })).structuredContent.slug, "contoso-mail");
  assert.equal((await run("get_plugin", { slug: "Fabrikam-Docs" })).structuredContent.slug, "fabrikam-docs");
});

test("get_plugin caps the description at about 1500 characters", async () => {
  const r = await run("get_plugin", { slug: "woodgrove-finance" });
  assert.ok(r.structuredContent.description.length <= 1500);
  assert.ok(r.structuredContent.description.endsWith("…"));
  assert.ok(!r.structuredContent.description.includes("END-OF-LONG-DESCRIPTION"));
  assert.ok(r.structuredContent.truncated.includes("description shortened"));
});

test("get_plugin on a removed plugin shows the removal info", async () => {
  const r = await run("get_plugin", { slug: "old-plugin" });
  assert.deepEqual(r.structuredContent.removed, { on: "2026-12-12", lastSeen: "2026-12-11" });
  assert.match(r.content[0].text, /REMOVED/);
});

test("get_plugin not found is a tool error with suggestions", async () => {
  const r = await run("get_plugin", { slug: "contoso" });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /No plugin found/);
  assert.deepEqual(r.structuredContent.suggestions, ["contoso-mail"]);
  const none = await run("get_plugin", { slug: "zzz" });
  assert.equal(none.isError, true);
  assert.match(none.content[0].text, /search_plugins/);
});

test("get_plugin with a huge plugin stays under the size limit and says what was cut", async () => {
  const r = await run("get_plugin", { slug: "litware-bulk" });
  assert.ok(size(r) <= lib.MAX_RESPONSE_BYTES, `size ${size(r)}`);
  assert.ok(r.structuredContent.skills.length > 0);
  assert.ok(Array.isArray(r.structuredContent.truncated) && r.structuredContent.truncated.length > 0);
  assert.match(r.content[0].text, /Note:/);
});

test("get_plugin shares a name across plugins by naming the others", async () => {
  const doc = s.catalogFixture();
  doc.plugins.push({ ...doc.plugins[0], slug: "contoso-mail-2", id: "x2" });
  network.docs.catalog = doc;
  const r = await run("get_plugin", { slug: "Contoso Mail" });
  assert.equal(r.structuredContent.slug, "contoso-mail");
  assert.deepEqual(r.structuredContent.otherPluginsWithSameName, ["contoso-mail-2"]);
});

// ---------- list_changes ----------

const names = (r) => r.structuredContent.changes.flatMap((d) => [...d.added, ...d.updated, ...d.removed].map((p) => p.slug));

test("list_changes: default 7 days, newest first, quiet republishes hidden", async () => {
  const r = await run("list_changes", {});
  assert.equal(r.structuredContent.days, 7);
  assert.deepEqual(r.structuredContent.changes.map((d) => d.date), ["2026-12-22", "2026-12-20"]);
  assert.deepEqual(names(r), ["real-update", "fresh-add"]);
  assert.deepEqual(r.structuredContent.totals, { added: 1, updated: 1, removed: 0 });
  assert.deepEqual(r.structuredContent.changes[0].updated[0].reasons, ["version 1.0.3 to 1.1.0", "2 skills added"]);
  assert.equal(r.structuredContent.changes[0].updated[0].url, `${s.SITE}/plugins/real-update/`);
  assert.match(r.content[0].text, /quiet republishes hidden/);
});

test("list_changes: includeQuiet shows republishes, marked quiet", async () => {
  const r = await run("list_changes", { includeQuiet: true });
  assert.deepEqual(r.structuredContent.changes[0].updated.map((p) => p.slug), ["real-update", "quiet-one", "quiet-two"]);
  assert.deepEqual(r.structuredContent.changes[0].updated.map((p) => p.quiet), [undefined, true, true]);
});

test("list_changes: the days window", async () => {
  assert.deepEqual((await run("list_changes", { days: 1 })).structuredContent.changes.map((d) => d.date), ["2026-12-22"]);
  assert.deepEqual((await run("list_changes", { days: 2 })).structuredContent.changes.map((d) => d.date), ["2026-12-22"]); // 12-20 is exactly 2 days back: excluded like the digest
  assert.deepEqual((await run("list_changes", { days: 3 })).structuredContent.changes.map((d) => d.date), ["2026-12-22", "2026-12-20"]);
  const wide = await run("list_changes", { days: 14 });
  assert.deepEqual(wide.structuredContent.changes.map((d) => d.date), ["2026-12-22", "2026-12-20", "2026-12-10"]);
  assert.deepEqual(wide.structuredContent.totals, { added: 1, updated: 2, removed: 1 });
  assert.equal((await run("list_changes", { days: 120 })).structuredContent.changes.length, 4);
});

test("list_changes: a day with only quiet updates is left out, and an empty window says so", async () => {
  network.docs.changes = [{ date: "2026-12-22", added: [], updated: [{ name: "Q", publisher: "P", slug: "q", reasons: ["republished"] }], removed: [] }];
  const r = await run("list_changes", {});
  assert.deepEqual(r.structuredContent.changes, []);
  assert.match(r.content[0].text, /0 added, 0 updated, 0 removed/);
});

test("list_changes: entries dated in the future are ignored", async () => {
  network.docs.changes = [{ date: "2027-01-05", added: [{ name: "F", publisher: "P", slug: "f", summary: "s" }], updated: [], removed: [] }];
  assert.deepEqual((await run("list_changes", {})).structuredContent.changes, []);
});

test("list_changes: a very long log is cut to the size limit", async () => {
  network.docs.changes = [{ date: "2026-12-22", added: Array.from({ length: 2000 }, (_, i) => ({ name: `Plugin ${i}`, publisher: "Contoso", slug: `plugin-${i}`, summary: "y".repeat(300) })), updated: [], removed: [] }];
  const r = await run("list_changes", {});
  assert.ok(size(r) <= lib.MAX_RESPONSE_BYTES, `size ${size(r)}`);
  assert.equal(r.structuredContent.truncated, true);
  assert.equal(r.structuredContent.totals.added, 2000);
  assert.match(r.content[0].text, /shortened/);
});

// ---------- list_categories ----------

test("list_categories counts live plugins only, largest first", async () => {
  const r = await run("list_categories", {});
  assert.equal(r.structuredContent.totalPlugins, 8);
  assert.deepEqual(r.structuredContent.categories, [
    { name: "Docs", plugins: 3 },
    { name: "Email", plugins: 2 }, // the removed plugin is not counted
    { name: "Productivity", plugins: 2 },
    { name: "Calendar", plugins: 1 },
    { name: "Finance", plugins: 1 },
    { name: "HR", plugins: 1 },
    { name: "Sales", plugins: 1 },
  ]);
  assert.match(r.content[0].text, /- Docs: 3/);
});

// ---------- popular_plugins ----------

test("popular_plugins: top then order, deduped, resolved against the catalog", async () => {
  const r = await run("popular_plugins", {});
  assert.deepEqual(slugs(r), ["contoso-mail", "fabrikam-docs", "adatum-sales"]); // not-in-catalog dropped
  assert.equal(r.structuredContent.available, true);
  assert.match(r.content[0].text, /last 30 days/);
  assert.deepEqual(slugs(await run("popular_plugins", { limit: 2 })), ["contoso-mail", "fabrikam-docs"]);
});

test("popular_plugins: a missing, empty or broken file says so in the text", async () => {
  delete network.docs.popularity;
  let r = await run("popular_plugins", {});
  assert.equal(r.isError, undefined);
  assert.equal(r.structuredContent.available, false);
  assert.deepEqual(r.structuredContent.plugins, []);
  assert.match(r.content[0].text, /not available/);

  network.docs.popularity = { generatedAt: "x", days: 30, top: [], order: [] };
  r = await run("popular_plugins", {});
  assert.match(r.content[0].text, /not available/);

  ds = makeDs();
  network.fail.popularity = "throw";
  r = await run("popular_plugins", {});
  assert.match(r.content[0].text, /not available/);
  assert.equal(r.isError, undefined);
});

// ---------- validation ----------

const invalid = async (name, args, pattern) => {
  await assert.rejects(run(name, args), (e) => e instanceof lib.InvalidParams && pattern.test(e.message), `${name} ${JSON.stringify(args)}`);
};

test("validation: bad arguments throw InvalidParams", async () => {
  await invalid("search_plugins", { limit: 0 }, /limit/);
  await invalid("search_plugins", { limit: 26 }, /limit/);
  await invalid("search_plugins", { limit: 2.5 }, /integer/);
  await invalid("search_plugins", { limit: "5" }, /integer/);
  await invalid("search_plugins", { query: "x".repeat(201) }, /200/);
  await invalid("search_plugins", { query: 5 }, /string/);
  await invalid("search_plugins", { category: "x".repeat(201) }, /200/);
  await invalid("search_plugins", { publisherType: "vendor" }, /one of/);
  await invalid("search_plugins", { sort: "random" }, /one of/);
  await invalid("search_plugins", { includeRemoved: "yes" }, /true or false/);
  await invalid("search_plugins", "text", /object/);
  await invalid("search_plugins", [], /object/);
  await invalid("get_plugin", {}, /slug is required/);
  await invalid("get_plugin", { slug: "" }, /empty/);
  await invalid("get_plugin", { slug: "   " }, /empty/);
  await invalid("get_plugin", { slug: "x".repeat(201) }, /200/);
  await invalid("get_plugin", { slug: 7 }, /string/);
  await invalid("list_changes", { days: 0 }, /days/);
  await invalid("list_changes", { days: 121 }, /days/);
  await invalid("list_changes", { days: 1.5 }, /integer/);
  await invalid("list_changes", { includeQuiet: 1 }, /true or false/);
  await invalid("popular_plugins", { limit: 100 }, /limit/);
  await invalid("list_categories", 5, /object/);
  await invalid("nope", {}, /Unknown tool/);
  assert.equal(network.calls.length, 0, "bad input never reaches the network");
});

test("validation: missing arguments use defaults, 200 characters is allowed, and unknown properties are ignored", async () => {
  assert.equal((await lib.runTool("search_plugins", undefined, ds)).structuredContent.total, 8);
  assert.equal((await run("search_plugins", { query: "x".repeat(200), extra: true })).structuredContent.total, 0);
  assert.equal((await run("search_plugins", { query: "", sort: "", limit: 5 })).structuredContent.total, 8);
  assert.equal((await run("list_changes", { days: 120 })).isError, undefined);
});

test("validation errors surface as JSON-RPC -32602 through the function", async () => {
  network.reset();
  const res = await s.callTool("search_plugins", { limit: 99 });
  assert.equal(res.json.error.code, -32602);
  assert.equal(res.json.result, undefined);
});

// ---------- nothing beyond the fixture ----------

test("responses contain only whitelisted fixture fields, never internal ones or anything from the environment", async () => {
  network.reset();
  const results = [];
  for (const [name, args] of [
    ["search_plugins", { limit: 25, includeRemoved: true }],
    ["get_plugin", { slug: "contoso-mail" }],
    ["get_plugin", { slug: "litware-bulk" }],
    ["get_plugin", { slug: "old-plugin" }],
    ["list_changes", { days: 120, includeQuiet: true }],
    ["list_categories", {}],
    ["popular_plugins", {}],
  ]) {
    results.push(JSON.stringify((await s.callTool(name, args)).json));
  }
  const everything = results.join("\n");
  for (const forbidden of ["SECRET-FIXTURE-INTERNAL", "secret-icon", "secret-skill-source", "graph", "P_contoso", process.env.USERPROFILE ?? ""]) {
    if (forbidden) assert.ok(!everything.includes(forbidden), `leaked ${forbidden}`);
  }
  // Every URL is either the site's own plugin page or one that came from the fixture.
  const fixtureText = JSON.stringify([s.catalogFixture(), s.changesFixture(new Date()), s.popularityFixture()]);
  for (const url of everything.match(/https?:\/\/[^\s"\\)]+/g) ?? []) {
    assert.ok(url.startsWith(`${s.SITE}/plugins/`) || fixtureText.includes(url), `unexpected URL ${url}`);
  }
  assert.deepEqual(network.unexpected, []);
});
