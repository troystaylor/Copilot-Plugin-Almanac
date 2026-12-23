import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../lib/args.mjs';
import { changesSpec } from '../lib/commands/changes.mjs';
import { scaffoldSpec } from '../lib/commands/scaffold.mjs';
import { searchSpec } from '../lib/commands/search.mjs';
import { showSpec } from '../lib/commands/show.mjs';
import { resolveConfig } from '../lib/config.mjs';
import { resolveWiqd } from '../lib/wiqd.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
const manifest = read('wiqd-extension.json');
const pkg = read('package.json');
const commands = manifest.commands.additionalNamespaces.almanac;
const specs = { search: searchSpec, show: showSpec, changes: changesSpec, scaffold: scaffoldSpec };
const commandEntries = Object.entries(commands).filter(([name]) => !name.startsWith('_'));

describe('extension manifest', () => {
  it('declares the extension identity and requirements', () => {
    assert.equal(manifest.id, 'troystaylor.almanac');
    assert.equal(manifest.version, pkg.version);
    assert.match(manifest.requirements.node, />=24/);
    assert.equal(pkg.license, 'MIT');
    assert.equal(pkg.author, 'Troy Taylor <troy@troystaylor.com> (https://troystaylor.com)');
  });

  it('exposes exactly the search, show, changes and scaffold commands', () => {
    assert.deepEqual(commandEntries.map(([name]) => name).sort(), ['changes', 'scaffold', 'search', 'show']);
  });

  it('resolves its upstream binary, transform and mock files inside the package', () => {
    assert.ok(pkg.bin[manifest.upstream.binary], 'the upstream binary is declared in package.json bin');
    assert.ok(existsSync(join(root, pkg.bin[manifest.upstream.binary])));
    for (const [, command] of commandEntries) {
      assert.ok(existsSync(join(root, command.transform)), command.transform);
    }
    for (const response of Object.values(manifest.mock.responses)) {
      assert.ok(existsSync(join(root, response.stdoutFile)), response.stdoutFile);
      assert.doesNotThrow(() => JSON.parse(readFileSync(join(root, response.stdoutFile), 'utf8')));
    }
    for (const entry of ['bin/', 'lib/', 'mocks/', 'transforms/', 'wiqd-extension.json']) {
      assert.ok(pkg.files.includes(entry), `package.json files lists ${entry}`);
    }
  });

  it('only forwards flags the almanac runner understands', () => {
    for (const [name, command] of commandEntries) {
      const forwarded = command.argMap.flatMap((entry) => (typeof entry === 'string' ? [entry] : entry.args));
      const flags = forwarded.filter((arg) => arg.startsWith('--') && arg !== '--');
      for (const flag of flags) {
        assert.ok(flag.slice(2) in specs[name].options, `${name} forwards unknown flag ${flag}`);
      }
      assert.equal(command.argMap[0], name);
    }
  });

  it('declares an option for every runner flag and a required positional where needed', () => {
    for (const [name, command] of commandEntries) {
      const declared = command.options.filter((option) => !option.positional).map((option) => option.name.slice(2));
      assert.deepEqual(declared.sort(), Object.keys(specs[name].options).sort(), `${name} options`);
      const positional = command.options.filter((option) => option.positional);
      assert.equal(positional.length, specs[name].positionals.max, `${name} positionals`);
      assert.ok(positional.every((option) => option.required));
    }
  });

  it('declares a doctor check that probes the runner', () => {
    const [check] = manifest.doctor.checks;
    assert.equal(check.binary, manifest.upstream.binary);
    assert.deepEqual(check.args, ['doctor']);
    assert.ok(check.rules.some((rule) => rule.when?.exitCode === 0 && rule.status === 'ok'));
  });
});

describe('argument parsing', () => {
  const spec = { options: { top: 'int', all: 'bool', name: 'string' }, positionals: { min: 1, max: 1, label: 'text' } };

  it('accepts --opt=value, --opt value, booleans and ignores --json', () => {
    const { values, positionals } = parseArgs(['--top=3', '--name', 'x', '--all', '--json', 'word'], spec);
    assert.deepEqual(values, { top: 3, name: 'x', all: true });
    assert.deepEqual(positionals, ['word']);
  });

  it('treats everything after -- as positional, including dashed text', () => {
    assert.deepEqual(parseArgs(['--', '--top'], spec).positionals, ['--top']);
  });

  it('rejects missing values, bad numbers and extra positionals', () => {
    assert.throws(() => parseArgs(['--name'], spec), { code: 'MISSING_OPTION_VALUE' });
    assert.throws(() => parseArgs(['--top', '1.5', 'x'], spec), { code: 'INVALID_NUMBER' });
    assert.throws(() => parseArgs(['a', 'b'], spec), { code: 'TOO_MANY_ARGUMENTS' });
  });
});

describe('configuration', () => {
  it('defaults to the public site and strips trailing slashes', () => {
    assert.equal(resolveConfig({}).baseUrl, 'https://pluginalmanac.com');
    assert.equal(resolveConfig({ ALMANAC_BASE_URL: 'http://localhost:8080//' }).baseUrl, 'http://localhost:8080');
    assert.equal(resolveConfig({}).timeoutMs, 15000);
  });

  it('rejects bad values with a configuration error', () => {
    assert.throws(() => resolveConfig({ ALMANAC_BASE_URL: 'ftp://x' }), { exitCode: 2 });
    assert.throws(() => resolveConfig({ ALMANAC_TIMEOUT_MS: '-5' }), { exitCode: 2 });
  });
});

describe('wiqd launcher resolution', () => {
  it('uses ALMANAC_WIQD_PATH when it points at a script and fails clearly otherwise', () => {
    const script = join(root, 'test', 'fixtures', 'fake-wiqd.mjs');
    assert.deepEqual(resolveWiqd({ ALMANAC_WIQD_PATH: script }).prefix, [script]);
    assert.throws(() => resolveWiqd({ ALMANAC_WIQD_PATH: join(root, 'nope.mjs') }), { code: 'WIQD_NOT_FOUND', exitCode: 2 });
  });
});
