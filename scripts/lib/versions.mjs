// Keeps each plugin's version history, so the site can show when a version appeared.
//
// The Microsoft catalog only reports the current version, so history can only be built by remembering what earlier
// syncs saw. public/archive/versions.json maps a plugin ID to its versions, oldest first:
//
//   { "P_123...": [ { "version": "1.0.0", "date": "2026-11-02", "seen": "2026-12-18" },
//                   { "version": "1.0.1", "date": "2026-12-14", "seen": "2026-12-19" } ] }
//
// `date` is the day the catalog says that version was published (the plugin's `updated` field), and `seen` is the day a
// sync first saw it. A version that was published and then replaced between two syncs is never seen, so it is missing.

const day = (iso) => String(iso ?? "").slice(0, 10);

/**
 * Adds an entry for every plugin whose version differs from the last one recorded. Returns the new history and how
 * many entries were added. The input is not modified.
 */
export function updateVersions(history, plugins, today) {
  const next = { ...history };
  let added = 0;
  for (const p of plugins) {
    if (!p.version) continue;
    const list = next[p.id] ?? [];
    if (list.at(-1)?.version === p.version) continue;
    next[p.id] = [...list, { version: p.version, date: day(p.updated) || today, seen: today }];
    added++;
  }
  return { history: next, added };
}

/** The history to show for a plugin, newest first, or undefined when there is nothing worth showing (fewer than two versions). */
export function historyFor(history, id) {
  const list = history[id];
  if (!list || list.length < 2) return undefined;
  return [...list].reverse().map(({ version, date }) => ({ version, date }));
}
