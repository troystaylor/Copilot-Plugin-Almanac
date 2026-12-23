import { loadCatalog, pluginPageUrl } from '../client.mjs';
import { findPlugin } from '../catalog.mjs';
import { AlmanacError } from '../errors.mjs';
import { dateOnly, truncate, wrap } from '../text.mjs';

export const showSpec = {
  options: {},
  positionals: { min: 1, max: 1, label: 'plugin slug or name' }
};

function describeConnector(connector) {
  return {
    id: connector.id ?? null,
    displayName: connector.displayName ?? '',
    description: connector.description ?? '',
    mcpServerUrl: connector.mcpServerUrl ?? null,
    mcpUrlPattern: connector.mcpUrlPattern ?? null,
    authType: connector.authType ?? null
  };
}

function describeSkill(skill) {
  return {
    name: skill.name ?? '',
    description: skill.description ?? '',
    folder: skill.folder ?? null,
    sourceUrl: skill.sourceUrl ?? null,
    files: Array.isArray(skill.files) ? skill.files.length : 0
  };
}

export async function show(options, ctx) {
  if (!String(options.query ?? '').trim()) {
    throw new AlmanacError('MISSING_PLUGIN', 'Specify a plugin slug or name.');
  }
  const catalog = await loadCatalog(ctx.config, ctx.http);
  const plugin = findPlugin([...catalog.plugins, ...catalog.removed], options.query);
  const pageUrl = pluginPageUrl(ctx.config, plugin);

  const connectors = plugin.connectors.map(describeConnector);
  const skills = plugin.skills.map(describeSkill);
  const data = {
    plugin: {
      id: plugin.id ?? null,
      name: plugin.name,
      slug: plugin.slug,
      publisher: plugin.publisher,
      publisherType: plugin.publisherType,
      version: plugin.version ?? null,
      updated: plugin.updated ?? null,
      addedOn: plugin.addedOn ?? null,
      categories: plugin.tags,
      shortDescription: plugin.shortDescription,
      description: plugin.description,
      versionHistory: plugin.versionHistory.map((entry) => ({ version: entry.version ?? null, date: entry.date ?? null })),
      connectors,
      skills,
      docsUrl: plugin.docsUrl ?? null,
      privacyUrl: plugin.privacyUrl ?? null,
      termsUrl: plugin.termsUrl ?? null,
      removed: plugin.removed,
      removedInfo: plugin.removedInfo
    },
    pageUrl
  };

  const facts = [
    ...(plugin.removed
      ? [['Status', `Removed from the catalog${plugin.removedInfo?.on ? ` on ${dateOnly(plugin.removedInfo.on)}` : ''}`]]
      : []),
    ['Publisher', `${plugin.publisher}${plugin.publisherType ? ` (${plugin.publisherType})` : ''}`],
    ['Version', plugin.version ?? '(not listed)'],
    ['Updated', dateOnly(plugin.updated) || '(unknown)'],
    ['First seen', dateOnly(plugin.addedOn) || ''],
    ['Categories', plugin.tags.join(', ')],
    ['Connectors', `${connectors.length} (${connectors.filter((c) => c.mcpServerUrl).length} with an MCP URL)`],
    ['Skills', String(skills.length)],
    ['Almanac page', pageUrl],
    ['Docs', plugin.docsUrl ?? ''],
    ['Privacy', plugin.privacyUrl ?? ''],
    ['Terms', plugin.termsUrl ?? ''],
    ['About', wrap(plugin.description || plugin.shortDescription, 92)]
  ].filter(([, value]) => value !== '');

  return {
    data,
    view: {
      title: plugin.name,
      subtitle: plugin.shortDescription,
      facts,
      history: plugin.versionHistory.map((entry) => `${entry.version ?? '?'}  ${entry.date ?? ''}`.trim()),
      connectorRows: connectors.map((connector) => [
        connector.displayName,
        connector.mcpServerUrl ?? (connector.mcpUrlPattern ? `${connector.mcpUrlPattern} (per tenant)` : '(none)'),
        connector.authType ?? ''
      ]),
      skillRows: skills.map((skill) => [skill.name, truncate(skill.description, 96)]),
      slug: plugin.slug
    }
  };
}
