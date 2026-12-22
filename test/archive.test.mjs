import { test } from "node:test";
import assert from "node:assert/strict";
import { updateArchive } from "../scripts/lib/archive.mjs";
import { catalog, plugin } from "./helpers.mjs";

const many = (n, prefix = "p") => Array.from({ length: n }, (_, i) => plugin(`${prefix}${i}`, `${prefix} plugin ${i}`));

test("a plugin that disappears is archived with the dates it was last seen and noticed missing", () => {
  const gone = plugin("A", "Alpha", { iconUrl: "/data/icons/A.png" });
  const r = updateArchive(catalog([gone, plugin("B", "Beta")]), catalog([plugin("B", "Beta")]), [], "2026-12-21");
  assert.deepEqual(r.gone.map((p) => p.id), ["A"]);
  assert.equal(r.archive.length, 1);
  assert.deepEqual(r.archive[0].removed, { on: "2026-12-21", lastSeen: "2026-12-20" });
  assert.equal(r.archive[0].iconUrl, undefined, "the logo file leaves with the plugin");
});

test("a product still live under the same name is never archived, even under a new ID", () => {
  const before = catalog([plugin("T_1", "Salesforce"), plugin("B", "Beta")]);
  const after = catalog([plugin("learn-salesforce", "Salesforce"), plugin("B", "Beta")]);
  const r = updateArchive(before, after, [], "2026-12-21");
  assert.equal(r.gone.length, 0);
  assert.equal(r.archive.length, 0);
});

test("an archived entry whose name is live again is dropped from the archive", () => {
  const r = updateArchive(catalog([plugin("learn-salesforce", "Salesforce")]), catalog([plugin("learn-salesforce", "Salesforce")]), [plugin("T_1", "salesforce")], "2026-12-21");
  assert.equal(r.archive.length, 0);
  assert.equal(r.returned.length, 1);
});

test("a plugin that comes back with the same ID leaves the archive", () => {
  const r = updateArchive(catalog([]), catalog([plugin("A", "Alpha")]), [plugin("A", "Alpha", { removed: { on: "2026-12-01", lastSeen: "2026-11-30" } })], "2026-12-21");
  assert.equal(r.archive.length, 0);
  assert.deepEqual(r.returned.map((p) => p.id), ["A"]);
});

test("an already archived plugin is not archived twice", () => {
  const archived = plugin("A", "Alpha", { removed: { on: "2026-12-01", lastSeen: "2026-11-30" } });
  const r = updateArchive(catalog([plugin("A", "Alpha")]), catalog([]), [archived], "2026-12-21");
  assert.equal(r.archive.length, 1);
  assert.equal(r.archive[0].removed.on, "2026-12-01");
});

test("a sudden mass disappearance looks like a bad sync and archives nothing", () => {
  const r = updateArchive(catalog(many(300)), catalog(many(200)), [], "2026-12-21");
  assert.equal(r.suspicious, true);
  assert.equal(r.archive.length, 0);
});

test("a handful of removals out of many is accepted", () => {
  const r = updateArchive(catalog(many(300)), catalog(many(295)), [], "2026-12-21");
  assert.equal(r.suspicious, false);
  assert.equal(r.archive.length, 5);
});
