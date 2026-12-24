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

/** The counter of emails sent to one address on one day. */
const addressKey = (id, d = new Date()) => `addr-${id}-${d.toISOString().slice(0, 10)}`;

/** The subscriber whose unsubscribe token this is: the token in the unsubscribe and preferences links of every email. */
async function subscriberByLink(id, linkToken) {
  const subscriber = /^[0-9a-f]{32}$/.test(id ?? "") ? await getSubscriber(id) : null;
  return subscriber && sameToken(subscriber.unsubToken, linkToken) ? subscriber : null;
}

const dayKey = (d) => `erased-${d.toISOString().slice(0, 10)}`;

/**
 * Removes a subscriber's row entirely, so no address is kept. When the person had confirmed (even if they had already
 * unsubscribed), a count is kept so the owner's report can still say how many people left. The count holds no address.
 * A signup that was never confirmed was never a subscriber and is not counted. Returns whether it was counted.
 */
async function eraseSubscriber(id, now = new Date()) {
  const t = await getTable();
  const row = await getSubscriber(id);
  if (!row) return false;
  const gone = (e) => {
    if (e.statusCode !== 404) throw e;
  };
  await t.deleteEntity("s", id).catch(gone);
  for (let i = 0; i < 3; i++) await t.deleteEntity("t", addressKey(id, new Date(now.getTime() - i * 86_400_000))).catch(gone);
  if (row.status === "pending") return false;
  const bump = async (key) => setMeta(key, String(Number((await getMeta(key)) ?? 0) + 1));
  await bump("erasedTotal");
  await bump(dayKey(now));
  return true;
}

/** How many confirmed subscribers have been erased in all, and in the `days` days up to `now`. */
async function erasedCounts(now = new Date(), days = 7) {
  let recent = 0;
  for (let i = 0; i < days; i++) recent += Number((await getMeta(dayKey(new Date(now.getTime() - i * 86_400_000)))) ?? 0);
  return { total: Number((await getMeta("erasedTotal")) ?? 0), recent };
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

module.exports = { addressKey, subscriberByLink, allSubscribers, eraseSubscriber, erasedCounts, purgeStale, idFor, token, sameToken, sha256, getSubscriber, saveSubscriber, confirmedSubscribers, withinLimit, getMeta, setMeta };
