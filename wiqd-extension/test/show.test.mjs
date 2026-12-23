import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { runAlmanac, startFakeAlmanac } from './helpers.mjs';

describe('almanac show', () => {
  let site;
  let env;
  before(async () => {
    site = await startFakeAlmanac();
    env = { ALMANAC_BASE_URL: site.url };
  });
  after(() => site.close());

  const show = (query) => runAlmanac(['show', '--', query], env);

  it('resolves an exact slug, an exact name and a unique prefix', async () => {
    for (const query of ['mail-pilot', 'MAIL PILOT', 'mail-p', 'P_mail-pilot']) {
      const result = await show(query);
      assert.equal(result.code, 0, `${query}: ${result.stdout}`);
      assert.equal(result.json.data.plugin.slug, 'mail-pilot');
    }
  });

  it('returns publisher, version history, connectors, skills and links', async () => {
    const { data, view } = (await show('mail-pilot')).json;
    assert.equal(data.plugin.publisher, 'Pilot Labs');
    assert.equal(data.plugin.publisherType, 'partner');
    assert.equal(data.plugin.version, '2.1.0');
    assert.deepEqual(data.plugin.versionHistory, [
      { version: '2.1.0', date: '2026-12-20' },
      { version: '2.0.0', date: '2026-11-15' }
    ]);
    assert.deepEqual(data.plugin.connectors, [
      {
        id: 'mp',
        displayName: 'Mail Pilot',
        description: 'Mail Pilot MCP server.',
        mcpServerUrl: 'https://mcp.pilot.example/mcp',
        mcpUrlPattern: null,
        authType: 'OAuthPluginVault'
      }
    ]);
    assert.deepEqual(data.plugin.skills.map((skill) => skill.name), ['triage-inbox', 'draft-reply']);
    assert.equal(data.plugin.skills[0].description, 'Sort the inbox into action buckets.');
    assert.equal(data.plugin.skills[0].files, 1);
    assert.equal(data.pageUrl, `${site.url}/plugins/mail-pilot/`);
    assert.equal(data.plugin.docsUrl, 'https://docs.pilot.example/mail-pilot');

    const facts = Object.fromEntries(view.facts);
    assert.equal(facts['Almanac page'], data.pageUrl);
    assert.equal(facts.Docs, data.plugin.docsUrl);
    assert.deepEqual(view.connectorRows, [['Mail Pilot', 'https://mcp.pilot.example/mcp', 'OAuthPluginVault']]);
    assert.deepEqual(view.history, ['2.1.0  2026-12-20', '2.0.0  2026-11-15']);
  });

  it('shows tenant-specific MCP URL patterns for connectors without a fixed URL', async () => {
    const { view } = (await show('contoso-crm')).json;
    const urls = view.connectorRows.map((row) => row[1]);
    assert.deepEqual(urls, ['https://mcp.contoso.example/mcp', 'https://<tenant>.contoso.example/mcp (per tenant)', '(none)']);
  });

  it('reports a removed plugin as removed', async () => {
    const { data, view } = (await show('legacy-mail')).json;
    assert.equal(data.plugin.removed, true);
    assert.equal(data.plugin.removedInfo.on, '2026-12-01');
    assert.match(Object.fromEntries(view.facts).Status, /Removed from the catalog on 2026-12-01/);
  });

  it('refuses an ambiguous name and lists the candidates', async () => {
    const result = await show('notes');
    assert.equal(result.code, 1);
    assert.equal(result.json.wiqdError.code, 'AMBIGUOUS_PLUGIN');
    assert.deepEqual(result.json.wiqdError.details.map(([, value]) => value), ['Notes Alpha (notes-alpha)', 'Notes Beta (notes-beta)']);
  });

  it('suggests close matches when nothing matches', async () => {
    const result = await show('mail pilott');
    assert.equal(result.code, 1);
    assert.equal(result.json.wiqdError.code, 'PLUGIN_NOT_FOUND');
    const missing = await show('zzz-nothing');
    assert.equal(missing.json.wiqdError.code, 'PLUGIN_NOT_FOUND');
    assert.match(missing.json.wiqdError.remediation[0], /wiqd almanac search/);
  });

  it('requires a plugin argument', async () => {
    const result = await runAlmanac(['show'], env);
    assert.equal(result.code, 1);
    assert.equal(result.json.wiqdError.code, 'MISSING_ARGUMENT');
  });
});
