// The running change log behind the homepage changelog and the weekly digest (public/archive/changes.json).
// Entries are { date, added, updated, removed }, oldest first, one per day that had any change.

const item = (p, extra) => ({ name: p.name, publisher: p.publisher, slug: p.slug, ...extra });

/** One day's entry from the output of diffCatalogs. */
export function entryFor(changes, date) {
  return {
    date,
    added: changes.added.map(({ plugin: p, slug }) => item({ ...p, slug }, { summary: p.shortDescription })),
    updated: changes.updated.map(({ plugin: p, slug, reasons }) => item({ ...p, slug }, { reasons })),
    removed: changes.removed.map((p) => item(p)),
  };
}

const merge = (a, b) => [...new Map([...a, ...b].map((x) => [x.slug, x])).values()];
const isEmpty = (e) => e.added.length + e.updated.length + e.removed.length === 0;

/**
 * Adds `todays` to the log. A repeat run on the same day merges into that day's entry, entries older than `keepDays`
 * are dropped, and days with nothing in them are not kept.
 */
export function addEntry(existing, todays, { keepDays = 120, now = Date.now() } = {}) {
  const same = existing.find((e) => e.date === todays.date);
  const entry = same
    ? { date: todays.date, added: merge(same.added, todays.added), updated: merge(same.updated, todays.updated), removed: merge(same.removed, todays.removed) }
    : todays;
  const cutoff = new Date(now - keepDays * 86_400_000).toISOString().slice(0, 10);
  const log = [...existing.filter((e) => e.date !== todays.date && e.date >= cutoff), entry]
    .filter((e) => !isEmpty(e))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { log, entry };
}
