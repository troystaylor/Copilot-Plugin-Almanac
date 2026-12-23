import { loadChanges } from '../client.mjs';
import { AlmanacError } from '../errors.mjs';
import { collapse, plural, truncate } from '../text.mjs';

export const DEFAULT_DAYS = 7;
export const MAX_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;

export const changesSpec = {
  options: { days: 'int', all: 'bool' },
  positionals: { min: 0, max: 0, label: 'argument' }
};

const isQuiet = (reason) => /^republished\b/i.test(collapse(reason));
const isoDay = (date) => date.toISOString().slice(0, 10);

/** The oldest date included when looking back `days` days (today counts as day one). */
export function sinceDate(now, days) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return isoDay(new Date(today - (days - 1) * DAY_MS));
}

export async function changes(options, ctx) {
  const days = options.days ?? DEFAULT_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    throw new AlmanacError('INVALID_DAYS', `--days must be a whole number between 1 and ${MAX_DAYS}.`);
  }
  const showAll = Boolean(options.all);
  const since = sinceDate(ctx.now(), days);

  const archive = await loadChanges(ctx.config, ctx.http);
  const counts = { added: 0, updated: 0, removed: 0, hiddenRepublished: 0 };
  const entries = [];
  const rows = [];

  const inWindow = archive.filter((entry) => entry.date >= since).sort((a, b) => b.date.localeCompare(a.date));
  for (const entry of inWindow) {
    const added = (Array.isArray(entry.added) ? entry.added : []).map((item) => ({
      name: item.name ?? item.slug, publisher: item.publisher ?? '', slug: item.slug ?? '', summary: item.summary ?? ''
    }));
    const removed = (Array.isArray(entry.removed) ? entry.removed : []).map((item) => ({
      name: item.name ?? item.slug, publisher: item.publisher ?? '', slug: item.slug ?? ''
    }));
    const updated = [];
    for (const item of Array.isArray(entry.updated) ? entry.updated : []) {
      const reasons = (Array.isArray(item.reasons) ? item.reasons : []).map(collapse).filter(Boolean);
      const meaningful = reasons.filter((reason) => !isQuiet(reason));
      if (!showAll && meaningful.length === 0) {
        counts.hiddenRepublished += 1;
        continue;
      }
      updated.push({
        name: item.name ?? item.slug, publisher: item.publisher ?? '', slug: item.slug ?? '',
        reasons: showAll ? reasons : meaningful
      });
    }

    counts.added += added.length;
    counts.updated += updated.length;
    counts.removed += removed.length;
    entries.push({ date: entry.date, added, updated, removed });
    for (const item of added) rows.push([entry.date, 'Added', item.name, item.publisher, truncate(item.summary, 56), item.slug]);
    for (const item of updated) rows.push([entry.date, 'Updated', item.name, item.publisher, truncate(item.reasons.join('; '), 56), item.slug]);
    for (const item of removed) rows.push([entry.date, 'Removed', item.name, item.publisher, '', item.slug]);
  }

  const hiddenNote = counts.hiddenRepublished
    ? ` \u00b7 ${plural(counts.hiddenRepublished, 'quiet republish', 'quiet republishes')} hidden (use --all)`
    : '';
  return {
    data: {
      requestedDays: days,
      since,
      newest: archive.length ? archive.map((entry) => entry.date).sort().at(-1) : null,
      includeRepublished: showAll,
      counts,
      entries
    },
    view: {
      title: `Almanac changes since ${since}`,
      subtitle: `${counts.added} added \u00b7 ${counts.updated} updated \u00b7 ${counts.removed} removed${hiddenNote}`,
      rows,
      firstSlug: rows.find((row) => row[1] !== 'Removed')?.[5] ?? ''
    }
  };
}
