// Keeps a record of plugins that have left the catalog, so their pages stay on the site as history.
//
// The catalog is rebuilt from scratch on every sync, so a plugin that disappears would otherwise vanish. Each run
// compares the catalog that was live with the new one, and copies what disappeared into
// public/archive/removed.json along with the date it was last seen and the date it was noticed missing.

const day = (iso) => String(iso ?? "").slice(0, 10);
const byName = (a, b) => a.name.localeCompare(b.name);
const nameKey = (name) => String(name ?? "").trim().toLowerCase();

// A sync that returns a fraction of the catalog should not turn the rest into history. Past this many
// plugins disappearing at once, nothing is archived and the run says so.
const MAX_SUDDEN_REMOVALS = 25;
const MAX_SUDDEN_FRACTION = 0.1;

/**
 * Returns the updated archive, the plugins that just left, and the archived ones that came back.
 * A plugin that comes back (same ID) is taken out of the archive.
 *
 * The same product can reappear under a different ID or source, for example a connector that moves between the Graph
 * catalog and Microsoft Learn. A plugin whose name matches a live one is never archived, and an archived entry whose name
 * matches a live one is dropped, so a product that is still available is never shown as removed.
 */
export function updateArchive(previous, next, archive, today) {
  const nextIds = new Set(next.plugins.map((p) => p.id));
  const nextNames = new Set(next.plugins.map((p) => nameKey(p.name)));
  const isLive = (p) => nextIds.has(p.id) || nextNames.has(nameKey(p.name));
  const returned = archive.filter(isLive);
  const kept = archive.filter((p) => !isLive(p));
  const known = new Set(kept.map((p) => p.id));
  const gone = previous.plugins.filter((p) => !isLive(p) && !known.has(p.id));

  const suspicious = gone.length > Math.max(MAX_SUDDEN_REMOVALS, previous.plugins.length * MAX_SUDDEN_FRACTION);
  if (suspicious) return { archive, gone, returned: [], suspicious: true };

  const archived = gone.map((p) => {
    // The logo file leaves with the plugin, so the page falls back to the site icon.
    const { iconUrl: _logo, ...rest } = p;
    return { ...rest, removed: { on: today, lastSeen: day(previous.generatedAt) } };
  });
  return { archive: [...kept, ...archived].sort(byName), gone, returned, suspicious: false };
}
