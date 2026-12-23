import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadCatalog, pluginPageUrl } from '../client.mjs';
import { findPlugin, mcpConnectors } from '../catalog.mjs';
import { AlmanacError } from '../errors.mjs';
import { collapse, plural, truncate } from '../text.mjs';
import { resolveWiqd, runWiqd } from '../wiqd.mjs';

export const MAX_SKILLS = 20;
const TEMPLATE_DESCRIPTION = 'description: One-sentence description of what this skill does and when Copilot should use it.';

export const scaffoldSpec = {
  options: { out: 'string', 'dry-run': 'bool' },
  positionals: { min: 1, max: 1, label: 'plugin slug or name' }
};

function safeFolderName(slug) {
  const name = String(slug).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  if (!name) throw new AlmanacError('INVALID_SLUG', `Cannot derive a folder name from slug "${slug}".`);
  return name;
}

/** Replaces the template placeholder description in a generated SKILL.md with the Almanac description. */
function fillSkillDescription(projectPath, folder, description) {
  const text = collapse(description).slice(0, 1024);
  if (!text || !folder) return false;
  const file = join(projectPath, folder, 'SKILL.md');
  try {
    const current = readFileSync(file, 'utf8');
    if (!current.includes(TEMPLATE_DESCRIPTION)) return false;
    writeFileSync(file, current.replace(TEMPLATE_DESCRIPTION, `description: ${JSON.stringify(text)}`), 'utf8');
    return true;
  } catch {
    return false;
  }
}

function plan(plugin) {
  const withUrl = mcpConnectors(plugin);
  const skippedConnectors = plugin.connectors
    .filter((connector) => !withUrl.includes(connector))
    .map((connector) => ({
      name: connector.displayName ?? connector.id ?? '(unnamed)',
      reason: connector.mcpUrlPattern ? 'tenant-specific MCP URL' : 'no MCP server URL',
      mcpUrlPattern: connector.mcpUrlPattern ?? null
    }));

  const seen = new Set();
  const skills = [];
  const duplicateSkills = [];
  for (const skill of plugin.skills) {
    const key = String(skill.name ?? '').trim().toLowerCase();
    if (!key) continue;
    if (seen.has(key)) duplicateSkills.push(skill.name);
    else {
      seen.add(key);
      skills.push(skill);
    }
  }
  return {
    connectors: withUrl,
    skippedConnectors,
    skills: skills.slice(0, MAX_SKILLS),
    skippedSkills: skills.slice(MAX_SKILLS).map((skill) => skill.name),
    duplicateSkills
  };
}

