import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { sqliteDb } from './sqlite.mjs';

// Only the Workers runtime has cloudflare:email; this class keeps its arguments.
const EMAIL_MODULE = 'data:text/javascript,export class EmailMessage { constructor(from, to, raw) { Object.assign(this, { from, to, raw }); } }';
registerHooks({
  resolve: (name, context, next) => (name === 'cloudflare:email' ? { url: EMAIL_MODULE, shortCircuit: true } : next(name, context)),
});
const { HOURLY, runCron, WEEKLY } = await import('../src/cron.ts');
const { sendMail } = await import('../src/email.ts');

/** The Worker's environment over stored `rows`. `mails` holds each message
 *  the binding took. */
function worker(rows = [], extra = {}) {
  const mails = [];
  return {
    mails,
    STATS: sqliteDb(rows),
    EMAIL: { send: async (m) => void mails.push(m) },
    SITE_HOST: 'ritchot.me',
    LOCAL_TZ: 'Asia/Singapore',
    DASHBOARD_URL: 'https://stats.ritchot.me',
    EMAIL_FROM: 'stats@ritchot.me',
    DIGEST_TO: 'me@example.com',
    ...extra,
  };
}
const subjects = (env) => env.mails.map((m) => /^Subject: (.*)$/m.exec(m.raw)[1].trim());
const alerts = (env) => env.STATS.sql.prepare('SELECT path, last_ts FROM alerts ORDER BY path').all().map((r) => [r.path, r.last_ts]);

/** Runs a cron with the clock at `iso`, as the trigger does. */
function run(t, cron, env, iso) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(iso) });
  return runCron(cron, env, new Date());
}

/** Twenty views of `path`, SPIKE_MIN of them, a minute apart from `iso`. */
const spike = (path, iso) =>
  Array.from({ length: 20 }, (_, i) => ({ at: new Date(Date.parse(iso) + i * 60_000).toISOString(), visitor: `v${i}`, path }));

test('runCron knows the two triggers in wrangler.jsonc, and only logs any other', async (t) => {
  const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.deepEqual(JSON.parse(/"crons": (\[.*\])/.exec(config)[1]).sort(), [WEEKLY, HOURLY].sort());
  const warn = t.mock.method(console, 'warn', () => {});
  const env = worker(spike('/writing/', '2026-12-15T12:00:00Z'));
  await run(t, '0 0 * * 4', env, '2026-12-15T13:05:00Z');
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [['stats: unknown cron 0 0 * * 4']]);
  assert.equal(env.mails.length, 0);
});

test('the weekly run mails the seven local days to Wednesday and deletes rows past 400 days', async (t) => {
  // Singapore midnight is 16:00 UTC
  const env = worker([
    { at: '2025-11-11T23:59:59Z', visitor: 'old', path: '/' },
    { at: '2025-11-12T00:00:00Z', visitor: 'kept', path: '/' },
    { at: '2026-12-09T15:59:59Z', visitor: 'before', path: '/' },
    { at: '2026-12-09T16:00:00Z', visitor: 'first', path: '/' },
    { at: '2026-12-16T15:59:59Z', visitor: 'last', path: '/writing/' },
    { at: '2026-12-16T16:00:00Z', visitor: 'after', path: '/' },
  ]);
  await run(t, WEEKLY, env, '2026-12-17T00:00:00Z');
  assert.deepEqual(subjects(env), ['ritchot.me weekly: 2 total visitors, 0.3 per day, 2 views (Dec 10 to Dec 16)']);
  assert.deepEqual([env.mails[0].from, env.mails[0].to], ['stats@ritchot.me', 'me@example.com']);
  assert.deepEqual(
    env.STATS.sql.prepare('SELECT visitor FROM views ORDER BY id').all().map((r) => r.visitor),
    ['kept', 'before', 'first', 'last', 'after'],
  );
});

