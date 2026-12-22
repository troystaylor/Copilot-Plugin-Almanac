// Runs one of the project's scripts as a real child process with the network replaced (see preload.mjs).
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, "..", "..");
export const preload = pathToFileURL(join(here, "preload.mjs")).href;

export const makeTemp = (prefix = "almanac-e2e-") => mkdtempSync(join(tmpdir(), prefix));

/**
 * Runs `node --import preload <script> ...args` and resolves with the exit code, output and every request the script made.
 * `handler` is the file name of a module in test/support that answers the requests; `fixture` is passed to it.
 */
export function runScript({ script, args = [], env = {}, fixture = {}, handler, cwd = repoRoot, timeoutMs = 120_000 }) {
  const work = makeTemp("almanac-run-");
  const fixtureFile = join(work, "fixture.json");
  const logFile = join(work, "requests.jsonl");
  writeFileSync(fixtureFile, JSON.stringify(fixture));
  writeFileSync(logFile, "");

  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, ["--import", preload, script, ...args], {
      cwd,
      env: {
        ...process.env,
        IDENTITY_ENDPOINT: "http://identity.test/token",
        IDENTITY_HEADER: "test-header",
        MOCK_HANDLER: join(here, handler),
        MOCK_FIXTURE: fixtureFile,
        MOCK_LOG: logFile,
        ...env,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${script} did not finish in ${timeoutMs} ms.\n${stdout}\n${stderr}`));
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      const requests = existsSync(logFile)
        ? readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
        : [];
      resolveRun({ code, stdout, stderr, output: stdout + stderr, requests });
    });
  });
}
