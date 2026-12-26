// Checks the finished site in dist/ and the data files it is built from. Run `npm run build` first; these are skipped
// when there is no build. The assertions hold for any catalog, so they keep working as the data changes nightly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const built = existsSync(join(dist, "data", "catalog.json"));
const opts = { skip: built ? false : "dist/ has not been built (run npm run build)" };
const read = (p) => readFileSync(p, "utf8");
const readJson = (p) => JSON.parse(read(p));

const site = built ? readJson(join(dist, "data", "catalog.json")) : { plugins: [], removed: [] };
const everyone = [...site.plugins, ...(site.removed ?? [])];
const pageOf = (p) => read(join(dist, "plugins", p.slug, "index.html"));
const SITE = "https://pluginalmanac.com";

test("every plugin, live or removed, has a unique slug and its own page", opts, () => {
  const slugs = everyone.map((p) => p.slug);
  assert.ok(slugs.every(Boolean), "every plugin has a slug");
  assert.equal(new Set(slugs).size, slugs.length, "slugs are unique");
  for (const p of everyone) assert.ok(existsSync(join(dist, "plugins", p.slug, "index.html")), `page for ${p.slug}`);
  assert.ok(site.plugins.length > 100, "the catalog is not empty");
});

test("each page names itself canonically and carries the plugin's own title", opts, () => {
  for (const p of everyone) {
    const html = pageOf(p);
    assert.ok(html.includes(`<link rel="canonical" href="${SITE}/plugins/${p.slug}/"`), `canonical for ${p.slug}`);
    assert.ok(html.includes("<title>") && html.includes("| Copilot Plugin Almanac</title>"), `title for ${p.slug}`);
    if (p.removed) assert.match(html, /<title>[^<]*\(removed\)/, `removed marker for ${p.slug}`);
  }
});

test("live plugin pages carry valid structured data, with the version when there is one", opts, () => {
  for (const p of site.plugins) {
    const match = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(pageOf(p));
    assert.ok(match, `JSON-LD for ${p.slug}`);
    const ld = JSON.parse(match[1].replace(/\\u003c/g, "<"));
    assert.equal(ld["@type"], "SoftwareApplication");
    assert.equal(ld.url, `${SITE}/plugins/${p.slug}/`);
    assert.equal(ld.softwareVersion, p.version, `version for ${p.slug}`);
  }
});

test("removed plugins carry no current version and never share a name with a live plugin", opts, () => {
  const liveNames = new Set(site.plugins.map((p) => p.name.trim().toLowerCase()));
  for (const p of site.removed ?? []) {
    assert.ok(!liveNames.has(p.name.trim().toLowerCase()), `${p.name} is both live and removed`);
    assert.ok(p.removed?.on && p.removed?.lastSeen, `${p.name} has its removal dates`);
    const ld = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(pageOf(p));
    if (ld) assert.equal(JSON.parse(ld[1]).softwareVersion, undefined);
  }
});

test("the sitemap lists the home page, the privacy page and every plugin, and nothing that should stay unindexed", opts, () => {
  const sitemap = read(join(dist, "sitemap.xml"));
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(urls.includes(`${SITE}/`));
  assert.ok(urls.includes(`${SITE}/privacy/`));
  for (const p of everyone) assert.ok(urls.includes(`${SITE}/plugins/${p.slug}/`), `sitemap lists ${p.slug}`);
  for (const hidden of ["subscribed", "unsubscribed", "deleted", "subscription-problem"]) assert.ok(!urls.some((u) => u.includes(`/${hidden}/`)), `${hidden} is not in the sitemap`);
  assert.equal(new Set(urls).size, urls.length, "no duplicate entries");
  assert.match(read(join(dist, "robots.txt")), /Sitemap: https:\/\/pluginalmanac\.com\/sitemap\.xml/);
});

test("the home page and the Atom feed point to each other, and the feed has entries that link to real pages", opts, () => {
  assert.match(read(join(dist, "index.html")), /<link rel="alternate" type="application\/atom\+xml"[^>]*href="\/feed\.xml"/);
  const feed = read(join(dist, "feed.xml"));
  assert.match(feed, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/);
  assert.ok(/<entry>/.test(feed), "the feed has entries");
  const slugs = new Set(everyone.map((p) => p.slug));
  for (const m of feed.matchAll(/href=&quot;https:\/\/pluginalmanac\.com\/plugins\/([^/]+)\/&quot;/g)) assert.ok(slugs.has(m[1]), `the feed links to a real page: ${m[1]}`);
  assert.ok(!read(join(dist, "sitemap.xml")).includes("feed.xml"), "the feed is not a page for the sitemap");
});

