import { vi } from "vitest";
import type { Catalog, ChangeLogEntry, Plugin, Popularity } from "./types";

const plugin = (p: Partial<Plugin> & Pick<Plugin, "id" | "name">): Plugin => ({
  publisher: "Contoso",
  publisherType: "partner",
  shortDescription: `${p.name} short description`,
  description: `${p.name} long description`,
  tags: [],
  connectors: [],
  skills: [],
  source: "graph",
  slug: p.id,
  ...p,
});

const skills = (n: number, prefix: string) =>
  Array.from({ length: n }, (_, i) => ({ folder: `${prefix}-${i}`, name: `${prefix} skill ${i}`, description: `${prefix} does thing ${i}` }));

// Name order: Alpha, Bravo, Charlie, Delta. Updated (newest first): Bravo, Charlie, Alpha, Delta.
// Added (newest first): Delta, Bravo, Alpha, then Charlie (no first-seen date). Skills: Bravo 3, Charlie 2, Alpha 1, Delta 0.
export const alpha = plugin({
  id: "alpha",
  name: "Alpha Mail",
  publisherType: "microsoft",
  tags: ["Email"],
  updated: "2026-12-10T08:00:00Z",
  version: "1.0",
  addedOn: "2026-12-01",
  skills: skills(1, "alpha"),
  versionHistory: [
    { version: "1.0", date: "2026-12-10" },
    { version: "0.9", date: "2026-11-20" },
  ],
});
export const bravo = plugin({
  id: "bravo",
  name: "Bravo Docs",
  tags: ["Docs"],
  updated: "2026-12-15T08:00:00Z",
  version: "2.1",
  addedOn: "2026-12-18",
  skills: skills(3, "bravo"),
  related: ["delta", "missing-plugin"],
  morePublisher: ["charlie"],
});
export const charlie = plugin({
  id: "charlie",
  name: "Charlie Calendar",
  publisherType: "fcc",
  tags: ["Calendar"],
  updated: "2026-12-12T08:00:00Z",
  version: "3.0",
  skills: [{ folder: "charlie-0", name: "Schedule meetings", description: "Finds a free slot" }, ...skills(1, "charlie")],
});
export const delta = plugin({
  id: "delta",
  name: "Delta Data",
  tags: ["Docs"],
  updated: "2026-12-01T08:00:00Z",
  version: "0.1",
  addedOn: "2026-12-20",
  connectors: [{ id: "delta-mcp", displayName: "Delta MCP", description: "Reads data", mcpServerUrl: "https://example.com/mcp", authType: "None" }],
});
export const echoRemoved = plugin({
  id: "echo",
  name: "Echo Old",
  tags: ["Docs"],
  updated: "2026-11-01T08:00:00Z",
  version: "1.0",
  removed: { on: "2026-12-19", lastSeen: "2026-12-18" },
});
// Left the catalog, but a live plugin now has the same name.
export const alphaRemoved = plugin({
  id: "alpha-old",
  name: "Alpha Mail",
  publisherType: "microsoft",
  tags: ["Email"],
  updated: "2026-10-01T08:00:00Z",
  removed: { on: "2026-12-05", lastSeen: "2026-12-04" },
});

export const catalog: Catalog = {
  generatedAt: "2026-12-21T12:00:00Z",
  plugins: [alpha, bravo, charlie, delta],
  removed: [echoRemoved, alphaRemoved],
};

export const popularity: Popularity = {
  generatedAt: "2026-12-21T12:00:00Z",
  top: ["charlie", "ghost", "alpha"],
  order: ["charlie", "alpha", "ghost"],
};

/**
 * Stubs fetch with fixed responses by path. A value of null (or a path that isn't listed) answers 404, and a
 * function is called to build the response, so a test can return an error or reject.
 */
export function stubFetch(routes: Record<string, unknown | (() => Response | Promise<Response>)>) {
  const mock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    const route = routes[url];
    if (typeof route === "function") return (route as () => Response | Promise<Response>)();
    if (route === undefined || route === null) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(route), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

export const day = (date: string, parts: Partial<ChangeLogEntry> = {}): ChangeLogEntry => ({ date, added: [], updated: [], removed: [], ...parts });
