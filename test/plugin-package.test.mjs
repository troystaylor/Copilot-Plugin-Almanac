// The Copilot CLI / Claude Code plugin in plugins/plugin-almanac and the marketplace files that publish it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const json = (p) => JSON.parse(read(p));
const NAME = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

test("both marketplace files are identical and point at the plugin folder", () => {
  const copilot = json(".github/plugin/marketplace.json");
  assert.deepEqual(copilot, json(".claude-plugin/marketplace.json"));
  assert.equal(copilot.owner.name, "Troy Taylor");
  assert.equal(copilot.plugins.length, 1);
  const [entry] = copilot.plugins;
  assert.match(entry.name, NAME);
  assert.equal(entry.source, "./plugins/plugin-almanac");
  assert.ok(existsSync(join(root, "plugins", "plugin-almanac")));
});

test("the plugin manifests agree and follow the Agent Plugins schema", () => {
  const manifest = json("plugins/plugin-almanac/plugin.json");
  assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.match(manifest.name, NAME);
  assert.ok(manifest.name.length <= 64);
  const allowed = new Set(["$schema", "name", "version", "description", "author", "homepage", "repository", "license", "keywords", "extensions"]);
  for (const key of Object.keys(manifest)) assert.ok(allowed.has(key), `unexpected key ${key}`);
  const claude = json("plugins/plugin-almanac/.claude-plugin/plugin.json");
  assert.equal(claude.name, manifest.name);
  assert.equal(claude.version, manifest.version);
  assert.equal(json(".github/plugin/marketplace.json").plugins[0].version, manifest.version);
  assert.equal(manifest.author.name, "Troy Taylor");
});

test("each skill folder has a SKILL.md whose name matches the folder and whose description says when to use it", () => {
  const dir = join(root, "plugins", "plugin-almanac", "skills");
  const skills = readdirSync(dir);
  assert.deepEqual(skills.sort(), ["build-on-an-existing-plugin", "find-copilot-plugins"]);
  for (const folder of skills) {
    const text = read(`plugins/plugin-almanac/skills/${folder}/SKILL.md`);
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)?.[1];
    assert.ok(front, `${folder} has frontmatter`);
    const name = /^name:\s*(.+)$/m.exec(front)?.[1].trim();
    const description = /^description:\s*(.+)$/m.exec(front)?.[1].trim();
    assert.equal(name, folder);
    assert.match(name, NAME);
    assert.ok(description && description.length > 40 && description.length <= 1024, `${folder} description length`);
    assert.match(description, /Use when/);
  }
});

test("the skills only name commands, files and addresses that exist", () => {
  const text = ["find-copilot-plugins", "build-on-an-existing-plugin"].map((s) => read(`plugins/plugin-almanac/skills/${s}/SKILL.md`)).join("\n");
  for (const url of ["https://pluginalmanac.com/data/catalog.json", "https://pluginalmanac.com/archive/changes.json", "https://pluginalmanac.com/archive/popularity.json"]) assert.ok(text.includes(url), url);
  for (const tool of ["search_plugins", "get_plugin", "get_skill_file", "list_changes", "list_categories", "popular_plugins"]) assert.ok(text.includes(tool), tool);
  for (const cmd of ["wiqd plugin validate --mode source --env dev", "wiqd plugin provision --env dev", "wiqd plugin share --env dev --scope users", "wiqd almanac scaffold"]) assert.ok(text.includes(cmd), cmd);
  assert.ok(!/wiqd\.plugin\.json/.test(text), "wiqd.plugin.json is ignored by WIQD");
});
