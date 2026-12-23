import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { sinceDate } from '../lib/commands/changes.mjs';
import { runAlmanac, startFakeAlmanac } from './helpers.mjs';

describe('almanac changes', () => {
  let site;
  let env;
  before(async () => {
    site = await startFakeAlmanac();
    env = { ALMANAC_BASE_URL: site.url };
  });
  after(() => site.close());

  const changes = async (...args) => {
    const result = await runAlmanac(['changes', ...args], env);
    assert.equal(result.code, 0, result.stdout);
    return result.json;
  };

  it('computes the look-back window with today as day one', () => {
    const now = new Date('2026-12-23T08:00:00Z');
    assert.equal(sinceDate(now, 1), '2026-12-23');
    assert.equal(sinceDate(now, 7), '2026-12-17');
  });

  it('defaults to the last 7 days, newest first', async () => {
    const { data, view } = await changes();
    assert.equal(data.requestedDays, 7);
    assert.equal(data.entries.length, 2, 'the 20-day-old entry is outside the window');
    assert.ok(data.entries[0].date > data.entries[1].date);
    assert.deepEqual(data.entries[0].added.map((item) => item.slug), ['gmail-link']);
    assert.deepEqual(data.entries[1].removed.map((item) => item.slug), ['legacy-mail']);
    assert.equal(view.rows[0][1], 'Added');
    assert.match(view.subtitle, /1 added/);
  });

  it('hides quiet republished updates and counts them', async () => {
    const { data } = await changes();
    assert.equal(data.counts.hiddenRepublished, 2);
    const updated = data.entries.flatMap((entry) => entry.updated);
    assert.deepEqual(updated.map((item) => item.slug).sort(), ['contoso-crm', 'mail-pilot']);
    const contoso = updated.find((item) => item.slug === 'contoso-crm');
    assert.deepEqual(contoso.reasons, ['2 skills added'], 'quiet reasons are dropped when real ones exist');
  });

  it('shows every update with --all', async () => {
    const { data } = await changes('--all');
    assert.equal(data.includeRepublished, true);
    assert.equal(data.counts.hiddenRepublished, 0);
    assert.equal(data.counts.updated, 4);
    const contoso = data.entries.flatMap((entry) => entry.updated).find((item) => item.slug === 'contoso-crm');
    assert.deepEqual(contoso.reasons, ['republished', '2 skills added']);
  });

  it('narrows and widens the window with --days', async () => {
    const today = await changes('--days', '1');
    assert.equal(today.data.entries.length, 1);
    assert.deepEqual(today.data.entries[0].added.map((item) => item.slug), ['gmail-link']);
    const wide = await changes('--days', '30');
    assert.equal(wide.data.entries.length, 3);
    assert.equal(wide.data.counts.added, 2);
  });

  it('reports the newest archive date even when the window is empty', async () => {
    const json = await changes('--days', '1');
    assert.match(json.data.newest, /^\d{4}-\d{2}-\d{2}$/);
  });

  for (const days of ['0', '-3', '99999']) {
    it(`exits 1 for --days ${days}`, async () => {
      const result = await runAlmanac(['changes', `--days=${days}`], env);
      assert.equal(result.code, 1);
      assert.equal(result.json.wiqdError.code, 'INVALID_DAYS');
    });
  }
});
