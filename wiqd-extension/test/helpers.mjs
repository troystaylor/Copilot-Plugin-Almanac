import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
export const BIN = fileURLToPath(new URL('bin/almanac.mjs', root));
export const FAKE_WIQD = fileURLToPath(new URL('test/fixtures/fake-wiqd.mjs', root));

const fixture = (name) => JSON.parse(readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8'));
const dayOffset = (offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);

/** Changes feed with dates relative to today so --days windows are stable. */
export function buildChanges() {
  return [
    { date: dayOffset(20), added: [{ name: 'Old Plugin', publisher: 'Old Co', slug: 'old-plugin', summary: 'Old news.' }], updated: [], removed: [] },
    {
      date: dayOffset(3),
      added: [],
      updated: [
        { name: 'Mail Pilot', publisher: 'Pilot Labs', slug: 'mail-pilot', reasons: ['version 2.0.0 to 2.1.0'] },
        { name: 'Fabrikam Finance', publisher: 'Fabrikam', slug: 'fabrikam-finance', reasons: ['republished, no change to version, skills or server (updated 12/01/2026 to 12/20/2026)'] }
      ],
      removed: [{ name: 'Legacy Mail', publisher: 'Old Corp', slug: 'legacy-mail' }]
    },
    {
      date: dayOffset(0),
      added: [{ name: 'Gmail Link', publisher: 'Link Corp', slug: 'gmail-link', summary: 'Read Gmail from Copilot.' }],
      updated: [
        { name: 'Contoso CRM', publisher: 'Microsoft Corporation', slug: 'contoso-crm', reasons: ['republished', '2 skills added'] },
        { name: 'Inbox Helper', publisher: 'Helper Inc', slug: 'inbox-helper', reasons: ['republished'] }
      ],
      removed: []
    }
  ];
}

/**
 * Starts a local stand-in for pluginalmanac.com. `overrides` maps a path to
 * (req, res) => void to simulate failures. `hits` counts requests per path.
 */
export async function startFakeAlmanac(overrides = {}) {
  const hits = {};
  const routes = {
    '/data/catalog.json': () => fixture('catalog.json'),
    '/archive/changes.json': () => buildChanges(),
    '/archive/popularity.json': () => fixture('popularity.json')
  };
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    hits[path] = (hits[path] ?? 0) + 1;
    if (overrides[path]) return overrides[path](req, res, hits[path]);
    if (!routes[path]) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(routes[path]()));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    hits,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

/** Runs the internal almanac binary and parses its single JSON document. */
export function runAlmanac(args, env = {}, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd: options.cwd,
      env: { ...process.env, ALMANAC_WIQD_PATH: '', ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (code) => {
      let json = null;
      try {
        json = JSON.parse(stdout);
      } catch {
        /* leave null */
      }
      resolve({ code, stdout, stderr, json });
    });
  });
}
