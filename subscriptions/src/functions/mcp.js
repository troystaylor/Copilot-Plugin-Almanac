const { app } = require("@azure/functions");
const mcp = require("../lib/almanac-mcp");

const MAX_BODY_BYTES = 64 * 1024;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Mcp-Session-Id, MCP-Protocol-Version, Accept",
  "Access-Control-Max-Age": "86400",
};

const reply = (status, body) => ({
  status,
  headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});
const rpcError = (status, code, message) => reply(status, { jsonrpc: "2.0", id: null, error: { code, message } });

// Public, read-only, stateless MCP server (Streamable HTTP, single JSON responses, no SSE, no sessions) over the
// Almanac's published data. Anonymous on purpose: it serves only what pluginalmanac.com already publishes.
app.http("mcp", {
  methods: ["GET", "POST", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "mcp",
  handler: async (request, context) => {
    try {
      if (request.method === "OPTIONS") return { status: 204, headers: { ...CORS } };
      if (request.method !== "POST") {
        return { status: 405, headers: { ...CORS, Allow: "POST, OPTIONS", "Content-Type": "application/json" }, body: JSON.stringify({ error: "This MCP server accepts POST only." }) };
      }

      const declared = Number(request.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return rpcError(413, -32600, "Request body too large (64 KB maximum).");
      const raw = await request.text();
      if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return rpcError(413, -32600, "Request body too large (64 KB maximum).");

      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        return rpcError(400, -32700, "Parse error: the body is not valid JSON.");
      }

      // Initialize negotiates the version itself; every later request may carry the negotiated one.
      const version = request.headers.get("mcp-protocol-version");
      const isInitialize = message && typeof message === "object" && !Array.isArray(message) && message.method === "initialize";
      if (version && !isInitialize && !mcp.SUPPORTED_VERSIONS.includes(version)) {
        return rpcError(400, -32600, `Unsupported MCP-Protocol-Version. Supported: ${mcp.SUPPORTED_VERSIONS.join(", ")}.`);
      }

      const report = (level, text) => (level === "warn" ? context?.warn : context?.error)?.call(context, text);
      const { status, body } = await mcp.handleMessage(message, undefined, report);
      if (body === null) return { status, headers: { ...CORS } };
      return reply(status, body);
    } catch (err) {
      context?.error?.(`MCP request failed unexpectedly. ${err?.name ?? "Error"}: ${String(err?.message ?? "unknown").replace(/\s+/g, " ").slice(0, 300)}`);
      return rpcError(500, -32603, "Internal error");
    }
  },
});
