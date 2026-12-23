import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INDEXNOW_ENDPOINT, INDEXNOW_KEY, submitToIndexNow, urlsForEntry } from "../scripts/lib/indexnow.mjs";
import { makeTemp, repoRoot, runScript } from "./support/run.mjs";
import { reply, withFetch } from "./support/network.mjs";

const item = (slug, extra = {}) => ({ slug, name: slug, publisher: "p", ...extra });
const entry = (parts) => ({ date: "2026-12-22", added: [], updated: [], removed: [], ...parts });

test("the key file the protocol checks is published and matches the key", () => {
  const file = join(repoRoot, "public", `${INDEXNOW_KEY}.txt`);
  assert.ok(existsSync(file), "public/<key>.txt exists");
  assert.equal(readFileSync(file, "utf8").trim(), INDEXNOW_KEY);
  assert.match(INDEXNOW_KEY, /^[a-f0-9]{32}$/);
});

test("new, really updated and removed plugins are submitted, with the home page and changelog that list them", () => {
  const urls = urlsForEntry(entry({ added: [item("new-one")], updated: [item("changed", { reasons: ["version 1 to 2"] })], removed: [item("gone")] }));
  assert.deepEqual(urls, [
    "https://pluginalmanac.com/",
    "https://pluginalmanac.com/changelog/",
    "https://pluginalmanac.com/plugins/new-one/",
    "https://pluginalmanac.com/plugins/changed/",
    "https://pluginalmanac.com/plugins/gone/",
  ]);
});

test("a plugin that was only republished with nothing visible is not submitted, and a day with nothing is empty", () => {
  assert.deepEqual(urlsForEntry(entry({ updated: [item("quiet", { reasons: ["republished, no change to version, skills or server (updated 12/21/2026 to 12/22/2026)"] })] })), []);
  assert.deepEqual(urlsForEntry(entry({})), []);
  assert.deepEqual(urlsForEntry(undefined), []);
});

test("a plugin listed twice in a day is submitted once", () => {
  const urls = urlsForEntry(entry({ added: [item("a")], updated: [item("a", { reasons: ["1 skill added"] })] }));
  assert.equal(urls.filter((u) => u.endsWith("/plugins/a/")).length, 1);
});

test("the submission names the host, the key and where the key file is", async () => {
  await withFetch(
    (url) => (url === INDEXNOW_ENDPOINT ? reply(url, "", { status: 200 }) : undefined),
    async (calls) => {
      const result = await submitToIndexNow(["https://pluginalmanac.com/", "https://pluginalmanac.com/plugins/a/"]);
      assert.deepEqual(result, { sent: 2, status: 200 });
      assert.equal(calls[0].init.method, "POST");
      assert.deepEqual(JSON.parse(calls[0].init.body), {
        host: "pluginalmanac.com",
        key: INDEXNOW_KEY,
        keyLocation: `https://pluginalmanac.com/${INDEXNOW_KEY}.txt`,
        urlList: ["https://pluginalmanac.com/", "https://pluginalmanac.com/plugins/a/"],
      });
    },
  );
});

test("202 is accepted, any refusal is reported with its status, and an empty list sends nothing", async () => {
  await withFetch((url) => reply(url, "", { status: 202 }), async () => assert.equal((await submitToIndexNow(["https://pluginalmanac.com/"])).status, 202));
  await withFetch((url) => reply(url, "key not found", { status: 403 }), () => assert.rejects(() => submitToIndexNow(["https://pluginalmanac.com/"]), /403 key not found/));
  await withFetch(() => undefined, async () => assert.deepEqual(await submitToIndexNow([]), { sent: 0 }));
});

test("the script submits today's changes, and a failure is a warning that does not fail the run", async () => {
  const root = makeTemp("almanac-indexnow-");
  try {
    cpSync(join(repoRoot, "scripts"), join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
    mkdirSync(join(root, "public", "archive"), { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    writeFileSync(join(root, "public", "archive", "changes.json"), JSON.stringify([entry({ date: today, added: [item("fresh")] }), entry({ date: "2020-01-01", added: [item("old")] })]));

    const ok = await runScript({ script: join(root, "scripts", "indexnow.mjs"), cwd: root, handler: "indexnow-handler.mjs" });
    assert.equal(ok.code, 0, ok.output);
    assert.match(ok.stdout, /sent 3 addresses/);
    const sent = JSON.parse(ok.requests.find((r) => r.url.includes("indexnow")).body);
    assert.deepEqual(sent.urlList, ["https://pluginalmanac.com/", "https://pluginalmanac.com/changelog/", "https://pluginalmanac.com/plugins/fresh/"]);

    const refused = await runScript({ script: join(root, "scripts", "indexnow.mjs"), cwd: root, handler: "indexnow-handler.mjs", fixture: { status: 429 } });
    assert.equal(refused.code, 0, "a refusal must not fail the deployment");
    assert.match(refused.stdout, /::warning::IndexNow submission failed: IndexNow refused the submission: 429/);

    const none = await runScript({ script: join(root, "scripts", "indexnow.mjs"), cwd: root, handler: "indexnow-handler.mjs", args: ["--date", "2021-01-01"] });
    assert.match(none.stdout, /nothing to send/);
    assert.ok(!none.requests.some((r) => r.url.includes("indexnow")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
