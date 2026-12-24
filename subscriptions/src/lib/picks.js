// The plugins a subscriber chose to hear about. They are kept as catalog IDs, because a plugin's page address (slug)
// can change when another plugin takes the same name. An empty list means everything.
const { defaultDataSource } = require("./almanac-mcp");

const MAX_PICKS = 50;

/** The list stored on a subscriber row (a JSON string), or [] when the person gets everything. */
function parsePicks(stored) {
  try {
    const value = JSON.parse(stored || "[]");
    return Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

const storePicks = (ids) => (ids.length ? JSON.stringify(ids) : "");

/** Every plugin the catalog knows, live and removed, by ID. */
async function pluginIndex() {
  const catalog = await defaultDataSource.getCatalog();
  const index = new Map();
  for (const p of catalog.removed ?? []) index.set(p.id, { id: p.id, name: p.name, publisher: p.publisher, slug: p.slug ?? p.id, removed: true });
  for (const p of catalog.plugins) index.set(p.id, { id: p.id, name: p.name, publisher: p.publisher, slug: p.slug ?? p.id, removed: false });
  return index;
}

/** The values that are plugin IDs `accept` allows, without repeats. */
function known(values, index, accept = (p) => !p.removed) {
  return [...new Set(values)].filter((v) => typeof v === "string" && index.has(v) && accept(index.get(v)));
}

/** Names for a list of IDs, or null when the catalog can't be read, so that a page or email can still be shown. */
async function namesFor(ids) {
  try {
    const index = await pluginIndex();
    return ids.map((id) => index.get(id)?.name).filter(Boolean);
  } catch {
    return null;
  }
}

module.exports = { MAX_PICKS, parsePicks, storePicks, pluginIndex, known, namesFor };
