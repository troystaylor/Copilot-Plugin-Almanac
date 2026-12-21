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
//   ANALYTICS_WORKSPACE_ID  Log Analytics workspace ID holding the site's usage events; turns on the Trending list and weekly report
//   POPULARITY_TO         comma-separated addresses for the Monday usage report (default: DIGEST_TO)
//   FORCE_POPULARITY_REPORT  set to 1 to send the usage report today whatever the weekday (for testing)
//
// Nothing is committed unless the sync succeeds and passes the sanity checks, so a failed or partial sync
// leaves the live site as it was.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { updateArchive } from "./lib/archive.mjs";
import { usDate } from "./lib/dates.mjs";
import { updateVersions } from "./lib/versions.mjs";
import { assignSlugs } from "./lib/curated.mjs";
import { diffCatalogs, hasChanges, renderDigest, sendDigest, subjectFor } from "./lib/digest.mjs";
import { pickTrending, renderReport, runReport, queryWorkspace, trendingQuery } from "./lib/popularity.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = join(root, "public", "data");
const archiveFile = join(root, "public", "archive", "removed.json");
const changeLogFile = join(root, "public", "archive", "changes.json");
const trendingFile = join(root, "public", "archive", "trending.json");
const versionsFile = join(root, "public", "archive", "versions.json");
const CHANGE_LOG_DAYS = 120;
const workspaceId = process.env.ANALYTICS_WORKSPACE_ID;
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

/** fetch that tries again when the connection itself fails, which is not the same as GitHub answering with an error. */
async function fetchRetry(url, options, attempts = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, options);
    } catch (e) {
      if (attempt >= attempts) throw e;
      log(`Network error talking to GitHub (${e.cause?.code ?? e.cause?.message ?? e.message}); retrying in ${attempt * 2}s.`);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}