test("related plugins and more-from-publisher point at other, existing plugins", opts, () => {
  const bySlug = new Map(site.plugins.map((p) => [p.slug, p]));
  let withRelated = 0;
  for (const p of site.plugins) {
    for (const list of [p.related ?? [], p.morePublisher ?? []]) {
      for (const slug of list) {
        assert.ok(bySlug.has(slug), `${p.slug} links to a live plugin: ${slug}`);
        assert.notEqual(slug, p.slug, `${p.slug} does not link to itself`);
      }
      assert.equal(new Set(list).size, list.length);
    }
    assert.ok(!(p.related ?? []).some((s) => (p.morePublisher ?? []).includes(s)), `${p.slug} does not repeat a plugin in both lists`);
    if ((p.related ?? []).length) {
      withRelated++;
      assert.ok(pageOf(p).includes("Related plugins"), `page for ${p.slug} lists related plugins`);
    }
  }
  assert.ok(withRelated > site.plugins.length / 2, "most plugins have related plugins");
});

test("the changelog is a page of its own: indexable, in the sitemap, linked from the feed, and listing the latest days as plain HTML", opts, () => {
  const html = read(join(dist, "changelog", "index.html"));
  assert.ok(html.includes(`<link rel="canonical" href="${SITE}/changelog/"`));
  assert.ok(html.includes("<title>Changelog | Copilot Plugin Almanac</title>"));
  assert.ok(!/noindex/.test(html));
  assert.match(html, /<h1>Changelog<\/h1>/);
  assert.match(html, /<h2>\d{1,2}\/\d{1,2}\/\d{4}<\/h2>/, "the latest days are in the HTML");
  assert.ok(read(join(dist, "sitemap.xml")).includes(`<loc>${SITE}/changelog/</loc>`));
  assert.ok(read(join(dist, "feed.xml")).includes(`href="${SITE}/changelog/"`));
  assert.ok(!read(join(dist, "index.html")).includes("<h1>Changelog</h1>"), "the home page does not carry the changelog");
});

test("the standalone pages carry a site navigation to the home page, the changelog, the developers page and privacy", opts, () => {
  for (const page of ["privacy", "developers", "subscribed", "unsubscribed", "deleted", "subscription-problem"]) {
    const html = read(join(dist, page, "index.html"));
    for (const href of ["/", "/changelog/", "/developers/", "/privacy/"]) assert.ok(html.includes(`<nav aria-label="Site">`) && html.includes(`href="${href}"`), `${page} links to ${href}`);
  }
});

test("the signup result pages are kept out of search engines, and the privacy page is indexable and complete", opts, () => {
  for (const page of ["subscribed", "unsubscribed", "deleted", "subscription-problem"]) {
    const html = read(join(dist, page, "index.html"));
    assert.match(html, /<meta name="robots" content="noindex">/, page);
  }
  const privacy = read(join(dist, "privacy", "index.html"));
  assert.ok(privacy.includes(`<link rel="canonical" href="${SITE}/privacy/">`));
  assert.ok(!privacy.includes('content="noindex"'));
  for (const phrase of ["data controller", "consent", "30 days", "United States", "Unsubscribe and erase my address", "Do Not Track", "Application Insights"]) {
    assert.ok(privacy.includes(phrase), `the privacy notice mentions: ${phrase}`);
  }
});

test("the developers page is indexable and names the MCP endpoint, the data files and the install commands", opts, () => {
  const html = read(join(dist, "developers", "index.html"));
  assert.ok(html.includes(`<link rel="canonical" href="${SITE}/developers/">`));
  assert.ok(!html.includes('content="noindex"'));
  for (const phrase of ["https://mcp.pluginalmanac.com/api/mcp", "search_plugins", "/data/catalog.json", "/archive/changes.json", "copilot plugin marketplace add troystaylor/Copilot-Plugin-Almanac", "wiqd plugin validate --mode source --env dev", "unofficial"]) {
    assert.ok(html.includes(phrase), `the developers page mentions: ${phrase}`);
  }
  assert.ok(read(join(dist, "sitemap.xml")).includes(`${SITE}/developers/`));
});

