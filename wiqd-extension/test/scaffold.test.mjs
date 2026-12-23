import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { FAKE_WIQD, runAlmanac, startFakeAlmanac } from './helpers.mjs';

describe('almanac scaffold', () => {
  let site;
  let work;
  let log;
  let env;

  before(async () => {
    site = await startFakeAlmanac();
  });
  after(() => site.close());

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'almanac-scaffold-'));
    log = join(work, 'wiqd-calls.jsonl');
    env = { ALMANAC_BASE_URL: site.url, ALMANAC_WIQD_PATH: FAKE_WIQD, FAKE_WIQD_LOG: log };
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const calls = () =>
    existsSync(log)
      ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line).args)
      : [];
  const scaffold = (query, ...args) => runAlmanac(['scaffold', ...args, '--', query], env);
  const out = () => join(work, 'projects');

  it('drives wiqd to create the project, then add the connector and skills', async () => {
    const result = await scaffold('mail-pilot', '--out', out());
    assert.equal(result.code, 0, result.stdout);

    const project = join(out(), 'mail-pilot');
    assert.deepEqual(
      calls().map((args) => args.slice(0, 3).join(' ')),
      ['plugin create --name=mail-pilot', 'plugin add connector', 'plugin add skill', 'plugin add skill']
    );
    assert.deepEqual(calls()[0], ['plugin', 'create', '--name=mail-pilot', `--output=${out()}`, '--json', '--no-banner']);
    assert.deepEqual(calls()[1], [
      'plugin', 'add', 'connector', '--name=Mail Pilot', '--description=Mail Pilot MCP server.',
      '--url=https://mcp.pilot.example/mcp', `--folder=${project}`, '--json', '--no-banner'
    ]);
    assert.deepEqual(calls()[2], ['plugin', 'add', 'skill', '--name=triage-inbox', `--folder=${project}`, '--json', '--no-banner']);

    const { data } = result.json;
    assert.equal(data.projectPath, project);
    assert.deepEqual(data.connectors.added.map((entry) => entry.url), ['https://mcp.pilot.example/mcp']);
    assert.deepEqual(data.skills.added.map((entry) => entry.name), ['triage-inbox', 'draft-reply']);
    assert.equal(data.pageUrl, `${site.url}/plugins/mail-pilot/`);
    assert.match(result.stderr, /almanac: \[1\/3\] connector Mail Pilot/);
  });

  it('copies each skill description from the Almanac into the generated SKILL.md', async () => {
    await scaffold('mail-pilot', '--out', out());
    const skill = readFileSync(join(out(), 'mail-pilot', 'appPackage', 'skills', 'triage-inbox', 'SKILL.md'), 'utf8');
    assert.match(skill, /^description: "Sort the inbox into action buckets\."$/m);
    assert.doesNotMatch(skill, /One-sentence description/);
  });

  it('adds only MCP connectors that have a server URL', async () => {
    const result = await scaffold('contoso-crm', '--out', out(), '--dry-run');
    const { connectors } = result.json.data;
    assert.deepEqual(connectors.added.map((entry) => entry.name), ['Contoso Primary']);
    assert.deepEqual(connectors.skipped, [
      { name: 'Contoso Tenant', reason: 'tenant-specific MCP URL', mcpUrlPattern: 'https://<tenant>.contoso.example/mcp' },
      { name: 'Contoso Legacy', reason: 'no MCP server URL', mcpUrlPattern: null }
    ]);
  });

  it('limits skills to 20 and ignores repeated skill names', async () => {
    const result = await scaffold('contoso-crm', '--out', out(), '--dry-run');
    const { skills } = result.json.data;
    assert.equal(skills.added.length, 20);
    assert.deepEqual(skills.skipped, ['skill-21', 'skill-22']);
    assert.deepEqual(skills.duplicates, ['Skill-01']);
    assert.equal(calls().length, 0, '--dry-run never runs wiqd');
    assert.equal(existsSync(out()), false);
  });

  it('refuses to overwrite an existing folder without calling wiqd', async () => {
    mkdirSync(join(out(), 'mail-pilot'), { recursive: true });
    writeFileSync(join(out(), 'mail-pilot', 'keep.txt'), 'precious');
    const result = await scaffold('mail-pilot', '--out', out());
    assert.equal(result.code, 1);
    assert.equal(result.json.wiqdError.code, 'TARGET_EXISTS');
    assert.equal(calls().length, 0);
    assert.equal(readFileSync(join(out(), 'mail-pilot', 'keep.txt'), 'utf8'), 'precious');
  });

  it('exits 2 when the wiqd CLI cannot be found', async () => {
    const result = await runAlmanac(['scaffold', '--out', out(), '--', 'mail-pilot'], {
      ...env,
      ALMANAC_WIQD_PATH: join(work, 'missing-wiqd.mjs')
    });
    assert.equal(result.code, 2);
    assert.equal(result.json.wiqdError.code, 'WIQD_NOT_FOUND');

    const emptyPath = join(work, 'empty-path');
    mkdirSync(emptyPath);
    const noPath = await runAlmanac(['scaffold', '--out', out(), '--', 'mail-pilot'], { ...env, ALMANAC_WIQD_PATH: '', PATH: emptyPath, Path: emptyPath });
    assert.equal(noPath.code, 2);
    assert.equal(noPath.json.wiqdError.code, 'WIQD_NOT_FOUND');
  });

  it('fails with exit 1 and reports what failed when a component cannot be added', async () => {
    const result = await runAlmanac(['scaffold', '--out', out(), '--', 'mail-pilot'], { ...env, FAKE_WIQD_FAIL: 'draft-reply' });
    assert.equal(result.code, 1);
    const { wiqdError } = result.json;
    assert.equal(wiqdError.code, 'SCAFFOLD_INCOMPLETE');
    assert.deepEqual(wiqdError.data.skills.added.map((entry) => entry.name), ['triage-inbox']);
    assert.equal(wiqdError.data.skills.failed[0].name, 'draft-reply');
    assert.match(wiqdError.data.skills.failed[0].error, /cannot add draft-reply/);
    assert.ok(existsSync(join(out(), 'mail-pilot')), 'the usable project is left in place');
  });

  it('exits 1 when wiqd plugin create fails', async () => {
    const result = await runAlmanac(['scaffold', '--out', out(), '--', 'mail-pilot'], { ...env, FAKE_WIQD_FAIL_CREATE: '1' });
    assert.equal(result.code, 1);
    assert.equal(result.json.wiqdError.code, 'WIQD_CREATE_FAILED');
    assert.match(result.json.wiqdError.message, /create exploded/);
    assert.equal(calls().length, 1, 'nothing is added after a failed create');
  });

  it('creates the project in the current directory by default', async () => {
    const result = await runAlmanac(['scaffold', '--', 'fabrikam-finance'], env, { cwd: work });
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.json.data.skills.added.length, 3);
    assert.equal(result.json.data.connectors.added.length, 0);
  });
});
