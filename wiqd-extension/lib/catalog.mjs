import { AlmanacError } from './errors.mjs';
import { collapse } from './text.mjs';

export const PUBLISHER_TYPES = ['microsoft', 'partner', 'fcc'];
export const SORT_MODES = ['relevance', 'updated', 'name', 'popular', 'added', 'skills'];

const lc = (value) => String(value ?? '').toLowerCase();

/** Connectors that have a fixed, directly usable MCP server URL. */
export function mcpConnectors(plugin) {
  return plugin.connectors.filter((connector) => typeof connector.mcpServerUrl === 'string' && /^https:\/\//i.test(connector.mcpServerUrl));
}

export function allCategories(plugins) {
  return [...new Set(plugins.flatMap((plugin) => plugin.tags))].sort((a, b) => a.localeCompare(b));
}

function startsAtWord(haystack, term) {
  return new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(haystack);
}

/**
 * Scores a plugin against every search term. All terms must match somewhere
 * (AND semantics); a plugin that misses any term scores 0.
 */
export function scorePlugin(plugin, terms) {
  const name = lc(plugin.name);
  const slug = lc(plugin.slug);
  const publisher = lc(plugin.publisher);
  const shortDescription = lc(plugin.shortDescription);
  const description = lc(plugin.description);
  const tags = plugin.tags.map(lc);
  const connectorNames = plugin.connectors.map((connector) => lc(connector.displayName));
  const skillNames = plugin.skills.map((skill) => lc(skill.name));
  const skillText = plugin.skills.map((skill) => lc(skill.description)).join(' ');

  let total = 0;
  for (const term of terms) {
    let score = 0;
    if (name === term || slug === term) score += 100;
    else if (name.startsWith(term)) score += 60;
    else if (startsAtWord(name, term)) score += 50;
    else if (name.includes(term)) score += 40;
    if (slug.includes(term)) score += 20;
    if (publisher.includes(term)) score += 20;
    if (tags.some((tag) => tag.includes(term))) score += 15;
    if (connectorNames.some((entry) => entry.includes(term))) score += 12;
    if (shortDescription.includes(term)) score += 10;
    if (skillNames.some((entry) => entry.includes(term))) score += 8;
    if (skillText.includes(term)) score += 3;
    if (description.includes(term)) score += 2;
    if (score === 0) return 0;
    total += score;
  }
  if (terms.length > 1 && name.includes(terms.join(' '))) total += 30;
  return total;
}

const timeOf = (value) => {
  const time = Date.parse(value ?? '');
  return Number.isNaN(time) ? 0 : time;
};

/**
 * Filters, scores and sorts plugins. `popularity` is the ranked slug list and
 * is only required for the `popular` sort. Ties always fall back to relevance,
 * then to the plugin name.
 */
export function searchPlugins(plugins, { text, type, category, sort = 'relevance', popularity = [] }) {
  const terms = collapse(lc(text)).split(' ').filter(Boolean);
  const rank = new Map(popularity.map((slug, index) => [slug, index]));

  let categoryMatches = null;
  if (category) {
    const wanted = lc(category);
    const known = allCategories(plugins);
    const exact = known.filter((tag) => lc(tag) === wanted);
    const partial = exact.length ? exact : known.filter((tag) => lc(tag).includes(wanted));
    if (!partial.length) {
      throw new AlmanacError('UNKNOWN_CATEGORY', `No plugin uses the category "${category}".`, {
        remediation: [`Known categories: ${known.join(', ')}`]
      });
    }
    categoryMatches = new Set(partial.map(lc));
  }

  const matches = [];
  for (const plugin of plugins) {
    if (type && plugin.publisherType !== type) continue;
    if (categoryMatches && !plugin.tags.some((tag) => categoryMatches.has(lc(tag)))) continue;
    const score = terms.length ? scorePlugin(plugin, terms) : 1;
    if (score === 0) continue;
    matches.push({ plugin, score, popularityRank: rank.has(plugin.slug) ? rank.get(plugin.slug) + 1 : null });
  }

  const byName = (a, b) => a.plugin.name.localeCompare(b.plugin.name, undefined, { sensitivity: 'base' });
  const byRelevance = (a, b) => b.score - a.score || byName(a, b);
  const comparators = {
    relevance: byRelevance,
    name: byName,
    updated: (a, b) => timeOf(b.plugin.updated) - timeOf(a.plugin.updated) || byRelevance(a, b),
    added: (a, b) =>
      timeOf(b.plugin.addedOn) - timeOf(a.plugin.addedOn) ||
      timeOf(b.plugin.updated) - timeOf(a.plugin.updated) ||
      byRelevance(a, b),
    skills: (a, b) => b.plugin.skills.length - a.plugin.skills.length || byRelevance(a, b),
    popular: (a, b) =>
      (a.popularityRank ?? Infinity) - (b.popularityRank ?? Infinity) || byRelevance(a, b)
  };
  return matches.sort(comparators[sort] ?? byRelevance);
}

function candidates(matches) {
  return matches.slice(0, 8).map((plugin) => `${plugin.name} (${plugin.slug})`);
}

/**
 * Resolves a slug, Almanac id or plugin name to exactly one plugin.
 * Matching widens from exact to prefix to substring and stops at the first
 * level that produces any match; more than one match at that level is ambiguous.
 */
export function findPlugin(plugins, query) {
  const needle = lc(collapse(query));
  if (!needle) {
    throw new AlmanacError('MISSING_PLUGIN', 'Specify a plugin slug or name.');
  }
  const levels = [
    (plugin) => lc(plugin.slug) === needle || lc(plugin.id) === needle,
    (plugin) => lc(plugin.name) === needle,
    (plugin) => lc(plugin.slug).startsWith(needle) || lc(plugin.name).startsWith(needle),
    (plugin) => lc(plugin.slug).includes(needle) || lc(plugin.name).includes(needle)
  ];
  for (const level of levels) {
    const found = plugins.filter(level);
    if (found.length === 1) return found[0];
    if (found.length > 1) {
      throw new AlmanacError('AMBIGUOUS_PLUGIN', `"${query}" matches ${found.length} plugins.`, {
        details: candidates(found).map((entry) => ['Match', entry]),
        remediation: ['Use the exact slug, for example: wiqd almanac show ' + found[0].slug]
      });
    }
  }
  const suggestions = searchPlugins(plugins, { text: query }).slice(0, 5).map((match) => match.plugin);
  throw new AlmanacError('PLUGIN_NOT_FOUND', `No plugin matches "${query}".`, {
    details: suggestions.map((plugin) => ['Did you mean', `${plugin.name} (${plugin.slug})`]),
    remediation: [`Search the catalog with: wiqd almanac search "${query}"`]
  });
}
