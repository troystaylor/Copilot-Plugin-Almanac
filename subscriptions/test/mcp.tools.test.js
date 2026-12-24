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

// ---------- get_plugin: related ----------

test("get_plugin lists related plugins and more from the publisher, only ones that are live", async () => {
  const doc = s.catalogFixture();
  doc.plugins[0].related = ["northwind-calendar", "old-plugin", "not-in-catalog"];
  doc.plugins[0].morePublisher = ["adatum-sales"];
  network.docs.catalog = doc;
  const r = await run("get_plugin", { slug: "contoso-mail" });
  assert.deepEqual(r.structuredContent.related, [{ name: "Northwind Calendar", slug: "northwind-calendar", url: `${s.SITE}/plugins/northwind-calendar/` }]);
  assert.deepEqual(r.structuredContent.morePublisher.map((p) => p.slug), ["adatum-sales"]);
  assert.match(r.content[0].text, /Related plugins: Northwind Calendar \[northwind-calendar\]/);
  assert.match(r.content[0].text, /More from Contoso Ltd: Adatum Sales/);
});

test("get_plugin has empty related lists when the catalog has none, and for a removed plugin", async () => {
  const plain = await run("get_plugin", { slug: "fabrikam-docs" });
  assert.deepEqual([plain.structuredContent.related, plain.structuredContent.morePublisher], [[], []]);
  assert.ok(!/Related plugins:/.test(plain.content[0].text));
  const doc = s.catalogFixture();
  doc.removed[0].related = ["contoso-mail"];
  network.docs.catalog = doc;
  assert.deepEqual((await run("get_plugin", { slug: "old-plugin" })).structuredContent.related, []);
});

// ---------- search_plugins: hasMcpServer, hasSkills ----------

test("search: hasMcpServer and hasSkills keep only plugins that ship one, and combine with other filters", async () => {
  assert.deepEqual(slugs(await run("search_plugins", { hasMcpServer: true, sort: "name" })), ["adatum-sales", "contoso-mail", "fabrikam-docs", "woodgrove-finance"]);
  assert.deepEqual(slugs(await run("search_plugins", { hasSkills: true, sort: "name" })), ["adatum-sales", "contoso-mail", "litware-bulk", "northwind-calendar", "wingtip-hr"]);
  assert.deepEqual(slugs(await run("search_plugins", { hasSkills: true, hasMcpServer: true, sort: "name" })), ["adatum-sales", "contoso-mail"]);
  assert.deepEqual(slugs(await run("search_plugins", { hasSkills: true, publisherType: "microsoft" })), ["adatum-sales"]);
  const r = await run("search_plugins", { hasMcpServer: true });
  assert.match(r.content[0].text, /has an MCP server/);
  assert.equal((await run("search_plugins", { hasMcpServer: false })).structuredContent.total, 8, "false means no filter");
  await assert.rejects(() => run("search_plugins", { hasSkills: "yes" }), /true or false/);
});

// ---------- get_skill_file ----------

const CDN = "https://res.cdn.office.net/s01/skills/abc/1.0";
function withSkillSources() {
  const doc = s.catalogFixture();
  doc.plugins[0].skills[0].sourceUrl = CDN;
  doc.plugins[2].skills[0].sourceUrl = "/curated/skills/northwind";
  doc.plugins[2].skills[0].files = [{ path: "SKILL.md", size: 10 }];
  network.docs.catalog = doc;
}

test("get_skill_file reads SKILL.md by default, from the publisher's CDN, and names the other files", async () => {
  withSkillSources();
  network.files[`${CDN}/files/SKILL.md`] = "# Triage\nSort mail by urgency.";
  const r = await run("get_skill_file", { slug: "contoso-mail", skill: "Triage-Inbox" });
  assert.equal(r.isError, undefined);
  assert.equal(r.structuredContent.content, "# Triage\nSort mail by urgency.");
  assert.equal(r.structuredContent.path, "files/SKILL.md");
  assert.equal(r.structuredContent.truncated, false);
  assert.deepEqual(r.structuredContent.otherFiles, ["files/references/rules.md"]);
  assert.match(r.content[0].text, /^Contoso Mail \/ triage-inbox \/ files\/SKILL\.md/);
  assert.match(r.content[0].text, /Sort mail by urgency\./);
  assert.ok(!JSON.stringify(r).includes("res.cdn.office.net"), "the CDN address is not exposed");
  assert.equal(network.fileCalls.length, 1);
  assert.equal(network.fileCalls[0].init.redirect, "error");
});

test("get_skill_file reads another listed file by path, matched in any case", async () => {
  withSkillSources();
  network.files[`${CDN}/files/references/rules.md`] = "rules";
  const r = await run("get_skill_file", { slug: "contoso-mail", skill: "triage-inbox", path: "FILES/references/Rules.md" });
  assert.equal(r.structuredContent.content, "rules");
  assert.equal(r.structuredContent.path, "files/references/rules.md");
});

test("get_skill_file reads the instruction files the Almanac serves itself", async () => {
  withSkillSources();
  network.files[`${s.SITE}/curated/skills/northwind/SKILL.md`] = "Book a room.";
  const r = await run("get_skill_file", { slug: "northwind-calendar", skill: "schedule-meeting" });
  assert.equal(r.structuredContent.content, "Book a room.");
});

