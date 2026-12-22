// Tells search engines which plugin pages changed in today's nightly run, using IndexNow. Run by the Pages workflow after
// the new site is live (see .github/workflows/pages.yml), so the pages exist by the time they are crawled.
//
//   node scripts/indexnow.mjs [--date YYYY-MM-DD] [--dry-run]
//
// A failure here never fails the deployment: it only prints a warning.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { submitToIndexNow, urlsForEntry } from "./lib/indexnow.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => args[args.indexOf(`--${name}`) + 1];
const date = flag("date") ? value("date") : new Date().toISOString().slice(0, 10);

try {
  const file = join(root, "public", "archive", "changes.json");
  const log = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const urls = urlsForEntry(log.find((e) => e.date === date));
  if (urls.length === 0) {
    console.log(`IndexNow: no plugin pages changed on ${date}, nothing to send.`);
  } else if (flag("dry-run")) {
    console.log(`IndexNow (dry run): would send ${urls.length} addresses:\n${urls.join("\n")}`);
  } else {
    const result = await submitToIndexNow(urls);
    console.log(`IndexNow: sent ${result.sent} addresses (HTTP ${result.status}).`);
  }
} catch (e) {
  console.log(`::warning::IndexNow submission failed: ${e.message}`);
}
