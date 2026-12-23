const s = require("./mcp.support");
const test = require("node:test");
const assert = require("node:assert/strict");

const { lib, network } = s;

let clock;
const MIN = 60_000;
const makeDs = (extra = {}) => lib.createDataSource({ now: () => clock, baseUrl: () => s.SITE, ...extra });

test.beforeEach(() => {
  clock = Date.parse("2026-12-22T12:00:00Z");
  network.reset(new Date(clock));
});

test("documents are fetched once and served from memory for 5 minutes", async () => {
  const ds = makeDs();
  await ds.getCatalog();
  clock += 4 * MIN + 59_000;
  await ds.getCatalog();
  await ds.getCatalog();
  assert.equal(network.count("catalog"), 1);
  clock += 2_000;
  await ds.getCatalog();
  assert.equal(network.count("catalog"), 2);
});

test("each document has its own cache and is only fetched when needed", async () => {
  const ds = makeDs();
  await ds.getChanges();
  assert.equal(network.count("changes"), 1);
  assert.equal(network.count("catalog"), 0);
  assert.equal(network.count("popularity"), 0);
  await ds.getPopularity();
  await ds.getPopularity();
  assert.equal(network.count("popularity"), 1);
});

test("concurrent callers share one fetch", async () => {
  const ds = makeDs();
  await Promise.all([ds.getCatalog(), ds.getCatalog(), ds.getCatalog()]);
  assert.equal(network.count("catalog"), 1);
});

test("a fetch failure with no earlier copy is DataUnavailable, and is retried on the next call", async () => {
  const ds = makeDs();
  network.fail.catalog = "throw";
  await assert.rejects(ds.getCatalog(), lib.DataUnavailable);
  network.fail.catalog = 503;
  await assert.rejects(ds.getCatalog(), lib.DataUnavailable);
  delete network.fail.catalog;
  assert.equal((await ds.getCatalog()).plugins.length, 8);
  assert.equal(network.count("catalog"), 3);
});

test("stale copy is served when a refresh fails, and the retry waits 30 seconds", async () => {
  const ds = makeDs();
  await ds.getCatalog();
  network.fail.catalog = "throw";
  clock += 6 * MIN;
  assert.equal((await ds.getCatalog()).plugins.length, 8);
  assert.equal(network.count("catalog"), 2);
  clock += 10_000;
  await ds.getCatalog();
  assert.equal(network.count("catalog"), 2, "no hammering a failing site");
  clock += 21_000;
  network.fail.catalog = 500;
  assert.equal((await ds.getCatalog()).plugins.length, 8);
  assert.equal(network.count("catalog"), 3);
  delete network.fail.catalog;
  network.docs.catalog.plugins.pop();
  clock += 31_000;
  assert.equal((await ds.getCatalog()).plugins.length, 7, "recovers with fresh data");
});

test("stale data keeps tools working through an outage", async () => {
  const ds = makeDs();
  await lib.runTool("list_categories", {}, ds);
  network.fail.catalog = "throw";
  clock += 10 * MIN;
  const r = await lib.runTool("list_categories", {}, ds);
  assert.equal(r.isError, undefined);
  assert.equal(r.structuredContent.totalPlugins, 8);
});

test("an outage with no copy is a tool error that does not expose the cause", async () => {
  const ds = makeDs();
  network.fail.changes = "throw";
  const r = await lib.runTool("list_changes", {}, ds);
  assert.equal(r.isError, true);
  assert.ok(!/network down/.test(r.content[0].text));
});

test("documents with the wrong shape or invalid JSON count as failures", async () => {
  const ds = makeDs();
  network.docs.catalog = { plugins: "nope" };
  await assert.rejects(ds.getCatalog(), lib.DataUnavailable);
  network.docs.changes = { not: "an array" };
  await assert.rejects(ds.getChanges(), lib.DataUnavailable);
  network.raw.catalog = "<html>oops";
  await assert.rejects(ds.getCatalog(), lib.DataUnavailable);
  // A good copy followed by a bad document is replaced by neither: the stale copy survives.
  network.reset(new Date(clock));
  await ds.getCatalog();
  clock += 6 * MIN;
  network.raw.catalog = "<html>oops";
  assert.equal((await ds.getCatalog()).plugins.length, 8);
});

test("popularity is optional: 404, errors and bad data read as null, and a 404 is cached for the full time", async () => {
  const ds = makeDs();
  delete network.docs.popularity;
  assert.equal(await ds.getPopularity(), null);
  clock += 4 * MIN;
  assert.equal(await ds.getPopularity(), null);
  assert.equal(network.count("popularity"), 1);

  const ds2 = makeDs();
  network.fail.popularity = 500;
  assert.equal(await ds2.getPopularity(), null);
  clock += 31_000;
  delete network.fail.popularity;
  network.docs.popularity = s.popularityFixture();
  assert.equal((await ds2.getPopularity()).days, 30, "a failure is retried within 30 seconds");

  const ds3 = makeDs();
  network.docs.popularity = ["wrong"];
  assert.equal(await ds3.getPopularity(), null);
});

test("requests carry the almanac-mcp user agent, a 15 second timeout signal and use the configured base URL", async () => {
  const ds = lib.createDataSource({ now: () => clock });
  await ds.getChanges();
  const call = network.calls[0];
  assert.equal(call.url, `${s.SITE}/archive/changes.json`, "ALMANAC_SITE_URL is used and its trailing slash trimmed");
  assert.equal(call.init.headers["User-Agent"], "almanac-mcp");
  assert.equal(call.init.method, "GET");
  assert.ok(call.init.signal instanceof AbortSignal);
  assert.equal(call.init.signal.aborted, false);
});

test("a hung fetch is aborted by the timeout and treated as a failure", async () => {
  const hung = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
  const ds = lib.createDataSource({ fetchImpl: hung, timeoutMs: 20 });
  await assert.rejects(ds.getCatalog(), lib.DataUnavailable);
});

test("the default base URL is pluginalmanac.com when ALMANAC_SITE_URL is unset", async () => {
  const saved = process.env.ALMANAC_SITE_URL;
  delete process.env.ALMANAC_SITE_URL;
  try {
    let seen;
    const ds = lib.createDataSource({ fetchImpl: async (url) => ((seen = url), new Response("[]", { status: 200 })) });
    await ds.getChanges();
    assert.equal(seen, "https://pluginalmanac.com/archive/changes.json");
  } finally {
    process.env.ALMANAC_SITE_URL = saved;
  }
});
