import { test } from "node:test";
import assert from "node:assert/strict";
import { diffCatalogs, hasChanges, renderDigest, subjectFor } from "../scripts/lib/digest.mjs";
import { catalog, plugin, skill } from "./helpers.mjs";

const base = () => plugin("A", "Alpha", { version: "1.0.0", updated: "2026-12-20T10:00:00Z", skills: [skill("s1"), skill("s2", "x", [])] });
const diff = (change) => diffCatalogs(catalog([base()]), catalog([{ ...base(), ...change }]));
const reasons = (change) => diff(change).updated.map((u) => u.reasons);

test("an identical plugin produces no change", () => {
  assert.equal(hasChanges(diff({})), false);
});

test("a version change is reported with both versions", () => {
  assert.deepEqual(reasons({ version: "1.1.0" }), [["version 1.0.0 to 1.1.0"]]);
});

test("skills added and removed are counted", () => {
  assert.deepEqual(reasons({ skills: [skill("s1"), skill("s2", "x", []), skill("s3")] }), [["1 skill added"]]);
  assert.deepEqual(reasons({ skills: [skill("s1")] }), [["1 skill removed"]]);
});

test("a changed skill description or file size is reported as skill text changed", () => {
  assert.deepEqual(reasons({ skills: [skill("s1", "new words"), skill("s2", "x", [])] }), [["skill text changed (s1)"]]);
  assert.deepEqual(reasons({ skills: [skill("s1", "d", [{ path: "files/SKILL.md", size: 11 }]), skill("s2", "x", [])] }), [["skill text changed (s1)"]]);
});

test("only the first three edited skills are named", () => {
  const skills = ["a", "b", "c", "d", "e"].map((n) => skill(n));
  const make = (list) => catalog([plugin("A", "Alpha", { version: "1.0.0", updated: "2026-12-20T10:00:00Z", skills: list })]);
  const r = diffCatalogs(make(skills), make(skills.map((s) => ({ ...s, description: "changed" })))).updated[0].reasons[0];
  assert.equal(r, "skill text changed (a, b, c and 2 more)");
});

test("a changed plugin description alone is not news", () => {
  assert.equal(hasChanges(diff({ description: "completely different", shortDescription: "also different" })), false);
});

test("a different MCP server counts as a change", () => {
  const withServer = (url) => ({ connectors: [{ id: "c", mcpServerUrl: url }] });
  const r = diffCatalogs(catalog([plugin("A", "Alpha", withServer("https://a.example/mcp"))]), catalog([plugin("A", "Alpha", withServer("https://b.example/mcp"))]));
  assert.deepEqual(r.updated[0].reasons, ["MCP server changed"]);
});

test("a newer update date alone is described as a quiet republish with both dates", () => {
  assert.deepEqual(reasons({ updated: "2026-12-22T10:00:00Z" }), [["republished, no change to version, skills or server (updated 12/20/2026 to 12/22/2026)"]]);
});

test("new and removed plugins are found, with the slug the page will have", () => {
  const r = diffCatalogs(catalog([plugin("A", "Alpha"), plugin("B", "Beta")]), catalog([plugin("A", "Alpha"), plugin("C", "Gamma Ray")]));
  assert.deepEqual(r.added.map((x) => [x.plugin.name, x.slug]), [["Gamma Ray", "gamma-ray"]]);
  assert.deepEqual(r.removed.map((p) => [p.name, p.slug]), [["Beta", "beta"]]);
});

test("the subject counts each kind of change and uses a US date", () => {
  assert.equal(subjectFor({ added: [1, 2], updated: [1], removed: [] }, "2026-12-22"), "Copilot Plugin Almanac: 2 new, 1 updated (12/22/2026)");
});

test("the email escapes plugin text", () => {
  const d = { added: [{ plugin: plugin("A", "<b>Bad</b>", { shortDescription: "x & y" }), slug: "bad" }], updated: [], removed: [] };
  const { html, text } = renderDigest(d, "2026-12-22", "2026-12-22T11:00:00Z");
  assert.ok(!html.includes("<b>Bad</b>"));
  assert.ok(html.includes("&lt;b&gt;Bad&lt;/b&gt;"));
  assert.ok(html.includes("x &amp; y"));
  assert.ok(text.includes("https://pluginalmanac.com/plugins/bad/"));
});