test("no page loads a resource over plain http", opts, () => {
  const files = [join(dist, "index.html"), join(dist, "404.html"), ...everyone.slice(0, 40).map((p) => join(dist, "plugins", p.slug, "index.html"))];
  for (const f of files) assert.ok(!/(?:src|href)="http:\/\/(?!localhost)/.test(read(f)), `${f} references an http:// resource`);
});

test("every logo the catalog points at exists in the build", opts, () => {
  for (const p of everyone) {
    if (!p.iconUrl) continue;
    assert.ok(existsSync(join(dist, decodeURIComponent(p.iconUrl.replace(/^\//, "")))), `logo for ${p.name}: ${p.iconUrl}`);
  }
});

test("categories read as words, with none of the raw run-together names left", opts, () => {
  const tags = new Set(everyone.flatMap((p) => p.tags ?? []));
  for (const raw of ["ITAdmin", "News weather", "Utilities tools", "Legal HR", "Sales marketing", "Workflow process management"]) assert.ok(!tags.has(raw), `${raw} should have been renamed`);
});

test("nothing that must stay private is in the published catalog", opts, () => {
  const raw = read(join(dist, "data", "catalog.json"));
  for (const marker of ["referenceId", "CLIENT_SECRET", "isBlocked", "availableTo", "ghp_", "InstrumentationKey="]) assert.ok(!raw.includes(marker), marker);
});

test("a moved page forwards to a live plugin, and the app shell is available for unknown addresses", opts, () => {
  assert.ok(existsSync(join(dist, "404.html")));
  const aliasesFile = join(root, "public", "curated", "aliases.json");
  if (!existsSync(aliasesFile)) return;
  const changes = read(join(dist, "archive", "changes.json"));
  for (const [from, to] of Object.entries(readJson(aliasesFile))) {
    if (!site.plugins.some((p) => p.slug === to)) continue;
    const html = read(join(dist, "plugins", from, "index.html"));
    assert.ok(html.includes(`url=/plugins/${to}/`) && html.includes(`${SITE}/plugins/${to}/`));
    assert.ok(!changes.includes(`"slug":"${from}"`), `the published change log uses the new address for ${from}`);
  }
});

test("the IndexNow key file is served from the site root and is not listed in the sitemap", opts, () => {
  const key = readdirSync(dist).find((f) => /^[a-f0-9]{32}\.txt$/.test(f));
  assert.ok(key, "a <key>.txt file is in the build");
  assert.equal(read(join(dist, key)).trim(), key.replace(".txt", ""));
  assert.ok(!read(join(dist, "sitemap.xml")).includes(key));
});

// ---------------------------------------------------------------- the data files the build reads

test("the committed catalog and archive files have the shape the site expects", () => {
  const dataFile = join(root, "public", "data", "catalog.json");
  if (!existsSync(dataFile)) return;
  const data = readJson(dataFile);
  assert.ok(Array.isArray(data.plugins) && data.generatedAt);
  for (const p of data.plugins) {
    for (const key of ["id", "name", "publisher", "publisherType", "shortDescription", "tags", "connectors", "skills"]) assert.ok(key in p, `${p.name} lacks ${key}`);
    assert.ok(["microsoft", "partner", "fcc"].includes(p.publisherType), `${p.name}: ${p.publisherType}`);
  }
  assert.equal(new Set(data.plugins.map((p) => p.id)).size, data.plugins.length, "plugin ids are unique");

  const archive = join(root, "public", "archive");
  for (const file of readdirSync(archive).filter((f) => f.endsWith(".json"))) JSON.parse(read(join(archive, file)));
  const popularity = join(archive, "popularity.json");
  if (existsSync(popularity)) {
    const pop = readJson(popularity);
    assert.ok(pop.order.length >= pop.top.length && pop.top.every((s) => pop.order.includes(s)));
    assert.ok(!JSON.stringify(pop).includes("views"), "only the order is published");
  }
  const changes = join(archive, "changes.json");
  if (existsSync(changes)) {
    const log = readJson(changes);
    assert.deepEqual(log.map((e) => e.date), [...log.map((e) => e.date)].sort(), "the change log is in date order");
    for (const e of log) assert.ok(e.added.length + e.updated.length + e.removed.length > 0, `${e.date} is empty`);
  }
});

test("no credential-shaped value is committed in the connector settings or site config", () => {
  const config = read(join(root, "src", "config.ts"));
  assert.ok(!/secret|password|token\s*=/i.test(config.replace(/ANALYTICS_KEY/g, "")), "src/config.ts holds only public values");
  assert.match(config, /ANALYTICS_KEY = "[0-9a-f-]{36}"/, "the only key is the send-only instrumentation key");
});