export async function scaffold(options, ctx) {
  const query = String(options.query ?? '').trim();
  if (!query) throw new AlmanacError('MISSING_PLUGIN', 'Specify a plugin slug or name.');

  const catalog = await loadCatalog(ctx.config, ctx.http);
  const plugin = findPlugin([...catalog.plugins, ...catalog.removed], query);
  const pageUrl = pluginPageUrl(ctx.config, plugin);

  const outDir = resolve(options.out ?? process.cwd());
  const projectPath = join(outDir, safeFolderName(plugin.slug));
  if (existsSync(projectPath)) {
    throw new AlmanacError('TARGET_EXISTS', 'Refusing to overwrite an existing folder.', {
      details: [['Folder', projectPath]],
      remediation: ['Choose a different --out directory, or remove or rename the existing folder first.']
    });
  }
  if (existsSync(outDir) && !statSync(outDir).isDirectory()) {
    throw new AlmanacError('OUT_NOT_DIRECTORY', '--out is not a directory.', { details: [['Path', outDir]] });
  }

  const todo = plan(plugin);
  const result = {
    plugin: { name: plugin.name, slug: plugin.slug, publisher: plugin.publisher, removed: plugin.removed },
    pageUrl,
    projectPath,
    dryRun: Boolean(options.dryRun),
    connectors: {
      added: [],
      skipped: todo.skippedConnectors,
      failed: []
    },
    skills: {
      added: [],
      skipped: todo.skippedSkills,
      duplicates: todo.duplicateSkills,
      failed: []
    }
  };

  const connectorEntry = (connector) => ({
    name: connector.displayName || connector.id,
    url: connector.mcpServerUrl,
    authType: connector.authType ?? null
  });

  if (options.dryRun) {
    result.connectors.added = todo.connectors.map(connectorEntry);
    result.skills.added = todo.skills.map((skill) => ({ name: skill.name }));
    return finish(result);
  }

  const launch = resolveWiqd(ctx.env);
  const progress = (message) => ctx.progress?.(message);

  progress(`Creating WIQD plugin project ${projectPath}`);
  const created = await runWiqd(launch, ['plugin', 'create', `--name=${safeFolderName(plugin.slug)}`, `--output=${outDir}`], {
    env: ctx.env,
    cwd: outDir && existsSync(outDir) ? outDir : undefined
  });
  if (!created.ok || !existsSync(projectPath)) {
    throw new AlmanacError('WIQD_CREATE_FAILED', `wiqd plugin create failed: ${created.message || 'the project folder was not created.'}`, {
      details: [['Folder', projectPath]],
      remediation: ['Run "wiqd plugin create --help" to check the command works, then retry.']
    });
  }

  let step = 0;
  const total = todo.connectors.length + todo.skills.length;
  for (const connector of todo.connectors) {
    step += 1;
    const entry = connectorEntry(connector);
    progress(`[${step}/${total}] connector ${entry.name}`);
    const description = collapse(connector.description) || collapse(plugin.shortDescription) || entry.name;
    const outcome = await runWiqd(
      launch,
      ['plugin', 'add', 'connector', `--name=${entry.name}`, `--description=${description}`, `--url=${entry.url}`, `--folder=${projectPath}`],
      { env: ctx.env, cwd: projectPath }
    );
    if (outcome.ok) result.connectors.added.push(entry);
    else result.connectors.failed.push({ ...entry, error: outcome.message });
  }

  for (const skill of todo.skills) {
    step += 1;
    progress(`[${step}/${total}] skill ${skill.name}`);
    const outcome = await runWiqd(
      launch,
      ['plugin', 'add', 'skill', `--name=${skill.name}`, `--folder=${projectPath}`],
      { env: ctx.env, cwd: projectPath }
    );
    if (outcome.ok) {
      const folder = outcome.json?.data?.folder ?? null;
      result.skills.added.push({
        name: skill.name,
        folder,
        descriptionFilled: fillSkillDescription(projectPath, folder, skill.description)
      });
    } else {
      result.skills.failed.push({ name: skill.name, error: outcome.message });
    }
  }

  const failures = result.connectors.failed.length + result.skills.failed.length;
  if (failures) {
    throw new AlmanacError(
      'SCAFFOLD_INCOMPLETE',
      `The project was created, but ${plural(failures, 'component')} could not be added.`,
      {
        details: [
          ['Project', projectPath],
          ...result.connectors.failed.map((entry) => ['Connector failed', `${entry.name}: ${truncate(entry.error, 160)}`]),
          ...result.skills.failed.map((entry) => ['Skill failed', `${entry.name}: ${truncate(entry.error, 160)}`])
        ],
        remediation: [
          'The project is usable. Add the missing pieces by hand with "wiqd plugin add skill" or "wiqd plugin add connector" inside it.'
        ],
        data: result
      }
    );
  }
  return finish(result);
}

function finish(result) {
  const { connectors, skills } = result;
  const lines = (entries, formatter) => entries.map(formatter).join('\n');

  const facts = [
    ['Project', result.projectPath],
    ['Plugin', `${result.plugin.name} (${result.plugin.publisher})`],
    ['Connectors', `${connectors.added.length} ${result.dryRun ? 'to add' : 'added'}`],
    ...(connectors.added.length ? [['', lines(connectors.added, (entry) => `+ ${entry.name}  ${entry.url}`)]] : []),
    ['Skills', `${skills.added.length} ${result.dryRun ? 'to add' : 'added'}`],
    ...(skills.added.length ? [['', lines(skills.added, (entry) => `+ ${entry.name}`)]] : [])
  ];
  if (connectors.skipped.length) {
    facts.push([
      'Skipped connectors',
      lines(connectors.skipped, (entry) => `- ${entry.name} (${entry.reason}${entry.mcpUrlPattern ? `: ${entry.mcpUrlPattern}` : ''})`)
    ]);
  }
  if (skills.skipped.length) {
    facts.push(['Skipped skills', `${skills.skipped.length} beyond the ${MAX_SKILLS}-skill limit`]);
  }
  if (skills.duplicates.length) {
    facts.push(['Duplicate skills', `${skills.duplicates.length} with a repeated name were ignored`]);
  }
  facts.push(['Almanac page', result.pageUrl]);

  const steps = result.dryRun
    ? [`Run without --dry-run to create ${result.projectPath}`]
    : [
        `cd "${result.projectPath}"`,
        'Edit appPackage/manifest.json (names, descriptions, developer details) and fill in each SKILL.md',
        'wiqd plugin validate --mode source',
        `Read the full plugin, skills and connector setup at ${result.pageUrl}`
      ];

  return {
    data: result,
    view: {
      title: result.dryRun ? `Scaffold plan for ${result.plugin.name} (dry run)` : `Scaffolded ${result.plugin.name}`,
      facts,
      steps
    }
  };
}
