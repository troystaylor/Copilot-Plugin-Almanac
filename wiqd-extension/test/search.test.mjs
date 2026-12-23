import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { runAlmanac, startFakeAlmanac } from './helpers.mjs';

describe('almanac search', () => {
  let site;
  let env;
  before(async () => {
    site = await startFakeAlmanac();
    env = { ALMANAC_BASE_URL: site.url };
  });
  after(() => site.close());

  const search = async (...args) => {
    const result = await runAlmanac(['search', ...args], env);
    assert.equal(result.code, 0, result.stdout);
    return result.json;
  };
  const slugs = (json) => json.data.plugins.map((plugin) => plugin.slug);

  it('ranks name matches above description-only matches', async () => {
    const json = await search('--', 'mail');
    const order = slugs(json);
    assert.deepEqual(order.slice(0, 3), ['mail-pilot', 'gmail-link', 'inbox-helper']);
    assert.ok(json.data.plugins[0].score > json.data.plugins[1].score);
    assert.ok(json.data.plugins[1].score > json.data.plugins[2].score);
    assert.equal(json.data.sort, 'relevance');
  });

  it('requires every search term to match (AND)', async () => {
    assert.deepEqual(slugs(await search('--', 'mail triage')), ['mail-pilot']);
    const none = await search('--', 'mail zebra');
    assert.equal(none.data.total, 0);
    assert.deepEqual(none.data.plugins, []);
  });

  it('filters by publisher type', async () => {
    assert.deepEqual(slugs(await search('--type', 'microsoft', '--', 'contoso')), ['contoso-crm']);
    assert.deepEqual(slugs(await search('--type', 'fcc', '--', 'forms')), ['fcc-forms']);
    assert.equal((await search('--type', 'microsoft', '--', 'mail')).data.total, 0);
  });

  it('filters by category case-insensitively', async () => {
    const json = await search('--category', 'sales and MARKETING', '--', 'contoso');
    assert.deepEqual(slugs(json), ['contoso-crm']);
    assert.deepEqual(json.data.filters.category, 'sales and MARKETING');
  });

  it('rejects an unknown category and lists the known ones', async () => {
    const result = await runAlmanac(['search', '--category', 'Nonexistent', '--', 'mail'], env);
    assert.equal(result.code, 1);
    assert.equal(result.json.wiqdError.code, 'UNKNOWN_CATEGORY');
    assert.match(result.json.wiqdError.remediation[0], /Productivity/);
  });

  it('sorts by updated, name, skills, added and popularity', async () => {
    assert.deepEqual(slugs(await search('--sort', 'updated', '--', 'mail')), ['gmail-link', 'mail-pilot', 'inbox-helper']);
    assert.deepEqual(slugs(await search('--sort', 'name', '--', 'mail')), ['gmail-link', 'inbox-helper', 'mail-pilot']);
    assert.deepEqual(slugs(await search('--sort', 'skills', '--', 'mail')), ['mail-pilot', 'inbox-helper', 'gmail-link']);
    assert.deepEqual(slugs(await search('--sort', 'added', '--', 'mail')), ['inbox-helper', 'gmail-link', 'mail-pilot']);

    const popular = await search('--sort', 'popular', '--', 'o');
    assert.deepEqual(slugs(popular).slice(0, 3), ['fabrikam-finance', 'mail-pilot', 'contoso-crm']);
    assert.equal(popular.data.plugins[0].popularityRank, 1);
    assert.equal(popular.data.plugins.at(-1).popularityRank, null);
    assert.equal(site.hits['/archive/popularity.json'], 1, 'popularity is only fetched for --sort popular');
  });

  it('limits rows with --top but reports the full total', async () => {
    const json = await search('--top', '1', '--', 'mail');
    assert.equal(json.data.shown, 1);
    assert.equal(json.data.total, 3);
    assert.equal(json.view.rows.length, 1);
    assert.match(json.view.more, /2 more not shown/);
  });

  it('includes removed plugins only with --include-removed', async () => {
    assert.equal((await search('--', 'legacy mail')).data.total, 0);
    const json = await search('--include-removed', '--', 'legacy mail');
    assert.deepEqual(slugs(json), ['legacy-mail']);
    assert.equal(json.data.plugins[0].removed, true);
    assert.match(json.view.rows[0][0], /\(removed\)/);
  });

  it('exposes stable JSON fields for each plugin', async () => {
    const [plugin] = (await search('--', 'pilot')).data.plugins;
    assert.deepEqual(Object.keys(plugin).sort(), [
      'addedOn', 'categories', 'connectors', 'mcpConnectors', 'name', 'popularityRank', 'publisher', 'publisherType',
      'removed', 'score', 'shortDescription', 'skills', 'slug', 'updated', 'url', 'version'
    ]);
    assert.equal(plugin.url, `${site.url}/plugins/mail-pilot/`);
    assert.equal(plugin.mcpConnectors, 1);
  });

  for (const [label, args, code] of [
    ['an invalid --sort', ['--sort', 'bogus', '--', 'mail'], 'INVALID_SORT'],
    ['an invalid --type', ['--type', 'other', '--', 'mail'], 'INVALID_TYPE'],
    ['a zero --top', ['--top', '0', '--', 'mail'], 'INVALID_TOP'],
    ['a non-numeric --top', ['--top', 'many', '--', 'mail'], 'INVALID_NUMBER'],
    ['missing search text', [], 'MISSING_ARGUMENT'],
    ['an unknown option', ['--nope', '--', 'mail'], 'UNKNOWN_OPTION']
  ]) {
    it(`exits 1 for ${label}`, async () => {
      const result = await runAlmanac(['search', ...args], env);
      assert.equal(result.code, 1);
      assert.equal(result.json.wiqdError.code, code);
    });
  }
});