async function github(path, { method = "GET", body } = {}) {
  const r = await fetchRetry(`https://api.github.com/repos/${repo}${path}`, {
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

/** Local files that belong in the repo, keyed by repo path: the catalog, its logos and, when this run made one, the archive. */
function localFiles() {
  const files = new Map([["public/data/catalog.json", readFileSync(join(dataDir, "catalog.json"))]]);
  if (existsSync(archiveFile)) files.set("public/archive/removed.json", readFileSync(archiveFile));
  if (existsSync(changeLogFile)) files.set("public/archive/changes.json", readFileSync(changeLogFile));
  if (existsSync(trendingFile)) files.set("public/archive/trending.json", readFileSync(trendingFile));
  if (existsSync(versionsFile)) files.set("public/archive/versions.json", readFileSync(versionsFile));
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
    baseTree.tree
      .filter((e) => e.type === "blob" && (e.path.startsWith("public/data/") || e.path.startsWith("public/archive/")))
      .map((e) => [e.path, e.sha]),
  );
  const local = localFiles();

  const entries = [];
  for (const [path, bytes] of local) {
    if (remote.get(path) === gitBlobSha(bytes)) continue;
    const blob = await github("/git/blobs", { method: "POST", body: { content: bytes.toString("base64"), encoding: "base64" } });
    entries.push({ path, mode: "100644", type: "blob", sha: blob.sha });
  }
  for (const path of remote.keys()) {
    // Only the catalog and logos are replaced wholesale. The archive is kept unless this run rewrote it.
    if (path.startsWith("public/data/") && !local.has(path)) entries.push({ path, mode: "100644", type: "blob", sha: null });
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

/** A JSON file as it is in the repo right now, or null when it does not exist yet. */
async function repoJson(path, ref) {
  const r = await fetchRetry(`https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github.raw+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "almanac-sync",
    },
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`could not read ${path}: ${r.status}`);
  return r.json();
}

/**
 * Moves plugins that left the catalog into the archive, which the site keeps as history. Returns whether the
 * archive was updated. Nothing is written when too many plugins vanished at once to be believable.
 */
async function archiveRemoved(previous, previousArchive) {
  const next = JSON.parse(readFileSync(join(dataDir, "catalog.json"), "utf8"));
  const today = new Date().toISOString().slice(0, 10);
  const result = updateArchive(previous, next, previousArchive, today);
  if (result.suspicious) {
    log(`Archive skipped: ${result.gone.length} plugins disappeared at once, which looks like a bad sync rather than removals.`);
    return false;
  }
  mkdirSync(dirname(archiveFile), { recursive: true });
  writeFileSync(archiveFile, JSON.stringify(result.archive, null, 2));
  log(`Archive: ${result.gone.length} newly removed, ${result.returned.length} came back, ${result.archive.length} kept as history.`);
  return true;
}

/**
 * Adds today's changes to the running log that the weekly digest is built from (public/archive/changes.json), and drops
 * entries older than CHANGE_LOG_DAYS. Runs on the same day merge into one entry.
 */
function writeChangeLog(existing, changes, today) {
  const item = (p, extra) => ({ name: p.name, publisher: p.publisher, slug: p.slug, ...extra });
  const todays = {
    date: today,
    added: changes.added.map(({ plugin: p, slug }) => item({ ...p, slug }, { summary: p.shortDescription })),
    updated: changes.updated.map(({ plugin: p, slug, reasons }) => item({ ...p, slug }, { reasons })),
    removed: changes.removed.map((p) => item(p)),
  };
  const merge = (a, b) => [...new Map([...a, ...b].map((x) => [x.slug, x])).values()];
  const same = existing.find((e) => e.date === today);
  const entry = same
    ? { date: today, added: merge(same.added, todays.added), updated: merge(same.updated, todays.updated), removed: merge(same.removed, todays.removed) }
    : todays;
  const cutoff = new Date(Date.now() - CHANGE_LOG_DAYS * 86_400_000).toISOString().slice(0, 10);
  const kept = [...existing.filter((e) => e.date !== today && e.date >= cutoff), entry]
    .filter((e) => e.added.length + e.updated.length + e.removed.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  mkdirSync(dirname(changeLogFile), { recursive: true });
  writeFileSync(changeLogFile, JSON.stringify(kept, null, 2));
  log(`Change log: ${entry.added.length} new, ${entry.updated.length} updated, ${entry.removed.length} removed today; ${kept.length} days kept.`);
}

/**
 * Writes the public Trending list (public/archive/trending.json) from the past week's usage. The file is only rewritten when
 * the list changes, and a failed or empty query leaves the current list alone.
 */
async function writeTrending(previousTrending) {
  const catalog = JSON.parse(readFileSync(join(dataDir, "catalog.json"), "utf8"));
  const live = new Set(assignSlugs(catalog.plugins, []).live.map((p) => p.slug));
  const top = pickTrending(await queryWorkspace(workspaceId, trendingQuery(7))).filter((t) => live.has(t.slug));
  const same = JSON.stringify(top) === JSON.stringify(previousTrending?.top ?? []);
  // A first run writes the file even when empty, so the site's request for it succeeds.
  if (same && previousTrending) {
    log(`Trending: unchanged (${top.length} plugins).`);
    return;
  }
  mkdirSync(dirname(trendingFile), { recursive: true });
  writeFileSync(trendingFile, JSON.stringify({ generatedAt: new Date().toISOString(), top }, null, 2));
  log(`Trending: ${top.map((t) => t.slug).join(", ") || "none"}.`);
}

/** Emails the usage report on Mondays (UTC), or whenever FORCE_POPULARITY_REPORT is 1. */
async function sendUsageReport() {
  const to = (process.env.POPULARITY_TO ?? process.env.DIGEST_TO ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!to.length || !process.env.ACS_ENDPOINT) return;
  if (new Date().getUTCDay() !== 1 && process.env.FORCE_POPULARITY_REPORT !== "1") return;
  const date = new Date().toISOString().slice(0, 10);
  const report = await runReport(workspaceId, 7);
  const { html, text } = renderReport(report, usDate(date));
  await sendDigest({ endpoint: process.env.ACS_ENDPOINT, sender: process.env.DIGEST_FROM, recipients: to, subject: `Copilot Plugin Almanac usage, week to ${usDate(date)}`, html, text });
  log(`Usage report sent to ${to.length} recipients.`);
}

/** Emails what changed since the previous catalog. Sends nothing when nothing changed. */
async function sendChangeDigest(previous, archived) {
  const next = JSON.parse(readFileSync(join(dataDir, "catalog.json"), "utf8"));
  const changes = diffCatalogs(previous, next);
  // Removed plugins only have a page once they are in the archive.
  if (!archived) changes.removed = [];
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

  // Read the catalog and archive that are live now, to see what this run changes.
  let previous = null;
  let previousArchive = [];
  let previousChangeLog = [];
  let previousTrending = null;
  let previousVersions = null;
  try {
    const ref = process.env.DIGEST_BASELINE_REF ?? branch;
    previous = await repoJson("public/data/catalog.json", ref);
    previousArchive = (await repoJson("public/archive/removed.json", branch)) ?? [];
    previousChangeLog = (await repoJson("public/archive/changes.json", branch)) ?? [];
    previousTrending = await repoJson("public/archive/trending.json", branch);
    previousVersions = await repoJson("public/archive/versions.json", branch);
  } catch (e) {
    log(`Archive and digest skipped: ${e.message}`);
  }

  if (process.env.SKIP_SYNC === "1") {
    log("SKIP_SYNC is set; publishing the files already in public/data.");
  } else {
    log("Syncing from Microsoft Graph...");
    run("node", ["scripts/sync-graph.mjs", "--managed-identity", "--out", "public/data"]);
  }
  const summary = checkCatalog();

  let archived = false;
  // A baseline from another commit is for testing the email, and must not rewrite history.
  if (previous && !process.env.DIGEST_BASELINE_REF) archived = await archiveRemoved(previous, previousArchive);

  // The weekly digest is built from this log. It is kept even when no one is signed up for the daily email.
  if (previous && !process.env.DIGEST_BASELINE_REF) {
    const next = JSON.parse(readFileSync(join(dataDir, "catalog.json"), "utf8"));
    const changes = diffCatalogs(previous, next);
    if (!archived) changes.removed = [];
    writeChangeLog(previousChangeLog, changes, new Date().toISOString().slice(0, 10));
  }

  // Version history is only extended from the copy in the repo. If that could not be read, it is left alone rather than restarted.
  if (previousVersions && !process.env.DIGEST_BASELINE_REF) {
    const next = JSON.parse(readFileSync(join(dataDir, "catalog.json"), "utf8"));
    const { history, added } = updateVersions(previousVersions, next.plugins, new Date().toISOString().slice(0, 10));
    if (added > 0) {
      mkdirSync(dirname(versionsFile), { recursive: true });
      writeFileSync(versionsFile, JSON.stringify(history));
    }
    log(`Versions: ${added} new version entries.`);
  }

  if (workspaceId) {
    try {
      await writeTrending(previousTrending);
    } catch (e) {
      log(`Trending skipped: ${e.message}`);
    }
  }

  log("Publishing to GitHub...");
  await publish(summary);
  log("Deployed.");

  // The site is already updated, so a failed email must not fail the run.
  if (workspaceId) {
    try {
      await sendUsageReport();
    } catch (e) {
      log(`Usage report failed: ${e.message}`);
    }
  }
  if (previous && digestTo.length) {
    try {
      await sendChangeDigest(previous, archived);
    } catch (e) {
      log(`Digest failed: ${e.message}`);
    }
  }
}

main().catch((e) => {
  log(`Refresh failed: ${e.message}${e.cause ? ` (${e.cause.code ?? e.cause.message})` : ""}`);
  process.exit(1);
});
