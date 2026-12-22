// One-off: fills the start of public/archive/changes.json from the catalog snapshots in git history, so the changelog
// does not begin on the day logging was added. Days already in the file are kept as they are; only earlier days are added.
//
//   node scripts/seed-changelog.mjs
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addEntry, entryFor } from "./lib/changelog.mjs";
import { diffCatalogs } from "./lib/digest.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const file = join(root, "public", "archive", "changes.json");
const git = (...args) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};

const existing = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
const firstLogged = existing[0]?.date ?? "9999-12-31";
const liveNow = new Set(JSON.parse(readFileSync(join(root, "public", "data", "catalog.json"), "utf8")).plugins.map((p) => p.name.toLowerCase()));

const commits = git("log", "--reverse", "--format=%H %ad", "--date=short", "--", "public/data/catalog.json")
  .trim().split("\n").map((l) => l.split(" "));

let log = existing;
let previous = null;
for (const [hash, date] of commits) {
  let catalog;
  try { catalog = JSON.parse(git("show", `${hash}:public/data/catalog.json`)); } catch { continue; }
  // The launch day's snapshots are a prototype import settling, not news, so the log starts the day after.
  if (previous && date > commits[0][1] && date < firstLogged) {
    const changes = diffCatalogs(previous, catalog);
    // A plugin whose name is still live moved between sources; it was not removed.
    changes.removed = changes.removed.filter((p) => !liveNow.has(p.name.toLowerCase()));
    const { log: next, entry } = addEntry(log, entryFor(changes, date), { keepDays: 3650 });
    log = next;
    console.log(`${date} ${hash.slice(0, 7)}: ${entry.added.length} new, ${entry.updated.length} updated, ${entry.removed.length} removed`);
  }
  previous = catalog;
}
writeFileSync(file, JSON.stringify(log, null, 2));
console.log(`${log.length} days in the change log.`);

