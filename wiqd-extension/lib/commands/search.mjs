import { loadCatalog, loadPopularity, pluginPageUrl } from '../client.mjs';
import { PUBLISHER_TYPES, SORT_MODES, mcpConnectors, searchPlugins } from '../catalog.mjs';
import { AlmanacError } from '../errors.mjs';
import { dateOnly, plural } from '../text.mjs';

export const DEFAULT_TOP = 10;
export const MAX_TOP = 500;

export const searchSpec = {
  options: { type: 'string', category: 'string', sort: 'string', top: 'int', 'include-removed': 'bool' },
  positionals: { min: 1, max: 1, label: 'search text' }
};

function validate({ text, type, sort, top }) {
  if (!String(text ?? '').trim()) {
    throw new AlmanacError('MISSING_ARGUMENT', 'Missing required search text.');
  }
  if (type && !PUBLISHER_TYPES.includes(type)) {
    throw new AlmanacError('INVALID_TYPE', `--type must be one of: ${PUBLISHER_TYPES.join(', ')} (got "${type}").`);
  }
  if (sort && !SORT_MODES.includes(sort)) {
    throw new AlmanacError('INVALID_SORT', `--sort must be one of: ${SORT_MODES.join(', ')} (got "${sort}").`);
  }
  if (top !== undefined && (!Number.isInteger(top) || top < 1 || top > MAX_TOP)) {
    throw new AlmanacError('INVALID_TOP', `--top must be a whole number between 1 and ${MAX_TOP}.`);
  }
}

function summarize(match, config) {
  const { plugin } = match;
  return {
    name: plugin.name,
    slug: plugin.slug,
    publisher: plugin.publisher,
    publisherType: plugin.publisherType,
    version: plugin.version ?? null,
    updated: plugin.updated ?? null,
    addedOn: plugin.addedOn ?? null,
    categories: plugin.tags,
    skills: plugin.skills.length,
    connectors: plugin.connectors.length,
    mcpConnectors: mcpConnectors(plugin).length,
    shortDescription: plugin.shortDescription,
    score: match.score,
    popularityRank: match.popularityRank,
    removed: plugin.removed,
    url: pluginPageUrl(config, plugin)
  };
}

export async function search(options, ctx) {
  const text = options.text;
  const sort = options.sort ?? 'relevance';
  const top = options.top ?? DEFAULT_TOP;
  validate({ text, type: options.type, sort, top });

  const catalog = await loadCatalog(ctx.config, ctx.http);
  const popularity = sort === 'popular' ? await loadPopularity(ctx.config, ctx.http) : null;

  const pool = options.includeRemoved ? [...catalog.plugins, ...catalog.removed] : catalog.plugins;
  const matches = searchPlugins(pool, {
    text,
    type: options.type,
    category: options.category,
    sort,
    popularity: popularity?.ranked ?? []
  });
  const shown = matches.slice(0, top).map((match) => summarize(match, ctx.config));

  const data = {
    query: text,
    filters: {
      type: options.type ?? null,
      category: options.category ?? null,
      includeRemoved: Boolean(options.includeRemoved)
    },
    sort,
    total: matches.length,
    shown: shown.length,
    catalogGeneratedAt: catalog.generatedAt,
    plugins: shown
  };

  const filterNote = [options.type && `type ${options.type}`, options.category && `category ${options.category}`]
    .filter(Boolean)
    .join(', ');
  return {
    data,
    view: {
      title: `Almanac search: "${text}"`,
      subtitle:
        `${plural(matches.length, 'matching plugin')}${filterNote ? ` (${filterNote})` : ''}` +
        ` \u00b7 showing ${shown.length} \u00b7 sorted by ${sort}`,
      rows: shown.map((plugin) => [
        plugin.removed ? `${plugin.name} (removed)` : plugin.name,
        plugin.publisher,
        plugin.publisherType,
        plugin.version ?? '',
        dateOnly(plugin.updated),
        String(plugin.skills),
        String(plugin.mcpConnectors),
        plugin.slug
      ]),
      firstSlug: shown[0]?.slug ?? '',
      more: matches.length > shown.length ? `${matches.length - shown.length} more not shown. Raise --top to see them.` : ''
    }
  };
}
