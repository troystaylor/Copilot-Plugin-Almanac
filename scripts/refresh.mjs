// Refreshes the public Almanac: syncs the catalog from Microsoft Graph and commits it to the site's GitHub repo.
// A GitHub Actions workflow in that repo builds and deploys GitHub Pages on every push.
//
//   node scripts/refresh.mjs
//
// Runs inside the Azure Container Apps job and signs in to Graph as the job's managed identity. Environment:
//   GITHUB_PUBLISH_TOKEN  fine-grained token with Contents: read and write on the repo (required)
//   GITHUB_REPO           owner/name of the site's repo (default troystaylor/Copilot-Plugin-Almanac)
//   GITHUB_BRANCH         branch to commit to (default main)
//   MANAGED_IDENTITY      set to 1 so the Graph sync uses the managed identity (the job sets this)
//   MIN_PLUGINS           smallest plugin count that is accepted as a good sync (default 300)
//   SKIP_SYNC             set to 1 to publish the files already in public/data (for testing)
//   DIGEST_TO             comma-separated addresses for the daily change email (leave unset for no email)
//   DIGEST_FROM           sender address on the Communication Services email domain
//   ACS_ENDPOINT          https endpoint of the Communication Services resource
//   DIGEST_BASELINE_REF   git ref to compare against instead of the live branch (for testing the email)
//
// Nothing is committed unless the sync succeeds and passes the sanity checks, so a failed or partial sync
// leaves the live site as it was.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { diffCatalogs, hasChanges, renderDigest, sendDigest, subjectFor } from "./lib/digest.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = join(root, "public", "data");
const log = (msg) => console.log(`[${new Date().toISOString()}] ${msg}`);
const token = process.env.GITHUB_PUBLISH_TOKEN;
const repo = process.env.GITHUB_REPO ?? "troystaylor/Copilot-Plugin-Almanac";
const branch = process.env.GITHUB_BRANCH ?? "main";
const minPlugins = Number(process.env.MIN_PLUGINS ?? 300);
const author = { name: "Troy Simeon Taylor", email: "44444967+troystaylor@users.noreply.github.com" };
const digestTo = (process.env.DIGEST_TO ?? "").split(",").map((s) => s.trim()).filter(Boolean);

function run(command, args) {
  const r = spawnSync(command, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) throw new Error(`${command} ${args.join(" ")} exited with ${r.status}`);
}

function checkCatalog() {
  const catalog = JSON.parse(readFileSync(join(dataDir, "catalog.json"), "utf8"));
  const plugins = catalog.plugins ?? [];
  if (plugins.length < minPlugins) {
    throw new Error(`Only ${plugins.length} plugins were synced; expected at least ${minPlugins}. Not publishing.`);
  }
  const raw = JSON.stringify(catalog);
  for (const marker of ["referenceId", "CLIENT_SECRET", "isBlocked", "availableTo"]) {
    if (raw.includes(marker)) throw new Error(`The catalog contains "${marker}". Not publishing.`);
  }
  const skills = plugins.reduce((n, p) => n + p.skills.length, 0);
  log(`Catalog check passed: ${plugins.length} plugins, ${skills} skills.`);
  return { plugins: plugins.length, skills };
}

