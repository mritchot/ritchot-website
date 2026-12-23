import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_PAGES, loadNewsletter } from '../src/newsletter.ts';

const API = 'https://api.buttondown.com/v1/';
const ENV = { BUTTONDOWN_API_KEY: 'test-key' };
const cur = { since: '2026-12-17', until: '2026-12-24' };
const prev = { since: '2026-12-10', until: '2026-12-17' };
const change = (creation_date, old_value, new_value) => ({ creation_date, metadata: { old_value, new_value } });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

/** Buttondown's API: two counts and pages of type changes, newest first. */
function buttondown(pages, { active = 12, unactivated = 2 } = {}) {
  const calls = [];
  const get = async (url, init) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (u.pathname === '/v1/subscribers') {
      return json({ count: u.searchParams.getAll('type').includes('regular') ? active : unactivated, results: [] });
    }
    const i = Number(u.searchParams.get('cursor') || 0);
    return json({ results: pages[i], next: i + 1 < pages.length ? `${API}events?cursor=${i + 1}` : null });
  };
  return { calls, get };
}

const EVENTS = [
  change('2026-12-23T02:00:00Z', 'unactivated', 'regular'),
  change('2026-12-22T02:00:00Z', 'regular', 'unsubscribed'),
  change('2026-12-21T02:00:00Z', 'unsubscribed', 'unactivated'),
  change('2026-12-20T02:00:00Z', 'regular', 'premium'),
  change('2026-12-19T02:00:00Z', 'premium', 'undeliverable'),
  change('2026-12-16T16:30:00Z', 'unactivated', 'regular'),
  change('2026-12-14T02:00:00Z', 'unactivated', 'regular'),
  change('2026-12-01T02:00:00Z', 'unactivated', 'regular'),
];

test('counts who gets the newsletter now, and who joined and left in the period and the one before', async () => {
  const { calls, get } = buttondown([EVENTS]);
  assert.deepEqual(await loadNewsletter(ENV, cur, prev, 0, get), {
    active: 12,
    unconfirmed: 2,
    joined: 1,
    left: 2,
    prev: { joined: 2, left: 0 },
    since: null,
  });
  for (const { init } of calls) {
    assert.equal(init.headers.authorization, 'Token test-key');
    assert.equal(init.redirect, 'manual');
  }
});

test('days follow the display zone', async () => {
  // 16:30 UTC on Dec 16 is Dec 17 in Singapore
  const n = await loadNewsletter(ENV, cur, prev, 8 * 3600, buttondown([EVENTS]).get);
  assert.equal(n.joined, 2);
  assert.equal(n.prev.joined, 1);
});

test('all time counts every change and has no prior period', async () => {
  const n = await loadNewsletter(ENV, { since: null, until: null }, null, 0, buttondown([EVENTS]).get);
  assert.deepEqual([n.joined, n.left, n.prev], [4, 2, null]);
});

test('NEWSLETTER_SINCE leaves earlier changes out of both periods', async () => {
  const env = { ...ENV, NEWSLETTER_SINCE: '2026-12-22T00:00:00Z' };
  const n = await loadNewsletter(env, cur, prev, 0, buttondown([EVENTS]).get);
  assert.deepEqual([n.joined, n.left, n.prev], [1, 1, { joined: 0, left: 0 }]);
  assert.equal(n.since, Date.parse('2026-12-22T00:00:00Z') / 1000);
});

test('follows the next page, and stops once a page passes the prior period', async () => {
  const pages = [EVENTS.slice(0, 4), EVENTS.slice(4), [change('2026-11-01T00:00:00Z', 'unactivated', 'regular')]];
  const { calls, get } = buttondown(pages);
  const n = await loadNewsletter(ENV, cur, prev, 0, get);
  assert.deepEqual([n.joined, n.left], [1, 2]);
  assert.equal(calls.filter((c) => c.url.includes('/events')).length, 2);
});

test('reads at most EVENT_PAGES pages, and warns', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const pages = Array.from({ length: EVENT_PAGES + 1 }, () => [EVENTS[0]]);
  const n = await loadNewsletter(ENV, cur, prev, 0, buttondown(pages).get);
  assert.equal(n.joined, EVENT_PAGES);
  assert.equal(warn.mock.callCount(), 1);
});

test('no key, an error, or a malformed answer gives null and a warning without the key', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const answers = [
    async () => json({ code: 'permission_denied' }, 403),
    async () => json({ results: [] }),
    async () => new Response('<html>'),
    async () => {
      throw new TypeError('network');
    },
    // the key must not follow a link off the API
    async (url) => {
      assert.ok(url.startsWith(API), url);
      return json({ count: 1, results: [], next: 'https://example.com/v1/events' });
    },
  ];
  assert.equal(await loadNewsletter({}, cur, prev, 0, () => assert.fail('called without a key')), null);
  for (const get of answers) assert.equal(await loadNewsletter(ENV, cur, prev, 0, get), null);
  assert.equal(warn.mock.callCount(), answers.length + 1);
  for (const c of warn.mock.calls) assert.doesNotMatch(String(c.arguments), /test-key/);
});