test("get_skill_file accepts the skill's folder name", async () => {
  withSkillSources();
  network.files[`${CDN}/files/SKILL.md`] = "x";
  assert.equal((await run("get_skill_file", { slug: "contoso-mail", skill: "skills/triage-inbox".split("/").pop() })).structuredContent.skill, "triage-inbox");
});

test("get_skill_file will not read a file the catalog does not list, or one outside the skill", async () => {
  withSkillSources();
  for (const path of ["files/secret.md", "../other/SKILL.md", "files/../SKILL.md", "https://evil.example.test/x"]) {
    const r = await run("get_skill_file", { slug: "contoso-mail", skill: "triage-inbox", path });
    assert.equal(r.isError, true, path);
    assert.match(r.content[0].text, /has no file/);
  }
  assert.equal(network.fileCalls.length, 0);
});

test("get_skill_file refuses skills whose files are not on a trusted host", async () => {
  const doc = s.catalogFixture();
  doc.plugins[0].skills[0].sourceUrl = "https://evil.example.test/skills";
  doc.plugins[2].skills[0].sourceUrl = "/curated/skills/../../etc";
  doc.plugins[2].skills[0].files = [{ path: "SKILL.md", size: 1 }];
  network.docs.catalog = doc;
  for (const [slug, skill] of [["contoso-mail", "triage-inbox"], ["northwind-calendar", "schedule-meeting"]]) {
    const r = await run("get_skill_file", { slug, skill });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /not hosted anywhere the Almanac can read/);
  }
  assert.equal(network.unexpected.length, 0);
});

test("get_skill_file says what is wrong when the plugin or skill is missing, or the skill has no files", async () => {
  withSkillSources();
  assert.match((await run("get_skill_file", { slug: "nope", skill: "x" })).content[0].text, /No plugin found/);
  const missing = await run("get_skill_file", { slug: "contoso-mail", skill: "nope" });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /Its skills: triage-inbox, draft-reply/);
  assert.match((await run("get_skill_file", { slug: "contoso-mail", skill: "draft-reply" })).content[0].text, /no published files/);
  assert.match((await run("get_skill_file", { slug: "fabrikam-docs", skill: "x" })).content[0].text, /publishes no skills/);
});

test("get_skill_file turns fetch failures, binary files and big files into a tool error without leaking the cause", async () => {
  withSkillSources();
  const url = `${CDN}/files/SKILL.md`;
  for (const body of [404, "throw", new Uint8Array([0xff, 0xfe, 0xfd, 0x80]), "x".repeat(1_000_001)]) {
    network.files[url] = body;
    const r = await run("get_skill_file", { slug: "contoso-mail", skill: "triage-inbox" });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /Could not read files\/SKILL\.md/);
    assert.ok(!/HTTP 404|network down/.test(r.content[0].text));
  }
});

test("get_skill_file cuts a long file at 25,000 bytes on a character boundary, and stays under the size limit", async () => {
  withSkillSources();
  network.files[`${CDN}/files/SKILL.md`] = "é".repeat(40_000);
  const r = await run("get_skill_file", { slug: "contoso-mail", skill: "triage-inbox" });
  assert.equal(r.structuredContent.truncated, true);
  assert.equal(r.structuredContent.bytes, 80_000);
  assert.ok(Buffer.byteLength(r.structuredContent.content) <= 25_000);
  assert.ok(!r.structuredContent.content.includes("\uFFFD"));
  assert.ok(size(r) <= lib.MAX_RESPONSE_BYTES, `size ${size(r)}`);
  assert.match(r.content[0].text, /first 25000 bytes of 80000/);
});

test("get_skill_file requires slug and skill", async () => {
  await assert.rejects(() => run("get_skill_file", { slug: "contoso-mail" }), /skill is required/);
  await assert.rejects(() => run("get_skill_file", { skill: "x" }), /slug is required/);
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

test("failures the client cannot see the cause of are reported to the log: unexpected ones as errors, a data outage as a warning", async () => {
  const heard = [];
  const report = (level, text) => heard.push([level, text]);

  const broken = { ...ds, getCatalog: async () => { throw new TypeError("catalog.plugins is not iterable"); } };
  const r = await lib.runTool("search_plugins", {}, broken, report);
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /failed unexpectedly/);
  assert.deepEqual(heard, [["error", "MCP tool search_plugins failed unexpectedly. TypeError: catalog.plugins is not iterable"]]);

  heard.length = 0;
  const down = { ...ds, getCatalog: async () => { throw new lib.DataUnavailable("The Almanac data could not be loaded right now. Try again in a minute."); } };
  await lib.runTool("get_plugin", { slug: "x" }, down, report);
  assert.equal(heard.length, 1);
  assert.equal(heard[0][0], "warn");
  assert.match(heard[0][1], /Check that pluginalmanac\.com\/data\/catalog\.json is reachable/);

  heard.length = 0;
  await assert.rejects(() => lib.runTool("search_plugins", { limit: 99 }, ds, report), /limit/);
  assert.equal(heard.length, 0, "a bad request is the client's mistake, not an error to log");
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
