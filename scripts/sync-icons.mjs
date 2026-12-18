// Adds publisher logos and links to an existing catalog.json without contacting Microsoft Graph.
//
//   node scripts/sync-icons.mjs [--data <dir>]
//
// Reads <dir>/catalog.json (default public/data), downloads logos into <dir>/icons and writes iconUrl,
// privacyUrl and termsUrl back.
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { addPublicDetails } from "./lib/icons.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const argIndex = process.argv.indexOf("--data");
const dataDir = resolve(argIndex > 0 ? process.argv[argIndex + 1] : join(here, "..", "public", "data"));
const file = join(dataDir, "catalog.json");

const catalog = JSON.parse(readFileSync(file, "utf8"));
console.log(`Adding logos and links to ${catalog.plugins.length} plugins...`);
const result = await addPublicDetails(catalog.plugins, dataDir);

const temp = `${file}.tmp`;
writeFileSync(temp, JSON.stringify(catalog, null, 2));
renameSync(temp, file);

console.log(`${result.saved} logos saved (${(result.bytes / 1024 / 1024).toFixed(1)} MB), ${result.withoutLogo} plugins without a logo`);
for (const f of result.failures.slice(0, 10)) console.log(`  failed: ${f}`);
