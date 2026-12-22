import { test } from "node:test";
import assert from "node:assert/strict";
import { addSlugs, assignSlugs, mergeCurated } from "../scripts/lib/curated.mjs";
import { mergeAdminPublished } from "../scripts/lib/learn-connectors.mjs";
import { categoryLabel, labelTags } from "../scripts/lib/categories.mjs";
import { usDate, usDateTime } from "../scripts/lib/dates.mjs";
import { updateVersions, historyFor } from "../scripts/lib/versions.mjs";
import { addEntry, entryFor } from "../scripts/lib/changelog.mjs";
import { catalog, plugin } from "./helpers.mjs";

test("slugs come from the name and gain the end of the ID only when a name is shared", () => {
  const out = addSlugs([plugin("P_aaaaaa111111", "Same Name"), plugin("P_bbbbbb222222", "Same Name"), plugin("P_c", "Other, Inc.")]);
  assert.deepEqual(out.map((p) => p.slug), ["same-name-111111", "same-name-222222", "other-inc"]);
});

test("a removed plugin never takes a live plugin's address", () => {
  const { live, removed } = assignSlugs([plugin("P_live000001", "Salesforce")], [plugin("T_old000002", "Salesforce")]);
  assert.equal(live[0].slug, "salesforce");
  assert.equal(removed[0].slug, "salesforce-000002");
});

test("curated entries are added, and an existing plugin only gains the docs link", () => {
  const cat = catalog([plugin("P_1", "ServiceNow", { description: "graph text" })]);
  const curated = [plugin("c1", "ServiceNow", { docsUrl: "https://learn/x", description: "curated text" }), plugin("c2", "Benchling", { source: "learn" })];
  const out = mergeCurated(cat, curated);
  const servicenow = out.plugins.find((p) => p.name === "ServiceNow");
  assert.equal(servicenow.description, "graph text");
  assert.equal(servicenow.docsUrl, "https://learn/x");
  assert.ok(out.plugins.some((p) => p.name === "Benchling"));
});

test("a curated logo file is used for any plugin that has no icon, and never replaces one", () => {
  const has = (file) => file === "no-icon.png" || file === "has-icon.png";
  const out = mergeCurated(catalog([plugin("1", "No Icon"), plugin("2", "Has Icon", { iconUrl: "/data/icons/2.png" })]), [], has);
  assert.equal(out.plugins.find((p) => p.name === "No Icon").iconUrl, "/curated/icons/no-icon.png");
  assert.equal(out.plugins.find((p) => p.name === "Has Icon").iconUrl, "/data/icons/2.png");
});

test("Learn entries are added when the catalog lacks them and only linked when it has them", () => {
  const plugins = [plugin("P_1", "Salesforce")];
  const result = mergeAdminPublished(plugins, [plugin("learn-salesforce", "salesforce", { docsUrl: "https://learn/sf" }), plugin("learn-benchling", "Benchling")]);
  assert.deepEqual(result, { added: 1, linked: 1 });
  assert.equal(plugins.find((p) => p.name === "Salesforce").docsUrl, "https://learn/sf");
  assert.ok(plugins.some((p) => p.id === "learn-benchling"));
});

test("run-together category names get readable labels, in any spelling the catalog uses", () => {
  assert.equal(categoryLabel("ITAdmin"), "IT admin");
  assert.equal(categoryLabel("News weather"), "News and weather");
  assert.equal(categoryLabel("UtilitiesTools"), "Utilities and tools");
  assert.equal(categoryLabel("Legal HR"), "Legal and HR");
  assert.equal(categoryLabel("Sales marketing"), "Sales and marketing");
  assert.equal(categoryLabel("Workflow process management"), "Workflow and process management");
  assert.equal(categoryLabel("Data analytics"), "Data analytics");
  assert.deepEqual(labelTags(["ITAdmin", "IT admin", "CRM"]), ["IT admin", "CRM"]);
});

test("dates are US format, and times are shown in Eastern time", () => {
  assert.equal(usDate("2026-12-08"), "12/08/2026");
  assert.equal(usDate("2026-12-08T23:30:00Z"), "12/08/2026");
  assert.equal(usDate("not a date"), "not a date");
  assert.equal(usDateTime("2026-12-22T18:00:00Z"), "12/22/2026, 1:00:00 PM ET");
});

test("a version history gains an entry only when the version changes", () => {
  const p = plugin("A", "Alpha", { version: "1.0.0", updated: "2026-12-10T00:00:00Z" });
  const first = updateVersions({}, [p], "2026-12-18");
  assert.deepEqual(first.history.A, [{ version: "1.0.0", date: "2026-12-10", seen: "2026-12-18" }]);
  assert.equal(updateVersions(first.history, [p], "2026-12-19").added, 0);
  const bumped = updateVersions(first.history, [{ ...p, version: "1.1.0", updated: "2026-12-19T00:00:00Z" }], "2026-12-20");
  assert.equal(bumped.added, 1);
  assert.equal(bumped.history.A.length, 2);
  assert.equal(first.history.A.length, 1, "the input is not modified");
  assert.equal(updateVersions({}, [plugin("B", "Beta")], "2026-12-18").added, 0, "a plugin without a version is skipped");
});

test("history is shown newest first and only when there is more than one version", () => {
  const history = { A: [{ version: "1", date: "2026-01-01", seen: "x" }, { version: "2", date: "2026-02-01", seen: "x" }], B: [{ version: "1", date: "2026-01-01", seen: "x" }] };
  assert.deepEqual(historyFor(history, "A"), [{ version: "2", date: "2026-02-01" }, { version: "1", date: "2026-01-01" }]);
  assert.equal(historyFor(history, "B"), undefined);
  assert.equal(historyFor(history, "C"), undefined);
});

test("the change log merges a repeat day, drops old and empty days, and stays in date order", () => {
  const empty = { added: [], updated: [], removed: [] };
  const day = (date, extra) => ({ date, added: [], updated: [], removed: [], ...extra });
  const item = (slug) => ({ slug, name: slug, publisher: "p" });
  const existing = [day("2026-01-01", { added: [item("old")] }), day("2026-12-21", { added: [item("a")] })];
  const todays = entryFor({ ...empty, added: [{ plugin: plugin("B", "B", { shortDescription: "s" }), slug: "b" }] }, "2026-12-21");
  const now = Date.parse("2026-12-22T00:00:00Z");
  const { log, entry } = addEntry(existing, todays, { keepDays: 120, now });
  assert.deepEqual(entry.added.map((x) => x.slug), ["a", "b"]);
  assert.deepEqual(log.map((e) => e.date), ["2026-12-21"], "the 2026-01-01 entry is older than 120 days");
  assert.deepEqual(addEntry(log, entryFor(empty, "2026-12-22"), { now }).log.map((e) => e.date), ["2026-12-21"], "a day with no changes is not kept");
});