async function github(path, { method = "GET", body } = {}) {
  const r = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "almanac-sync",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`GitHub ${method} ${path} failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

const gitBlobSha = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

/** Local files that belong in the repo, keyed by repo path: the catalog and its logos. */
function localFiles() {
  const files = new Map([["public/data/catalog.json", readFileSync(join(dataDir, "catalog.json"))]]);
  for (const f of readdirSync(join(dataDir, "icons"))) {
    files.set(`public/data/icons/${f}`, readFileSync(join(dataDir, "icons", f)));
  }
  return files;
}

/** Commits only the files that changed, in one commit, using the Git Data API (no git binary needed). */
async function publish(summary) {
  const ref = await github(`/git/ref/heads/${branch}`);
  const baseCommit = await github(`/git/commits/${ref.object.sha}`);
  const baseTree = await github(`/git/trees/${baseCommit.tree.sha}?recursive=1`);
  if (baseTree.truncated) throw new Error("The repo tree is too large to compare. Not publishing.");

  const remote = new Map(
    baseTree.tree.filter((e) => e.type === "blob" && e.path.startsWith("public/data/")).map((e) => [e.path, e.sha]),
  );
  const local = localFiles();

  const entries = [];
  for (const [path, bytes] of local) {
    if (remote.get(path) === gitBlobSha(bytes)) continue;
    const blob = await github("/git/blobs", { method: "POST", body: { content: bytes.toString("base64"), encoding: "base64" } });
    entries.push({ path, mode: "100644", type: "blob", sha: blob.sha });
  }
  for (const path of remote.keys()) {
    if (!local.has(path)) entries.push({ path, mode: "100644", type: "blob", sha: null });
  }
  if (entries.length === 0) {
    log("Nothing changed in the repo.");
    return;
  }

  const tree = await github("/git/trees", { method: "POST", body: { base_tree: baseCommit.tree.sha, tree: entries } });
  const now = new Date().toISOString();
  const commit = await github("/git/commits", {
    method: "POST",
    body: {
      message: `Update catalog: ${summary.plugins} plugins, ${summary.skills} skills`,
      tree: tree.sha,
      parents: [ref.object.sha],
      author: { ...author, date: now },
      committer: { ...author, date: now },
    },
  });
  await github(`/git/refs/heads/${branch}`, { method: "PATCH", body: { sha: commit.sha } });
  log(`Committed ${entries.length} changed files to ${repo}@${branch}.`);
}

/** The catalog as it is in the repo right now, before this run replaces it. */
async function previousCatalog() {
  const ref = process.env.DIGEST_BASELINE_REF ?? branch;
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/public/data/catalog.json?ref=${encodeURIComponent(ref)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github.raw+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "almanac-sync",
    },
  });
  if (!r.ok) throw new Error(`could not read the previous catalog: ${r.status}`);
  return r.json();
}

/** Emails what changed since the previous catalog. Sends nothing when nothing changed. */
async function sendChangeDigest(previous) {
  const next = JSON.parse(readFileSync(join(dataDir, "catalog.json"), "utf8"));
  const changes = diffCatalogs(previous, next);
  if (!hasChanges(changes)) {
    log("Digest: no new, updated or removed plugins, so no email.");
    return;
  }
  const date = new Date().toISOString().slice(0, 10);
  const { html, text } = renderDigest(changes, date, next.generatedAt);
  await sendDigest({
    endpoint: process.env.ACS_ENDPOINT,
    sender: process.env.DIGEST_FROM,
    recipients: digestTo,
    subject: subjectFor(changes, date),
    html,
    text,
  });
  log(`Digest sent to ${digestTo.length} recipients: ${changes.added.length} new, ${changes.updated.length} updated, ${changes.removed.length} removed.`);
}

async function main() {
  if (!token) throw new Error("GITHUB_PUBLISH_TOKEN is not set.");

  // Read the catalog that is live now, so the digest can say what this run changes.
  let previous = null;
  if (digestTo.length) {
    try {
      previous = await previousCatalog();
    } catch (e) {
      log(`Digest skipped: ${e.message}`);
    }
  }

  if (process.env.SKIP_SYNC === "1") {
    log("SKIP_SYNC is set; publishing the files already in public/data.");
  } else {
    log("Syncing from Microsoft Graph...");
    run("node", ["scripts/sync-graph.mjs", "--managed-identity", "--out", "public/data"]);
  }
  const summary = checkCatalog();

  log("Publishing to GitHub...");
  await publish(summary);
  log("Deployed.");

  // The site is already updated, so a failed email must not fail the run.
  if (previous) {
    try {
      await sendChangeDigest(previous);
    } catch (e) {
      log(`Digest failed: ${e.message}`);
    }
  }
}

main().catch((e) => {
  log(`Refresh failed: ${e.message}`);
  process.exit(1);
});
