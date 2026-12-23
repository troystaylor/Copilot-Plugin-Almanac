const s = require("./mcp.support");
const test = require("node:test");
const assert = require("node:assert/strict");

const { send, rpc, network, lib } = s;

test.beforeEach(() => {
  network.reset();
  lib.defaultDataSource.reset();
});

const init = (protocolVersion) => rpc("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "t", version: "1" } });

test("registers an anonymous POST route at mcp", () => {
  const r = s.registered();
  assert.equal(r.route, "mcp");
  assert.equal(r.authLevel, "anonymous");
  assert.deepEqual([...r.methods].sort(), ["DELETE", "GET", "OPTIONS", "POST"]);
});

test("initialize answers with tools-only capabilities, server info and instructions", async () => {
  const res = await init("2025-06-18");
  assert.equal(res.status, 200);
  assert.match(res.headers["Content-Type"], /^application\/json/);
  assert.equal(res.json.jsonrpc, "2.0");
  const r = res.json.result;
  assert.deepEqual(Object.keys(r.capabilities), ["tools"]);
  assert.equal(r.serverInfo.name, "copilot-plugin-almanac");
  assert.equal(r.serverInfo.title, "Copilot Plugin Almanac");
  assert.equal(r.serverInfo.version, "1.1.0");
  assert.ok(r.instructions.length > 20 && r.instructions.length < 800);
  assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
  assert.equal(res.headers["Mcp-Session-Id"], undefined);
});

test("version negotiation echoes supported versions and falls back to the newest", async () => {
  for (const v of ["2025-06-18", "2025-03-26", "2024-11-05"]) assert.equal((await init(v)).json.result.protocolVersion, v);
  assert.equal((await init("2099-01-01")).json.result.protocolVersion, "2025-06-18");
  assert.equal((await init("1999-01-01")).json.result.protocolVersion, "2025-06-18");
});

test("initialize without protocolVersion is invalid params", async () => {
  const res = await rpc("initialize", {});
  assert.equal(res.json.error.code, -32602);
  assert.equal((await rpc("initialize")).json.error.code, -32602);
});

test("the response id mirrors the request id, string or number", async () => {
  const a = await send({ body: { jsonrpc: "2.0", id: "abc", method: "ping" } });
  assert.equal(a.json.id, "abc");
  assert.deepEqual(a.json.result, {});
  const b = await send({ body: { jsonrpc: "2.0", id: 0, method: "ping" } });
  assert.equal(b.json.id, 0);
});

test("notifications get 202 with an empty body", async () => {
  for (const method of ["notifications/initialized", "notifications/cancelled", "notifications/whatever"]) {
    const res = await send({ body: { jsonrpc: "2.0", method } });
    assert.equal(res.status, 202, method);
    assert.equal(res.text, "");
  }
});

test("a client response message is accepted with 202", async () => {
  const res = await send({ body: { jsonrpc: "2.0", id: 7, result: {} } });
  assert.equal(res.status, 202);
  assert.equal(res.text, "");
});

test("unknown methods are -32601, including ones for capabilities the server does not have", async () => {
  for (const method of ["does/not/exist", "resources/list", "prompts/list", "logging/setLevel"]) {
    const res = await rpc(method);
    assert.equal(res.status, 200);
    assert.equal(res.json.error.code, -32601, method);
  }
});

test("params that are not an object are -32602", async () => {
  const res = await send({ body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: [] } });
  assert.equal(res.json.error.code, -32602);
});

test("malformed JSON is -32700 with HTTP 400 and a null id", async () => {
  for (const body of ["{not json", "", "nope"]) {
    const res = await send({ body });
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, -32700);
    assert.equal(res.json.id, null);
  }
});

test("batch arrays are rejected with a clear error", async () => {
  const res = await send({ body: [{ jsonrpc: "2.0", id: 1, method: "ping" }] });
  assert.equal(res.status, 400);
  assert.equal(res.json.error.code, -32600);
  assert.match(res.json.error.message, /batch/i);
});

test("invalid requests are -32600", async () => {
  for (const body of [{ id: 1, method: "ping" }, { jsonrpc: "2.0", id: 1 }, { jsonrpc: "2.0", id: { a: 1 }, method: "ping" }, 42, null, "x"]) {
    const res = await send({ body: JSON.stringify(body) });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.json.error.code, -32600);
  }
});

test("tools/list returns the six read-only tools with schemas and annotations", async () => {
  const res = await rpc("tools/list");
  const tools = res.json.result.tools;
  assert.deepEqual(tools.map((t) => t.name), ["search_plugins", "get_plugin", "get_skill_file", "list_changes", "list_categories", "popular_plugins"]);
  for (const t of tools) {
    assert.ok(t.description.length > 30, t.name);
    assert.ok(!t.description.includes("365"), `${t.name} uses the product name Microsoft Copilot`);
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.annotations.readOnlyHint, true);
    assert.equal(t.annotations.openWorldHint, false);
  }
  assert.deepEqual(tools.find((t) => t.name === "get_plugin").inputSchema.required, ["slug"]);
  assert.deepEqual(tools.find((t) => t.name === "get_skill_file").inputSchema.required, ["slug", "skill"]);
  assert.equal(tools.find((t) => t.name === "search_plugins").inputSchema.properties.limit.maximum, 25);
  assert.equal(network.calls.length, 0, "listing tools needs no data");
});

