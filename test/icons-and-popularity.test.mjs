import { test } from "node:test";
import assert from "node:assert/strict";
import { candidateHosts, iconLinks, pngSize } from "../scripts/lib/site-icons.mjs";
import { rankPopularity, reportQueries, popularityQuery, renderReport } from "../scripts/lib/popularity.mjs";

test("the brand's own domain is tried before the MCP host, and generic hosts are skipped", () => {
  assert.deepEqual(candidateHosts("https://mcp.close.com/x"), ["close.com", "mcp.close.com"]);
  assert.deepEqual(candidateHosts("https://example.com/mcp"), ["example.com"]);
  assert.deepEqual(candidateHosts("https://a.b.example.co.uk/m"), ["example.co.uk", "a.b.example.co.uk"]);
  assert.deepEqual(candidateHosts("https://myapp.azurewebsites.net/mcp"), []);
  assert.deepEqual(candidateHosts("https://agent365.svc.cloud.microsoft/mcp"), []);
  assert.deepEqual(candidateHosts("https://x.vercel.app/"), []);
});

test("addresses that cannot be a brand's website produce no candidates", () => {
  assert.deepEqual(candidateHosts("http://localhost:3000/mcp"), []);
  assert.deepEqual(candidateHosts("https://10.0.0.5/mcp"), []);
  assert.deepEqual(candidateHosts("not a url"), []);
  assert.deepEqual(candidateHosts(undefined), []);
});

test("a placeholder in the MCP address does not break host detection", () => {
  assert.deepEqual(candidateHosts("https://{tenant}.example.com/mcp"), ["example.com", "x.example.com"]);
});

test("icon links prefer Apple touch icons, then larger sizes, and skip SVG, ICO and inline data", () => {
  const html = `
    <link rel="icon" href="/small.png" sizes="16x16">
    <link rel="icon" href="/big.png" sizes="192x192">
    <link rel="apple-touch-icon" href="/apple.png" sizes="180x180">
    <link rel="icon" href="/logo.svg">
    <link rel="shortcut icon" href="/favicon.ico">
    <link rel="icon" href="data:image/png;base64,AAAA">
    <link rel="stylesheet" href="/site.css">`;
  assert.deepEqual(iconLinks(html, "https://example.com/"), ["https://example.com/apple.png", "https://example.com/big.png", "https://example.com/small.png"]);
});

function pngHeader(width, height) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

test("PNG size is read from the header, and anything else is rejected", () => {
  assert.deepEqual(pngSize(pngHeader(256, 128)), { width: 256, height: 128 });
  assert.equal(pngSize(new Uint8Array(24)), null);
  assert.equal(pngSize(new Uint8Array(4)), null);
});

test("only the order is published, and only well-visited plugins are featured", () => {
  const rows = [
    { slug: "a", pageViews: 9 },
    { slug: "b", pageViews: 3 },
    { slug: "c", pageViews: 2 },
    { slug: "d", pageViews: 1 },
  ];
  assert.deepEqual(rankPopularity(rows), { order: ["a", "b", "c", "d"], top: ["a", "b"] });
  assert.deepEqual(rankPopularity(rows, { size: 1 }).top, ["a"]);
  assert.deepEqual(rankPopularity([{ slug: "x", pageViews: 2 }]).top, []);
});

test("usage queries leave out Googlebot's rendering platform and avoid a reserved column name", () => {
  for (const q of [popularityQuery(30), ...Object.values(reportQueries(7))]) {
    assert.match(q, /ClientOS !startswith "Android 6"/);
    assert.doesNotMatch(q, /\bviews\s*=/, "views is reserved in Kusto");
  }
});

test("the owner's usage report escapes search terms and handles an empty week", () => {
  const report = {
    days: 7,
    totals: { visits: 5, pluginViews: 4, downloads: 1, searches: 2, docsClicks: 0 },
    previous: {},
    plugins: [{ slug: "a", name: "<script>x</script>", pageViews: 3, visits: 3, downloads: 1, docsClicks: 0 }],
    searches: [{ term: "<img src=x>", searches: 2, visits: 2 }],
    noResults: [],
    referrers: [],
    entry: [],
    removed: [],
  };
  const { html, text } = renderReport(report, "12/22/2026");
  assert.ok(!html.includes("<script>x</script>"));
  assert.ok(!html.includes("<img src=x>"));
  assert.ok(text.includes("12/22/2026"));
  assert.ok(renderReport({ ...report, plugins: [], searches: [], totals: {} }, "12/22/2026").html.includes("Nothing yet."));
});
