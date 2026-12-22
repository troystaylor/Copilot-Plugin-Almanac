// Answers the GitHub, Communication Services and Log Analytics requests made by scripts/refresh.mjs, from a fixture:
//   { files: { "path": "text" }, networkErrorOnce, acsStatus, workspaceStatus, popularityRows, reportTables }
// The fake repo has one commit (c0) holding `files`; new blobs, trees and commits are accepted and logged.
import { createHash } from "node:crypto";

const gitSha = (buf) => createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
const REPO = "https://api.github.com/repos/o/r";

const table = (columns, rows) => ({ tables: [{ columns: columns.map((name) => ({ name })), rows }] });

export default async function handle(req, fx, state) {
  const { url, method, body } = req;

  if (url.startsWith("http://identity.test/token")) return { body: { access_token: "az-token", expires_on: String(Math.floor(Date.now() / 1000) + 3600) } };

  if (url.includes("/emails:send")) return { status: fx.acsStatus ?? 202, body: fx.acsStatus && fx.acsStatus !== 202 ? "acs error" : "" };

  if (url.startsWith("https://api.loganalytics.io/")) {
    if (fx.workspaceStatus) return { status: fx.workspaceStatus, body: "forbidden" };
    const query = JSON.parse(body).query;
    if (query.includes("score")) {
      const rows = fx.popularityRows ?? [];
      return { body: table(["slug", "pageViews", "downloads", "score"], rows.map((r) => [r.slug, r.pageViews, r.downloads ?? 0, r.pageViews])) };
    }
    if (query.includes("summarize visits")) return { body: table(["visits", "pluginViews", "downloads", "searches", "docsClicks"], [[1, 1, 0, 0, 0]]) };
    return { body: table(["x"], []) };
  }

  if (!url.startsWith(REPO)) return undefined;
  const path = url.slice(REPO.length);

  if (path === "/git/ref/heads/main" && method === "GET") {
    if (fx.networkErrorOnce && !state.failed) {
      state.failed = true;
      return { networkError: true };
    }
    return { body: { object: { sha: "c0" } } };
  }
  if (path === "/git/commits/c0") return { body: { tree: { sha: "t0" } } };
  if (path.startsWith("/git/trees/t0")) {
    return { body: { truncated: false, tree: Object.entries(fx.files ?? {}).map(([p, text]) => ({ path: p, type: "blob", sha: gitSha(Buffer.from(text)) })) } };
  }
  if (path === "/git/blobs" && method === "POST") return { status: 201, body: { sha: gitSha(Buffer.from(JSON.parse(body).content, "base64")) } };
  if (path === "/git/trees" && method === "POST") return { status: 201, body: { sha: "t1" } };
  if (path === "/git/commits" && method === "POST") return { status: 201, body: { sha: "c1" } };
  if (path === "/git/refs/heads/main" && method === "PATCH") return { body: { ref: "refs/heads/main" } };

  const contents = /^\/contents\/([^?]+)\?ref=/.exec(path);
  if (contents) {
    const text = (fx.files ?? {})[decodeURIComponent(contents[1])];
    return text === undefined ? { status: 404, body: "" } : { body: text };
  }
  return undefined;
}

export { gitSha };
