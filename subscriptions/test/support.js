// Test support: runs the real handlers and store code with no network and no Azure.
//   - an in-memory stand-in for @azure/data-tables' TableClient and @azure/identity's DefaultAzureCredential, put in
//     require.cache before src/lib/store.js or src/lib/mail.js is first loaded
//   - app.http / app.timer from @azure/functions captured, so handlers can be called directly
//   - a global fetch that records Azure Communication Services sends and serves the change log from a fixture
// Require this file first in every test file. Each test file runs in its own process, so state never leaks between files.
const Module = require("node:module");

Object.assign(process.env, {
  API_BASE: "https://api.example.test",
  STORAGE_ACCOUNT: "teststorage",
  ACS_ENDPOINT: "https://acs.example.test",
  MAIL_FROM: "DoNotReply@mail.example.test",
  CONTACT_EMAIL: "owner@example.test",
  SITE_URL: "https://pluginalmanac.com",
  ALLOWED_ORIGIN: "https://pluginalmanac.com",
  HOURLY_REQUESTS_PER_IP: "3",
});
delete process.env.DAILY_CONFIRMATION_CAP;

// ---------- fake table ----------

const notFound = () => Object.assign(new Error("The specified resource does not exist."), { statusCode: 404 });

/** One shared in-memory table: every TableClient the store creates reads and writes the same rows. */
const data = new Map();
const keyOf = (pk, rk) => `${pk}\u0000${rk}`;
const clone = (e) => ({ ...e });

const OPERATORS = {
  eq: (a, b) => a === b,
  ne: (a, b) => a !== b,
  lt: (a, b) => a < b,
  le: (a, b) => a <= b,
  gt: (a, b) => a > b,
  ge: (a, b) => a >= b,
};

/** Evaluates the simple filters store.js builds: `Field op 'value'` or `Timestamp op datetime'iso'`, joined with `and`. */
function matches(entity, filter) {
  if (!filter) return true;
  return filter.split(/\s+and\s+/).every((clause) => {
    const m = /^(\w+)\s+(eq|ne|lt|le|gt|ge)\s+(?:datetime'([^']*)'|'([^']*)')$/.exec(clause.trim());
    if (!m) throw new Error(`The fake table does not understand the filter clause: ${clause}`);
    const [, field, op, dateValue, stringValue] = m;
    if (dateValue !== undefined) return OPERATORS[op](Date.parse(entity[field]), Date.parse(dateValue));
    const actual = field === "PartitionKey" ? entity.partitionKey : field === "RowKey" ? entity.rowKey : entity[field];
    return OPERATORS[op](actual, stringValue);
  });
}

class FakeTableClient {
  constructor(url, tableName, credential) {
    FakeTableClient.created.push({ url, tableName, credential });
  }
  async createTable() {}
  async getEntity(pk, rk) {
    const e = data.get(keyOf(pk, rk));
    if (!e) throw notFound();
    return clone(e);
  }
  async upsertEntity(entity, mode = "Merge") {
    const k = keyOf(entity.partitionKey, entity.rowKey);
    const previous = data.get(k);
    const next = mode === "Replace" || !previous ? { ...entity } : { ...previous, ...entity };
    next.Timestamp = new Date().toISOString();
    data.set(k, next);
  }
  async deleteEntity(pk, rk) {
    if (!data.delete(keyOf(pk, rk))) throw notFound();
  }
  async *listEntities(options) {
    const filter = options?.queryOptions?.filter;
    for (const e of [...data.values()]) if (matches(e, filter)) yield clone(e);
  }
}
FakeTableClient.created = [];

class FakeCredential {
  async getToken() {
    return { token: "t", expiresOnTimestamp: Date.now() + 3_600_000 };
  }
}

function install(request, exports) {
  const filename = require.resolve(request);
  const mod = new Module(filename);
  mod.filename = filename;
  mod.loaded = true;
  mod.exports = exports;
  require.cache[filename] = mod;
}
install("@azure/data-tables", { TableClient: FakeTableClient });
install("@azure/identity", { DefaultAzureCredential: FakeCredential });

const table = {
  rows: () => [...data.values()].map(clone),
  get: (pk, rk) => (data.has(keyOf(pk, rk)) ? clone(data.get(keyOf(pk, rk))) : null),
  /** Inserts or replaces a row exactly as given. `timestamp` is the server-side Timestamp the fake would have stamped. */
  put(entity, timestamp = new Date().toISOString()) {
    data.set(keyOf(entity.partitionKey, entity.rowKey), { ...entity, Timestamp: timestamp });
  },
  /** Makes an existing row look as if it was last written at `timestamp`. */
  setTimestamp(pk, rk, timestamp) {
    data.get(keyOf(pk, rk)).Timestamp = timestamp;
  },
  inPartition: (pk) => [...data.values()].filter((e) => e.partitionKey === pk).map(clone),
  clear: () => data.clear(),
  created: FakeTableClient.created,
};

// ---------- captured function registrations ----------

const { app } = require("@azure/functions");
const registrations = new Map();
app.http = (name, options) => registrations.set(name, { kind: "http", ...options });
app.timer = (name, options) => registrations.set(name, { kind: "timer", ...options });

for (const file of ["subscribe", "confirm", "unsubscribe", "preferences", "subscriber", "weekly", "housekeeping"]) require(`../src/functions/${file}.js`);