test("tools/call without a name is -32602, and an unknown tool is -32602", async () => {
  assert.equal((await rpc("tools/call", {})).json.error.code, -32602);
  const res = await rpc("tools/call", { name: "nope", arguments: {} });
  assert.equal(res.json.error.code, -32602);
  assert.match(res.json.error.message, /nope/);
});

test("tools/call returns text plus structuredContent in one JSON response", async () => {
  const res = await s.callTool("list_categories", {});
  assert.equal(res.status, 200);
  assert.match(res.headers["Content-Type"], /^application\/json/);
  assert.ok(!/event-stream/.test(JSON.stringify(res.headers)));
  const r = res.json.result;
  assert.equal(r.content[0].type, "text");
  assert.ok(r.structuredContent.categories.length > 0);
  assert.equal(r.isError, undefined);
});

test("a tool-level failure is a result with isError, not a JSON-RPC error", async () => {
  const res = await s.callTool("get_plugin", { slug: "no-such-plugin" });
  assert.equal(res.json.error, undefined);
  assert.equal(res.json.result.isError, true);
  assert.match(res.json.result.content[0].text, /No plugin found/);
});

test("when the data cannot be fetched the tool reports isError and nothing leaks", async () => {
  network.fail.catalog = "throw";
  const res = await s.callTool("search_plugins", {});
  assert.equal(res.status, 200);
  assert.equal(res.json.result.isError, true);
  assert.ok(!/network down/.test(res.text));
});

test("GET and DELETE are 405 with Allow: POST", async () => {
  for (const method of ["GET", "DELETE", "PUT", "PATCH"]) {
    const res = await send({ method });
    assert.equal(res.status, 405, method);
    assert.match(res.headers.Allow, /^POST/);
  }
});

test("OPTIONS answers the CORS preflight for any origin", async () => {
  const res = await send({ method: "OPTIONS", headers: { Origin: "https://anywhere.example", "Access-Control-Request-Method": "POST" } });
  assert.equal(res.status, 204);
  assert.equal(res.text, "");
  assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
  assert.match(res.headers["Access-Control-Allow-Methods"], /POST/);
  const allowed = res.headers["Access-Control-Allow-Headers"];
  for (const h of ["Content-Type", "Mcp-Session-Id", "MCP-Protocol-Version", "Accept"]) assert.ok(allowed.includes(h), h);
  assert.ok(!/authorization/i.test(allowed));
});

test("bodies over 64 KB are 413, by header or by content", async () => {
  const big = "x".repeat(64 * 1024 + 1);
  const byContent = await send({ body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { pad: big } }) });
  assert.equal(byContent.status, 413);
  const byHeader = await send({ headers: { "content-length": String(64 * 1024 + 1) }, body: "{}" });
  assert.equal(byHeader.status, 413);
  const exactly = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { pad: "x".repeat(60 * 1024) } });
  assert.equal((await send({ body: exactly })).status, 200);
});

test("MCP-Protocol-Version: unsupported is 400 except on initialize; supported is fine", async () => {
  assert.equal((await rpc("ping", undefined, { headers: { "MCP-Protocol-Version": "1999-01-01" } })).status, 400);
  assert.equal((await rpc("ping", undefined, { headers: { "MCP-Protocol-Version": "2025-03-26" } })).status, 200);
  const init2 = await rpc("initialize", { protocolVersion: "2025-06-18" }, { headers: { "MCP-Protocol-Version": "1999-01-01" } });
  assert.equal(init2.status, 200);
});

test("an Mcp-Session-Id sent by a client is ignored (stateless)", async () => {
  const res = await rpc("ping", undefined, { headers: { "Mcp-Session-Id": "whatever" } });
  assert.equal(res.status, 200);
  assert.equal(res.headers["Mcp-Session-Id"], undefined);
});

test("every response carries CORS and no-store headers", async () => {
  for (const res of [await rpc("ping"), await send({ body: "{" }), await send({ method: "GET" }), await send({ body: { jsonrpc: "2.0", method: "notifications/initialized" } })]) {
    assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
  }
  assert.equal((await rpc("ping")).headers["Cache-Control"], "no-store");
});

test("the handler never throws and never logs request bodies", async () => {
  const context = s.makeContext();
  const throwing = { method: "POST", headers: new Headers(), text: async () => { throw new Error("boom with SECRET-BODY"); } };
  const res = await s.registered().handler(throwing, context);
  assert.equal(res.status, 500);
  assert.equal(JSON.parse(res.body).error.code, -32603);
  assert.ok(!res.body.includes("SECRET-BODY"));

  const secret = "SECRET-BODY-CONTENT";
  const ctx2 = s.makeContext();
  await send({ body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_plugins", arguments: { query: secret } } } }, ctx2);
  await send({ body: `{${secret}` }, ctx2);
  assert.deepEqual([...ctx2.messages.log, ...ctx2.messages.warn, ...ctx2.messages.error].filter((m) => m.includes(secret)), []);
});

test("only the three public documents are ever requested, with GET and the almanac-mcp user agent", async () => {
  await s.callTool("search_plugins", { sort: "popular" });
  await s.callTool("list_changes", {});
  assert.deepEqual(network.unexpected, []);
  assert.deepEqual([...new Set(network.calls.map((c) => c.url))].sort(), [`${s.SITE}/archive/changes.json`, `${s.SITE}/archive/popularity.json`, `${s.SITE}/data/catalog.json`]);
  for (const c of network.calls) assert.equal(c.init.headers["User-Agent"], "almanac-mcp");
});
