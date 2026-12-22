// Answers the Microsoft Graph, Learn and CDN requests made by scripts/sync-graph.mjs, from a fixture:
//   { listPages: [[summary, ...], ...], details: { id: detail | { status } }, skillIndexes: { url: index }, learn: bool }
const GRAPH = "https://graph.microsoft.com/beta/copilot/admin/catalog/packages";

export default async function handle(req, fx, state) {
  const { url } = req;
  if (url.startsWith("http://identity.test/token")) return { body: { access_token: "graph-token", expires_on: String(Math.floor(Date.now() / 1000) + 3600) } };

  if (url.startsWith(`${GRAPH}?`)) {
    // The first request carries the filter; the next-page links carry page=<n>.
    const n = Number(/[?&]page=(\d+)/.exec(url)?.[1] ?? 0);
    const value = fx.listPages[n] ?? [];
    return { body: { value, ...(n + 1 < fx.listPages.length ? { "@odata.nextLink": `${GRAPH}?page=${n + 1}` } : {}) } };
  }
  if (url.startsWith(`${GRAPH}/`)) {
    const id = decodeURIComponent(url.slice(GRAPH.length + 1));
    const detail = fx.details[id];
    if (!detail) return { status: 404, body: "" };
    if (detail.status) return { status: detail.status, body: "", headers: detail.retryAfter !== undefined ? { "retry-after": String(detail.retryAfter) } : undefined };
    // A detail can ask to be throttled once before it succeeds.
    if (detail.throttleOnce && !state[`seen-${id}`]) {
      state[`seen-${id}`] = true;
      return { status: 429, body: "", headers: { "retry-after": "0" } };
    }
    return { body: detail };
  }

  if (url.endsWith("/index.json") && fx.skillIndexes?.[url]) return { body: fx.skillIndexes[url] };

  if (fx.learn && url.startsWith("https://learn.microsoft.com/")) {
    const page = url.split("/").pop();
    const html = fx.learn[page];
    return html === undefined ? { status: 404, body: "" } : { body: html };
  }

  // The public Catalog and publishers' websites are not reachable in this test, which the script must survive.
  if (url.startsWith("https://www.microsoft.com/") || url.startsWith("https://res.cdn.office.net/taos-")) return { status: 404, body: "" };
  return undefined;
}
