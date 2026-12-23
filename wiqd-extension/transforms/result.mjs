// Turns the almanac binary's JSON stdout into the `transform` scope used by the manifest's render and jsonData.
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const stdout = String(input.upstream?.stdout ?? '').trim();

let parsed;
try {
  parsed = JSON.parse(stdout);
} catch {
  process.stderr.write('The almanac command did not return valid JSON.');
  process.stderr.write('\nERROR_CODE=ALMANAC_BAD_OUTPUT\n');
  process.exit(1);
}
process.stdout.write(JSON.stringify({ data: parsed.data ?? {}, view: parsed.view ?? {} }));
