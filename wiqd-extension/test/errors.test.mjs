import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'node:net';
import { runAlmanac, startFakeAlmanac } from './helpers.mjs';

/** A local port nothing listens on, so connections are refused immediately. */
async function closedPort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe('error handling', () => {
  it('reports an unreachable site with exit 1 and remediation', async () => {
    const result = await runAlmanac(['search', '--', 'mail'], { ALMANAC_BASE_URL: `http://127.0.0.1:${await closedPort()}` });
    assert.equal(result.code, 1);
    const { wiqdError } = result.json;
    assert.equal(wiqdError.code, 'ALMANAC_UNREACHABLE');
    assert.match(wiqdError.message, /Could not reach 127\.0\.0\.1/);
    assert.ok(wiqdError.details.some(([key]) => key === 'URL'));
    assert.match(wiqdError.remediation.join(' '), /ALMANAC_BASE_URL/);
  });

  it('times out slow responses', async () => {
    const site = await startFakeAlmanac({ '/data/catalog.json': () => {} });
    try {
      const result = await runAlmanac(['search', '--', 'mail'], { ALMANAC_BASE_URL: site.url, ALMANAC_TIMEOUT_MS: '300' });
      assert.equal(result.code, 1);
      assert.equal(result.json.wiqdError.code, 'ALMANAC_TIMEOUT');
      assert.match(result.json.wiqdError.remediation.join(' '), /ALMANAC_TIMEOUT_MS/);
      assert.equal(site.hits['/data/catalog.json'], 3, 'a timeout is retried twice');
    } finally {
      await site.close();
    }
  });

  it('retries once after a dropped connection', async () => {
    const site = await startFakeAlmanac({
      '/data/catalog.json': (req, res, count) => {
        if (count === 1) return req.socket.destroy();
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ plugins: [{ slug: 'solo', name: 'Solo' }] }));
      }
    });
    try {
      const result = await runAlmanac(['search', '--', 'solo'], { ALMANAC_BASE_URL: site.url });
      assert.equal(result.code, 0, result.stdout);
      assert.equal(result.json.data.plugins[0].slug, 'solo');
      assert.equal(site.hits['/data/catalog.json'], 2);
    } finally {
      await site.close();
    }
  });

  it('reports an HTTP error status', async () => {
    const site = await startFakeAlmanac({ '/data/catalog.json': (_req, res) => res.writeHead(503).end('down') });
    try {
      const result = await runAlmanac(['search', '--', 'mail'], { ALMANAC_BASE_URL: site.url });
      assert.equal(result.code, 1);
      assert.equal(result.json.wiqdError.code, 'ALMANAC_HTTP_ERROR');
      assert.match(result.json.wiqdError.message, /HTTP 503/);
      assert.equal(site.hits['/data/catalog.json'], 1, 'HTTP errors are not retried');
    } finally {
      await site.close();
    }
  });

  it('rejects a response that is not JSON or has the wrong shape', async () => {
    const site = await startFakeAlmanac({
      '/data/catalog.json': (_req, res) => res.writeHead(200).end('<html>not json</html>'),
      '/archive/changes.json': (_req, res) => res.writeHead(200).end('{"not":"an array"}')
    });
    try {
      const env = { ALMANAC_BASE_URL: site.url };
      assert.equal((await runAlmanac(['search', '--', 'mail'], env)).json.wiqdError.code, 'ALMANAC_BAD_RESPONSE');
      const changes = await runAlmanac(['changes'], env);
      assert.equal(changes.code, 1);
      assert.equal(changes.json.wiqdError.code, 'ALMANAC_BAD_RESPONSE');
    } finally {
      await site.close();
    }
  });

  it('treats an invalid ALMANAC_BASE_URL or timeout as a configuration error (exit 2)', async () => {
    const badUrl = await runAlmanac(['search', '--', 'mail'], { ALMANAC_BASE_URL: 'ftp://example.com' });
    assert.equal(badUrl.code, 2);
    assert.equal(badUrl.json.wiqdError.code, 'ALMANAC_BASE_URL_INVALID');
    const notUrl = await runAlmanac(['search', '--', 'mail'], { ALMANAC_BASE_URL: 'not a url' });
    assert.equal(notUrl.code, 2);
    const badTimeout = await runAlmanac(['search', '--', 'mail'], { ALMANAC_TIMEOUT_MS: 'soon' });
    assert.equal(badTimeout.code, 2);
    assert.equal(badTimeout.json.wiqdError.code, 'ALMANAC_TIMEOUT_INVALID');
  });

  it('rejects unknown commands', async () => {
    const result = await runAlmanac(['frobnicate']);
    assert.equal(result.code, 1);
    assert.equal(result.json.wiqdError.code, 'UNKNOWN_COMMAND');
  });
});

describe('almanac doctor', () => {
  let site;
  before(async () => {
    site = await startFakeAlmanac();
  });
  after(() => site.close());

  it('succeeds when the site answers', async () => {
    const result = await runAlmanac(['doctor'], { ALMANAC_BASE_URL: site.url });
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.json.data.reachable, true);
    assert.equal(result.json.data.status, 200);
    assert.equal(result.json.data.baseUrl, site.url);
  });

  it('fails with exit 1 when the site does not answer and exit 2 for a bad base URL', async () => {
    const down = await runAlmanac(['doctor'], { ALMANAC_BASE_URL: `http://127.0.0.1:${await closedPort()}` });
    assert.equal(down.code, 1);
    assert.equal(down.json.wiqdError.code, 'ALMANAC_UNREACHABLE');
    assert.equal((await runAlmanac(['doctor'], { ALMANAC_BASE_URL: 'nope' })).code, 2);
  });

  it('tolerates a trailing slash in ALMANAC_BASE_URL', async () => {
    const result = await runAlmanac(['doctor'], { ALMANAC_BASE_URL: `${site.url}/` });
    assert.equal(result.code, 0);
    assert.equal(result.json.data.baseUrl, site.url);
  });
});