test('the hourly run alerts a path once, and a failed send leaves it for the next hour', async (t) => {
  const env = worker([...spike('/writing/', '2026-12-15T12:00:00Z'), ...spike('/writing/', '2026-12-15T13:00:00Z').map((r) => ({ ...r, visitor: `w${r.visitor}` }))]);
  const send = env.EMAIL.send;
  env.EMAIL.send = async () => {
    throw new Error('refused');
  };
  await assert.rejects(run(t, HOURLY, env, '2026-12-15T13:05:00Z'), /refused/);
  assert.deepEqual(alerts(env), []);
  env.EMAIL.send = send;
  await run(t, HOURLY, env, '2026-12-15T14:05:00Z');
  assert.deepEqual(subjects(env), ['ritchot.me spike: /writing/ - 20 views in the last hour']);
  assert.deepEqual(alerts(env), [['/writing/', Date.parse('2026-12-15T14:05:00Z') / 1000]]);
  // the same hour read again: the path has had its alert
  await run(t, HOURLY, env, '2026-12-15T14:06:00Z');
  assert.equal(env.mails.length, 1);
});

test('the hourly run sends at most five spike mails a UTC day', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const hour = (h, m = 0) => new Date(Date.UTC(2026, 11, 14, h, m)).toISOString();
  // two pages spike in each hour, and never the same two again
  const env = worker(Array.from({ length: 27 }, (_, h) => [spike(`/a${h}/`, hour(h)), spike(`/b${h}/`, hour(h))]).flat(2));
  const sent = [];
  for (let h = 1; h <= 27; h += 1) {
    const before = env.mails.length;
    await run(t, HOURLY, env, hour(h, 5));
    if (env.mails.length > before) sent.push(hour(h, 5).slice(0, 16));
  }
  assert.deepEqual(sent, [
    ...['01', '02', '03', '04', '05'].map((h) => `2026-12-14T${h}:05`),
    ...['00', '01', '02', '03'].map((h) => `2026-12-15T${h}:05`),
  ]);
  // a page past the limit has had no alert, so it keeps none on record
  assert.equal(alerts(env).length, 18);
  assert.equal(warn.mock.callCount(), 18);
  assert.deepEqual(warn.mock.calls[0].arguments, ['stats: 5 spike mails sent today (UTC); pages not mailed: 2']);
});

test('the hourly run marks a burst from the last hour of the UTC day before', async (t) => {
  const env = worker(['/', '/about/', '/writing/'].map((path, i) => ({ at: `2026-12-14T23:50:0${i}Z`, path })));
  await run(t, HOURLY, env, '2026-12-15T00:05:00Z');
  assert.equal(env.STATS.sql.prepare('SELECT COUNT(*) AS n FROM views WHERE crawler = 1').get().n, 3);
});

test('a failed crawler marking is logged and stops neither mail', async (t) => {
  const error = t.mock.method(console, 'error', () => {});
  const env = worker(spike('/writing/', '2026-12-16T23:00:00Z'));
  const { batch } = env.STATS;
  env.STATS.batch = async (list) => {
    if (list.some((s) => s.text.startsWith('UPDATE views'))) throw new Error('storage reset');
    return batch(list);
  };
  await run(t, WEEKLY, env, '2026-12-17T00:00:00Z');
  await run(t, HOURLY, env, '2026-12-17T00:05:00Z');
  assert.deepEqual(subjects(env).map((s) => s.split(':')[0]), ['ritchot.me weekly', 'ritchot.me spike']);
  assert.deepEqual(
    error.mock.calls.map((c) => `${c.arguments[0]}: ${c.arguments[1].message}`),
    Array(2).fill('stats: crawler marking failed: storage reset'),
  );
});

test('a missing DIGEST_TO fails the run without the text of the mail, and marks no path', async (t) => {
  const consoles = ['log', 'warn', 'error'].map((k) => t.mock.method(console, k, () => {}));
  for (const DIGEST_TO of [undefined, '']) {
    const env = worker(spike('/writing/', '2026-12-15T12:00:00Z'), { DIGEST_TO });
    await assert.rejects(run(t, HOURLY, env, '2026-12-15T13:05:00Z'), { message: 'stats: DIGEST_TO is not set, so no mail was sent' });
    assert.deepEqual(alerts(env), []);
  }
  for (const c of consoles) assert.equal(c.mock.callCount(), 0);
});

test('sendMail in DEV logs the mail and sends nothing, with or without DIGEST_TO', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  for (const DIGEST_TO of ['me@example.com', undefined]) {
    const env = worker([], { DEV: '1', DIGEST_TO });
    await sendMail(env, { subject: 'a subject', text: 'the text', html: '<p>the text</p>' });
    assert.equal(env.mails.length, 0);
  }
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), Array(2).fill(['stats: DEV mode, not sending:\na subject\n\nthe text']));
});
