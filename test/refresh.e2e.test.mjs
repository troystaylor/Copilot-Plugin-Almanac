import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeTemp, repoRoot, runScript } from "./support/run.mjs";
import { gitSha } from "./support/github-handler.mjs";
import { plugin, catalog } from "./helpers.mjs";

const today = new Date().toISOString().slice(0, 10);
const usToday = `${today.slice(5, 7)}/${today.slice(8, 10)}/${today.slice(0, 4)}`;
const json = (o) => JSON.stringify(o, null, 2);

const REMOTE = catalog([plugin("A", "Alpha", { version: "1.0.0", updated: "2026-12-10T00:00:00Z" }), plugin("B", "Beta"), plugin("C", "Gamma")], "2026-12-20T11:00:00Z");
const LOCAL = catalog([plugin("A", "Alpha", { version: "1.1.0", updated: "2026-12-21T00:00:00Z" }), plugin("C", "Gamma"), plugin("D", "Delta", { version: "1.0.0", updated: "2026-12-21T00:00:00Z" })], `${today}T11:00:00Z`);

/**
 * Runs refresh.mjs in a throwaway copy of the project, against a fake GitHub repo holding `remote` files.
 * Returns what was committed: `committed` maps repo path to text (or null for a deletion).
 */
async function refresh({ remote = {}, local = LOCAL, env = {}, localFiles = {}, fixture = {} }) {
  const root = makeTemp("almanac-refresh-");
  try {
    cpSync(join(repoRoot, "scripts"), join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
    mkdirSync(join(root, "public", "data", "icons"), { recursive: true });
    writeFileSync(join(root, "public", "data", "catalog.json"), typeof local === "string" ? local : json(local));
    for (const [name, text] of Object.entries(localFiles)) writeFileSync(join(root, "public", "data", "icons", name), text);

    const r = await runScript({
      script: join(root, "scripts", "refresh.mjs"),
      cwd: root,
      handler: "github-handler.mjs",
      fixture: { files: remote, ...fixture },
      env: { GITHUB_PUBLISH_TOKEN: "ghp_test", GITHUB_REPO: "o/r", SKIP_SYNC: "1", MIN_PLUGINS: "1", MANAGED_IDENTITY: "1", ...env },
    });

    const blobs = new Map();
    for (const q of r.requests.filter((q) => q.method === "POST" && q.url.endsWith("/git/blobs"))) {
      const bytes = Buffer.from(JSON.parse(q.body).content, "base64");
      blobs.set(gitSha(bytes), bytes.toString("utf8"));
    }
    const treeRequest = r.requests.find((q) => q.method === "POST" && q.url.endsWith("/git/trees"));
    const committed = treeRequest
      ? Object.fromEntries(JSON.parse(treeRequest.body).tree.map((e) => [e.path, e.sha === null ? null : blobs.get(e.sha)]))
      : null;
    const commitRequest = r.requests.find((q) => q.method === "POST" && q.url.endsWith("/git/commits"));
    const emails = r.requests.filter((q) => q.url.includes("/emails:send")).map((q) => JSON.parse(q.body));
    return { ...r, committed, commit: commitRequest && JSON.parse(commitRequest.body), emails, ordered: r.requests.map((q) => `${q.method} ${q.url}`) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const remoteFiles = (extra = {}) => ({ "public/data/catalog.json": json(REMOTE), ...extra });

test("a normal run commits the catalog, the archive of what left, and the change log, as the site owner", async () => {
  const r = await refresh({ remote: remoteFiles({ "public/data/icons/old.png": "x" }) });
  assert.equal(r.code, 0, r.output);

  assert.deepEqual(Object.keys(r.committed).sort(), ["public/archive/changes.json", "public/archive/removed.json", "public/data/catalog.json", "public/data/icons/old.png"]);
  assert.equal(r.committed["public/data/icons/old.png"], null, "a logo that is no longer produced is deleted");

  const archive = JSON.parse(r.committed["public/archive/removed.json"]);
  assert.deepEqual(archive.map((p) => [p.name, p.removed]), [["Beta", { on: today, lastSeen: "2026-12-20" }]]);

  const [entry] = JSON.parse(r.committed["public/archive/changes.json"]);
  assert.equal(entry.date, today);
  assert.deepEqual(entry.added.map((p) => p.slug), ["delta"]);
  assert.deepEqual(entry.updated.map((p) => [p.slug, p.reasons]), [["alpha", ["version 1.0.0 to 1.1.0"]]]);
  assert.deepEqual(entry.removed.map((p) => p.slug), ["beta"]);

  assert.equal(r.commit.message, "Update catalog: 3 plugins, 0 skills");
  assert.equal(r.commit.author.name, "Troy Simeon Taylor");
  assert.equal(r.commit.author.email, "44444967+troystaylor@users.noreply.github.com");
  assert.ok(!/co-authored-by/i.test(r.commit.message));
  assert.deepEqual(r.commit.parents, ["c0"]);
  assert.ok(r.ordered.at(-1).startsWith("PATCH https://api.github.com/repos/o/r/git/refs/heads/main"), "the branch moves last");
  assert.ok(r.requests.every((q) => !q.headers?.authorization || q.headers.authorization.startsWith("Bearer ")));
});

test("nothing is committed when nothing changed", async () => {
  const same = json(LOCAL);
  const r = await refresh({ local: same, remote: { "public/data/catalog.json": same, "public/archive/removed.json": "[]", "public/archive/changes.json": "[]" } });
  assert.equal(r.code, 0, r.output);
  assert.match(r.output, /Nothing changed in the repo/);
  assert.equal(r.committed, null);
});

test("a catalog containing a field that must never be published stops the run before anything is sent", async () => {
  const bad = { ...LOCAL, plugins: [{ ...LOCAL.plugins[0], isBlocked: false }] };
  const r = await refresh({ local: bad, remote: remoteFiles() });
  assert.equal(r.code, 1);
  assert.match(r.output, /Refresh failed: The catalog contains "isBlocked"/);
  assert.ok(!r.requests.some((q) => q.method === "POST" || q.method === "PATCH"));
});

test("a sync that returned too few plugins is not published", async () => {
  const r = await refresh({ remote: remoteFiles(), env: { MIN_PLUGINS: "10" } });
  assert.equal(r.code, 1);
  assert.match(r.output, /Only 3 plugins were synced; expected at least 10/);
  assert.equal(r.committed, null);
});

test("a missing publish token fails immediately", async () => {
  const r = await refresh({ remote: remoteFiles(), env: { GITHUB_PUBLISH_TOKEN: "" } });
  assert.equal(r.code, 1);
  assert.match(r.output, /GITHUB_PUBLISH_TOKEN is not set/);
  assert.equal(r.requests.length, 0);
});

test("a sudden mass disappearance is published as a catalog but not archived or announced as removals", async () => {
  const many = catalog(Array.from({ length: 100 }, (_, i) => plugin(`P${i}`, `Plugin ${i}`)), "2026-12-20T11:00:00Z");
  const few = catalog(many.plugins.slice(0, 10), `${today}T11:00:00Z`);
  const r = await refresh({ local: few, remote: { "public/data/catalog.json": json(many) } });
  assert.equal(r.code, 0, r.output);
  assert.match(r.output, /Archive skipped: 90 plugins disappeared at once/);
  assert.ok("public/data/catalog.json" in r.committed);
  assert.ok(!("public/archive/removed.json" in r.committed));
});

test("the first ever publish (no previous catalog in the repo) writes no archive or change log", async () => {
  const r = await refresh({ remote: {} });
  assert.equal(r.code, 0, r.output);
  assert.deepEqual(Object.keys(r.committed), ["public/data/catalog.json"]);
});

test("version history is extended from the copy in the repo, and left alone when there is none", async () => {
  const withHistory = await refresh({ remote: remoteFiles({ "public/archive/versions.json": JSON.stringify({ A: [{ version: "1.0.0", date: "2026-12-10", seen: "2026-12-18" }] }) }) });
  const history = JSON.parse(withHistory.committed["public/archive/versions.json"]);
  assert.deepEqual(history.A.map((v) => v.version), ["1.0.0", "1.1.0"]);
  assert.deepEqual(history.D.map((v) => v.version), ["1.0.0"]);
  assert.match(withHistory.output, /Versions: 2 new version entries/);

  const without = await refresh({ remote: remoteFiles() });
  assert.ok(!("public/archive/versions.json" in without.committed), "history is never restarted from nothing");
});

test("a network error talking to GitHub is retried", async () => {
  const r = await refresh({ remote: remoteFiles(), fixture: { networkErrorOnce: true } });
  assert.equal(r.code, 0, r.output);
  assert.match(r.output, /Network error talking to GitHub \(UND_ERR_SOCKET\); retrying/);
  assert.ok(r.committed);
});

test("the daily email is sent to everyone listed, after the site is published, and only for real changes", async () => {
  const env = { DIGEST_TO: "a@x.com, b@x.com", DIGEST_FROM: "from@x.com", ACS_ENDPOINT: "https://acs.test" };
  const r = await refresh({ remote: remoteFiles(), env });
  assert.equal(r.code, 0, r.output);
  assert.equal(r.emails.length, 1);
  assert.equal(r.emails[0].senderAddress, "from@x.com");
  assert.deepEqual(r.emails[0].recipients.to, [{ address: "a@x.com" }, { address: "b@x.com" }]);
  assert.equal(r.emails[0].content.subject, `Copilot Plugin Almanac: 1 new, 1 updated, 1 removed (${usToday})`);
  const sendIndex = r.ordered.findIndex((x) => x.includes("/emails:send"));
  assert.ok(sendIndex > r.ordered.findIndex((x) => x.startsWith("PATCH")), "the email follows the publish");

  const same = json(LOCAL);
  const quiet = await refresh({ local: same, remote: { "public/data/catalog.json": same, "public/archive/removed.json": "[]", "public/archive/changes.json": "[]" }, env });
  assert.equal(quiet.emails.length, 0);
  assert.match(quiet.output, /no new, updated or removed plugins, so no email/);
});

test("a failed email does not fail the run, because the site is already updated", async () => {
  const env = { DIGEST_TO: "a@x.com", DIGEST_FROM: "from@x.com", ACS_ENDPOINT: "https://acs.test" };
  const r = await refresh({ remote: remoteFiles(), env, fixture: { acsStatus: 500 } });
  assert.equal(r.code, 0, r.output);
  assert.match(r.output, /Digest failed: Email send failed: 500/);
  assert.ok(r.committed);
});

test("the popularity ranking is published as order only, for live plugins, and only when it changes", async () => {
  const env = { ANALYTICS_WORKSPACE_ID: "ws" };
  const rows = [{ slug: "alpha", pageViews: 5 }, { slug: "delta", pageViews: 1 }, { slug: "ghost", pageViews: 9 }];
  const r = await refresh({ remote: remoteFiles(), env, fixture: { popularityRows: rows } });
  assert.equal(r.code, 0, r.output);
  const popularity = JSON.parse(r.committed["public/archive/popularity.json"]);
  assert.deepEqual(popularity.order, ["alpha", "delta"], "a plugin that is not in the catalog is dropped");
  assert.deepEqual(popularity.top, ["alpha"]);
  assert.equal(popularity.days, 30);
  assert.ok(!JSON.stringify(popularity).includes("pageViews"), "no counts are published");

  const unchanged = await refresh({ remote: remoteFiles({ "public/archive/popularity.json": JSON.stringify({ generatedAt: "x", days: 30, top: ["alpha"], order: ["alpha", "delta"] }) }), env, fixture: { popularityRows: rows } });
  assert.ok(!("public/archive/popularity.json" in unchanged.committed));
  assert.match(unchanged.output, /Popularity: unchanged/);
});

test("a failed usage query is logged and does not stop the publish", async () => {
  const r = await refresh({ remote: remoteFiles(), env: { ANALYTICS_WORKSPACE_ID: "ws" }, fixture: { workspaceStatus: 403 } });
  assert.equal(r.code, 0, r.output);
  assert.match(r.output, /Popularity skipped: Log Analytics query failed: 403/);
  assert.ok(r.committed);
});

test("the usage report goes to its own recipients when forced, and a failure to send it is not fatal", async () => {
  const env = { ANALYTICS_WORKSPACE_ID: "ws", FORCE_POPULARITY_REPORT: "1", POPULARITY_TO: "owner@x.com", DIGEST_FROM: "from@x.com", ACS_ENDPOINT: "https://acs.test" };
  const r = await refresh({ remote: remoteFiles(), env });
  assert.equal(r.code, 0, r.output);
  const report = r.emails.find((e) => e.content.subject.startsWith("Copilot Plugin Almanac usage, week to"));
  assert.deepEqual(report.recipients.to, [{ address: "owner@x.com" }]);
  assert.ok(report.content.subject.endsWith(`${usToday}`));

  const failed = await refresh({ remote: remoteFiles(), env, fixture: { acsStatus: 500 } });
  assert.equal(failed.code, 0);
  assert.match(failed.output, /Usage report failed/);
});
