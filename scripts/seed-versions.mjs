// One-off: builds public/archive/versions.json from the catalog snapshots already in git history, so the version history
// starts with whatever earlier syncs saw instead of from today. Safe to re-run; it rebuilds the file from scratch.
//
//   node scripts/seed-versions.mjs
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { updateVersions } from "./lib/versions.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};

const commits = git("log", "--reverse", "--format=%H %ad", "--date=short", "--", "public/data/catalog.json")
  .trim()
  .split("\n")
  .map((l) => l.split(" "));

let history = {};
for (const [hash, date] of commits) {
  let catalog;
  try {
    catalog = JSON.parse(git("show", `${hash}:public/data/catalog.json`));
  } catch {
    continue;
  }
  const r = updateVersions(history, catalog.plugins ?? [], date);
  history = r.history;
  console.log(`${date} ${hash.slice(0, 7)}: ${r.added} new entries`);
}

const out = join(root, "public", "archive", "versions.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(history));
const multi = Object.values(history).filter((l) => l.length > 1).length;
console.log(`${Object.keys(history).length} plugins, ${multi} with more than one version, written to ${out}`);
