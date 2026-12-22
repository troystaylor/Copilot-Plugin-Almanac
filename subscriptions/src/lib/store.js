// The subscriber list, in one Azure Table. It stays on a private network and is reached with the app's managed identity.
//
//   partition "s"  one row per subscriber, keyed by a hash of the lower-case email address
//   partition "t"  request counters for throttling (per visitor per hour, and confirmation emails per day)
//   partition "m"  bookkeeping, such as the date of the last weekly send
const { TableClient } = require("@azure/data-tables");
const { DefaultAzureCredential } = require("@azure/identity");
const crypto = require("node:crypto");
const config = require("./config");

let table;
async function getTable() {
  if (!table) {
    table = new TableClient(`https://${config.storageAccount()}.table.core.windows.net`, "subscribers", new DefaultAzureCredential());
    await table.createTable().catch((e) => {
      if (e.statusCode !== 409) throw e;
    });
  }
  return table;
}

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const token = () => crypto.randomBytes(24).toString("base64url");

/** Row key for an address. The address is trimmed and lower-cased first, so Foo@x.com and foo@x.com are one subscriber. */
const idFor = (email) => sha256(email.trim().toLowerCase()).slice(0, 32);

/** True when two token strings match, without leaking where they differ through timing. */
function sameToken(a, b) {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

async function getSubscriber(id) {
  const t = await getTable();
  try {
    return await t.getEntity("s", id);
  } catch (e) {
    if (e.statusCode === 404) return null;
    throw e;
  }
}

async function saveSubscriber(entity) {
  const t = await getTable();
  await t.upsertEntity({ partitionKey: "s", ...entity }, "Merge");
}

/** Every subscriber row, whatever its status. */
async function* allSubscribers() {
  const t = await getTable();
  for await (const e of t.listEntities({ queryOptions: { filter: "PartitionKey eq 's'" } })) yield e;
}

async function* confirmedSubscribers() {
  const t = await getTable();
  for await (const e of t.listEntities({ queryOptions: { filter: "PartitionKey eq 's' and status eq 'confirmed'" } })) yield e;
}

/**
 * Adds one to a counter and says whether it is still within the limit. Counters are keyed by an hour or a day, so
 * they reset on their own.
 */
async function withinLimit(key, limit) {
  const t = await getTable();
  let count = 0;
  try {
    count = (await t.getEntity("t", key)).count ?? 0;
  } catch (e) {
    if (e.statusCode !== 404) throw e;
  }
  if (count >= limit) return false;
  await t.upsertEntity({ partitionKey: "t", rowKey: key, count: count + 1 }, "Replace");
  return true;
}

async function getMeta(key) {
  const t = await getTable();
  try {
    return (await t.getEntity("m", key)).value;
  } catch (e) {
    if (e.statusCode === 404) return null;
    throw e;
  }
}

async function setMeta(key, value) {
  const t = await getTable();
  await t.upsertEntity({ partitionKey: "m", rowKey: key, value }, "Replace");
}

/** Removes a subscriber's row entirely, so nothing about them is kept. */
async function deleteSubscriber(id) {
  const t = await getTable();
  await t.deleteEntity("s", id).catch((e) => {
    if (e.statusCode !== 404) throw e;
  });
}

/**
 * Housekeeping for data that has no reason to stay: signups never confirmed after `pendingDays`, and throttle counters
 * older than two days. Returns how many rows went.
 */
async function purgeStale(pendingDays = 30) {
  const t = await getTable();
  const before = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  let pending = 0;
  let counters = 0;
  for await (const e of t.listEntities({ queryOptions: { filter: `PartitionKey eq 's' and status eq 'pending' and Timestamp lt datetime'${before(pendingDays)}'` } })) {
    await t.deleteEntity("s", e.rowKey);
    pending++;
  }
  for await (const e of t.listEntities({ queryOptions: { filter: `PartitionKey eq 't' and Timestamp lt datetime'${before(2)}'` } })) {
    await t.deleteEntity("t", e.rowKey);
    counters++;
  }
  return { pending, counters };
}

module.exports = { allSubscribers, deleteSubscriber, purgeStale, idFor, token, sameToken, sha256, getSubscriber, saveSubscriber, confirmedSubscribers, withinLimit, getMeta, setMeta };