/** The registered options for a function, e.g. handlers.subscribe.methods. */
const registered = (name) => {
  const r = registrations.get(name);
  if (!r) throw new Error(`No function named ${name} was registered.`);
  return r;
};
/** Calls a registered HTTP or timer handler directly. */
const call = (name, ...args) => registered(name).handler(...args);

// ---------- request and context ----------

/**
 * A stand-in for the Functions HttpRequest. `body` may be an object (sent as JSON), a string (sent as is), or left out.
 * `ip` becomes the x-forwarded-for header that the throttle keys on.
 */
function makeRequest({ method = "GET", query = {}, headers = {}, body, ip = "203.0.113.7" } = {}) {
  const raw = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  return {
    method,
    query: new URLSearchParams(query),
    headers: new Headers({ "x-forwarded-for": ip, ...headers }),
    json: async () => JSON.parse(raw),
    text: async () => raw,
  };
}

function makeContext() {
  const messages = { log: [], warn: [], error: [] };
  return {
    messages,
    log: (m) => messages.log.push(String(m)),
    warn: (m) => messages.warn.push(String(m)),
    error: (m) => messages.error.push(String(m)),
  };
}

// ---------- fake network ----------

const network = {
  sent: [],
  /** Addresses whose email send fails with a 500. */
  failFor: new Set(),
  changeLog: [],
  /** HTTP status the change log answers with. */
  changeLogStatus: 200,
  catalog: { plugins: [], removed: [] },
  catalogStatus: 200,
  unexpected: [],
};

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const method = (init.method ?? "GET").toUpperCase();
  if (method === "POST" && u.startsWith(`${process.env.ACS_ENDPOINT}/emails:send`)) {
    const body = JSON.parse(init.body);
    const to = body.recipients.to[0].address;
    if (network.failFor.has(to)) return new Response("boom", { status: 500 });
    network.sent.push({
      to,
      from: body.senderAddress,
      subject: body.content.subject,
      text: body.content.plainText,
      html: body.content.html,
      headers: body.headers ?? null,
      replyTo: body.replyTo ?? [],
    });
    return new Response(null, { status: 202 });
  }
  if (method === "GET" && u === "https://pluginalmanac.com/archive/changes.json") {
    if (network.changeLogStatus !== 200) return new Response("", { status: network.changeLogStatus });
    return new Response(JSON.stringify(network.changeLog), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (method === "GET" && u === "https://pluginalmanac.com/data/catalog.json") {
    if (network.catalogStatus !== 200) return new Response("", { status: network.catalogStatus });
    return new Response(JSON.stringify(network.catalog), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  network.unexpected.push(`${method} ${u}`);
  throw new Error(`Unexpected network call: ${method} ${u}`);
};

/** Mail sent to one address. */
const sentTo = (address) => network.sent.filter((m) => m.to === address);

/** Resets the table, the recorded mail and the change log. Call from beforeEach. */
function reset() {
  table.clear();
  network.sent.length = 0;
  network.failFor.clear();
  network.changeLog = [];
  network.changeLogStatus = 200;
  network.catalog = catalogFixture();
  network.catalogStatus = 200;
  require("../src/lib/almanac-mcp").defaultDataSource.reset();
  network.unexpected.length = 0;
  delete process.env.DAILY_CONFIRMATION_CAP;
  delete process.env.DAILY_EMAILS_PER_ADDRESS;
}

// ---------- fixtures ----------

const DAY = 86_400_000;
const isoDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
const isoAgo = (days, extraMs = 0) => new Date(Date.now() - days * DAY - extraMs).toISOString();

const plugin = (slug, extra = {}) => ({ slug, name: slug, publisher: "Contoso", summary: `${slug} summary`, ...extra });
/** Catalog entries, with IDs that differ from their page addresses, plus one removed plugin. */
const catalogPlugin = (slug, name) => ({ id: `id-${slug}`, slug, name, publisher: "Contoso" });
const catalogFixture = () => ({
  plugins: [catalogPlugin("alpha", "Alpha"), catalogPlugin("beta", "Beta"), catalogPlugin("gamma", "Gamma & <Co>")],
  removed: [catalogPlugin("old", "Old Plugin")],
});
/** A change log with one new plugin today: enough for the weekly digest to have something to say. */
const busyChangeLog = () => [{ date: isoDay(0), added: [plugin("fresh-plugin")], updated: [], removed: [] }];
/** A change log whose only entry is a quiet republish, which subscribers are not told about. */
const quietChangeLog = () => [
  { date: isoDay(0), added: [], updated: [plugin("quiet", { reasons: ["republished, no change to version, skills or server"] })], removed: [] },
];

/** Adds a subscriber row straight to the table (no request, no mail). */
function addSubscriber(email, overrides = {}) {
  const store = require("../src/lib/store");
  const rowKey = store.idFor(email);
  const entity = {
    partitionKey: "s",
    rowKey,
    email,
    status: "confirmed",
    confirmToken: "",
    unsubToken: `unsub-${rowKey.slice(0, 8)}`,
    createdAt: isoAgo(10),
    confirmedAt: isoAgo(9),
    ...overrides,
  };
  table.put(entity);
  return entity;
}

module.exports = { table, network, sentTo, reset, call, registered, makeRequest, makeContext, isoDay, isoAgo, busyChangeLog, quietChangeLog, plugin, addSubscriber, FakeTableClient };
