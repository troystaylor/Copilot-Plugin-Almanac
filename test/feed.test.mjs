import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { renderFeed, visibleChanges } from "../scripts/lib/feed.mjs";

const SITE = "https://pluginalmanac.com";
const parse = (xml) => {
  const doc = new JSDOM("", { contentType: "text/html" }).window.DOMParser;
  const d = new doc().parseFromString(xml, "application/xml");
  assert.equal(d.getElementsByTagName("parsererror").length, 0, "the feed is well-formed XML");
  return d;
};
const item = (name, extra = {}) => ({ name, publisher: "Contoso", slug: name.toLowerCase().replace(/\W+/g, "-"), ...extra });

const LOG = [
  { date: "2026-12-20", added: [item("Alpha", { summary: "Does A & B <fast>" })], updated: [item("Beta", { reasons: ["version 1.0 to 1.1"] })], removed: [] },
  { date: "2026-12-22", added: [], updated: [], removed: [item("Gone")] },
  { date: "2026-12-21", added: [], updated: [item("Quiet", { reasons: ["republished, no change to version, skills or server"] })], removed: [] },
];

test("each day with visible changes becomes one entry, newest first, with a stable id", () => {
  const d = parse(renderFeed(LOG, { site: SITE }));
  const entries = [...d.getElementsByTagName("entry")];
  assert.deepEqual(entries.map((e) => e.getElementsByTagName("id")[0].textContent), ["tag:pluginalmanac.com,2026-12-22:changes", "tag:pluginalmanac.com,2026-12-20:changes"]);
  assert.equal(entries[1].getElementsByTagName("title")[0].textContent, "12/20/2026: 1 new, 1 updated");
  assert.equal(d.getElementsByTagName("feed")[0].getElementsByTagName("updated")[0].textContent, "2026-12-22T11:00:00Z");
});

test("a day with only republished plugins is left out", () => {
  assert.deepEqual(visibleChanges(LOG[2]), { added: [], updated: [], removed: [] });
  assert.ok(!renderFeed(LOG, { site: SITE }).includes("2026-12-21"));
});

test("text from the data is escaped, and links go to the plugin pages", () => {
  const d = parse(renderFeed(LOG, { site: SITE }));
  const html = d.getElementsByTagName("content")[1].textContent;
  assert.ok(html.includes("Does A &amp; B &lt;fast&gt;"));
  assert.ok(html.includes(`href="${SITE}/plugins/alpha/"`));
  assert.ok(html.includes(`href="${SITE}/plugins/beta/"`));
});

test("a plugin without a page is named but not linked", () => {
  const html = parse(renderFeed(LOG, { site: SITE, hasPage: (s) => s !== "alpha" })).getElementsByTagName("content")[1].textContent;
  assert.ok(html.includes("<li>Alpha by Contoso"));
  assert.ok(!html.includes("/plugins/alpha/"));
  assert.ok(html.includes(`href="${SITE}/plugins/beta/"`));
});

test("control characters from the data cannot break the feed", () => {
  const xml = renderFeed([{ date: "2026-12-22", added: [item("Bad\u0001Name")], updated: [], removed: [] }], { site: SITE });
  parse(xml);
});

test("an empty or malformed log still gives a valid feed, and `limit` caps the entries", () => {
  assert.equal(parse(renderFeed([], { site: SITE })).getElementsByTagName("entry").length, 0);
  assert.equal(parse(renderFeed([{ date: "bad" }, null, {}], { site: SITE })).getElementsByTagName("entry").length, 0);
  const many = Array.from({ length: 10 }, (_, i) => ({ date: `2026-12-${String(i + 10)}`, added: [item(`P${i}`)], updated: [], removed: [] }));
  assert.equal(parse(renderFeed(many, { site: SITE, limit: 3 })).getElementsByTagName("entry").length, 3);
});
