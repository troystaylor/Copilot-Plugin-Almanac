// Loaded into a child process with `node --import`, so a script runs for real while its network calls are answered
// from a test's fixtures.
//
//   MOCK_HANDLER  path of a module whose default export is `async (request, fixture, state) => reply | undefined`
//   MOCK_FIXTURE  path of a JSON file the test wrote for the handler
//   MOCK_LOG      path of a file that gets one JSON line per request
//
// A reply is { status, body, headers } where body is a string or JSON, or { networkError: true }.
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const handler = (await import(pathToFileURL(process.env.MOCK_HANDLER).href)).default;
const fixture = process.env.MOCK_FIXTURE ? JSON.parse(readFileSync(process.env.MOCK_FIXTURE, "utf8")) : {};
const state = {};

globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input);
  const method = init.method ?? "GET";
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const body = init.body === undefined || init.body === null ? undefined : String(init.body);
  const reply = await handler({ url, method, headers, body }, fixture, state);
  appendFileSync(process.env.MOCK_LOG, `${JSON.stringify({ method, url, headers, body, status: reply?.status ?? (reply ? 200 : "unmocked") })}\n`);
  if (!reply) throw new Error(`Unmocked request: ${method} ${url}`);
  if (reply.networkError) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });
  const payload = reply.body === undefined || reply.body === null ? null : typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
  const response = new Response(payload, { status: reply.status ?? 200, headers: reply.headers });
  Object.defineProperty(response, "url", { value: url });
  return response;
};
