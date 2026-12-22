import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteOldViews, loadDashboard, loadHour, markAlerted, markCrawlers, periodFor, RETENTION_DAYS, SEED_LIMIT, TRAIL_LIMIT } from '../src/queries.ts';
import { sqliteDb } from './sqlite.mjs';

/** A D1 stand-in that records each statement and its arguments, and answers
 *  with one row per statement keyed by the columns the SQL names. A statement
 *  run alone records that it ran. */
function fakeDb() {
  const stmts = [];
  return {
    stmts,
    prepare(sql) {
      return {
        bind(...args) {
          const st = { sql, args };
          stmts.push(st);
          return {
            ...st,
            async run() {
              st.ran = true;
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
    async batch(list) {
      return list.map(({ sql }) => {
        if (sql.includes('courseFirstDay')) {
          return {
            results: [
              { views: 100, uniques: 70, firstDay: '2026-09-08', courseViews: 40, courseUniques: 25, mainUniques: 50, courseFirstDay: '2026-11-03', mainFirstDay: '2026-09-08' },
            ],
          };
        }
        if (sql.includes('crawler = 1')) return { results: [{ views: 9, uniques: 2 }] };
        if (sql.includes('courseViews')) return { results: [{ views: 30, uniques: 20, courseViews: 10, courseUniques: 6, mainUniques: 15 }] };
        return { results: [] };
      });
    },
  };
}

const TODAY = '2026-12-15';
const NOW = Date.parse('2026-12-15T13:04:00Z') / 1000;

for (const offset of [0, 8 * 3600]) {
  for (const range of ['24h', '7', '30', '90', 'all']) {
    test(`loadDashboard ${range}, offset ${offset}: numbered placeholders match the arguments`, async () => {
      const db = fakeDb();
      const { cur, prev } = periodFor(range, TODAY, NOW, offset);
      const unit = range === '24h' ? 'hour' : range === 'all' ? 'month' : 'day';
      const d = await loadDashboard(db, cur, prev, unit, TODAY, offset, 'UTC');
      for (const { sql, args } of db.stmts) {
        assert.doesNotMatch(sql, /\?(?!\d)/, `bare ? in ${sql}`);
        const used = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]));
        const highest = used.length ? Math.max(...used) : 0;
        assert.equal(highest, args.length, sql);
        assert.equal(new Set(used).size, highest, `a placeholder is skipped in ${sql}`);
      }
      const names = db.stmts.map((s) => s.sql);
      const allTime = names.find((s) => s.includes('courseFirstDay'));
      if (range === 'all') {
        // the trail covers all time, so neither the all-time nor the prior statement runs
        assert.equal(allTime, undefined);
        assert.equal(d.total.prev, null);
      } else {
        for (const col of ['courseViews', 'courseUniques', 'mainUniques', 'courseFirstDay', 'mainFirstDay']) {
          assert.match(allTime, new RegExp(`AS ${col}\\b`), col);
        }
        assert.deepEqual(d.course.allTime, { views: 40, uniques: 25, firstDay: '2026-11-03' });
        assert.deepEqual(d.site.allTime, { views: 60, uniques: 50, firstDay: '2026-09-08' });
        assert.deepEqual(d.course.prev, { views: 10, uniques: 6 });
        assert.deepEqual(d.site.prev, { views: 20, uniques: 15 });
        assert.deepEqual(d.total.prev, { views: 30, uniques: 20 });
      }
      assert.deepEqual(d.crawl, { views: 9, uniques: 2 });
    });
  }
}

/** The rows sorted by the statement's ORDER BY terms. Rows that every term
 *  leaves tied come back newest id first, as SQLite returned them for
 *  `ts DESC` alone; the ids are dropped, since no statement selects them. */
function ordered(sql, rows) {
  const by = / ORDER BY (.+?)(?: LIMIT \d+)?$/.exec(sql)?.[1];
  if (!by) return rows.map(({ id, ...r }) => r);
  const terms = by.split(', ').map((t) => t.split(' '));
  return [...rows]
    .sort((a, b) => b.id - a.id)
    .sort((a, b) => {
      for (const [col, dir] of terms) {
        const d = a[col] - b[col];
        if (d) return dir === 'DESC' ? -d : d;
      }
      return 0;
    })
    .map(({ id, ...r }) => r);
}

/** A D1 stand-in holding view rows, numbered from id 1 in insertion order:
 *  the trail and the seed statements answer with the stored rows inside
 *  their ts bounds. */
function viewsDb(rows) {
  const views = rows.map((r, i) => ({ id: i + 1, ...r }));
  const stmts = [];
  return {
    stmts,
    prepare(sql) {
      return {
        bind(...args) {
          const st = { sql, args };
          stmts.push(st);
          return st;
        },
      };
    },
    async batch(list) {
      return list.map(({ sql, args }) => {
        const [lo, hi] = args;
        const inside = (r) => (lo === undefined || r.ts >= lo) && (hi === undefined || r.ts < hi);
        if (sql.includes("kind IN ('page', 'doc')")) return { results: ordered(sql, views.filter(inside)) };
        if (/^SELECT day, visitor, ts, kind, path, referrer FROM/.test(sql)) return { results: ordered(sql, views.filter((r) => r.kind === 'page' && inside(r))) };
        return { results: [] };
      });
    },
  };
}

const seedSql = (db) => db.stmts.find((s) => /^SELECT day, visitor, ts, kind, path, referrer FROM/.test(s.sql));

test('loadDashboard: a visitor-day that straddles the window keeps its entry referrer', async () => {
  const at = (iso) => Date.parse(iso) / 1000;
  const view = (day, visitor, iso, path, referrer = null) => ({ day, visitor, ts: at(iso), kind: 'page', path, referrer, browser: 'Chrome', country: 'SG' });
  const C = '/courses/ai-literacy/';
  const views = [
    // the UTC day before: another visitor-day, never read for the window
    view('2026-12-07', 'a', '2026-12-07T23:00:00Z', '/', 'x.com'),
    view('2026-12-08', 'a', '2026-12-08T15:56:23Z', C, 'linkedin.com'),
    view('2026-12-08', 'a', '2026-12-08T16:02:00Z', `${C}#/module/1`),
    view('2026-12-08', 'a', '2026-12-08T16:31:00Z', `${C}#/module/1/section/2`),
    view('2026-12-08', 'b', '2026-12-08T09:00:00Z', '/', 'google.com'),
    view('2026-12-08', 'b', '2026-12-08T17:00:00Z', '/writing/'),
    view('2026-12-08', 'c', '2026-12-08T15:50:00Z', '/'),
    view('2026-12-08', 'c', '2026-12-08T17:30:00Z', '/writing/', 'google.com'),
  ];
  const offset = 8 * 3600;
  const { cur, prev } = periodFor('7', TODAY, NOW, offset);
  const db = viewsDb(views);
  const d = await loadDashboard(db, cur, prev, 'day', TODAY, offset, 'Singapore');
  // the window opens at Singapore midnight, 16:00 UTC; the seeds cover the hours before it that UTC day
  assert.deepEqual(seedSql(db).args, [at('2026-12-08T00:00:00Z'), at('2026-12-08T16:00:00Z')]);
  assert.deepEqual(d.course.referrers, [{ name: 'linkedin.com', views: 2, uniques: 1 }]);
  assert.deepEqual(d.site.referrers, [{ name: '', views: 1, uniques: 1 }, { name: 'google.com', views: 1, uniques: 1 }]);
  // the visitor list names the sources that Came from does
  assert.deepEqual(d.sources.map((s) => s.name).sort(), ['', 'google.com', 'linkedin.com']);
  assert.deepEqual(d.visitors.map((v) => [v.steps[0].path, v.referrer]), [['/writing/', null], ['/writing/', 'google.com'], [`${C}#/module/1`, 'linkedin.com']]);
  // only the rows inside the window count
  assert.deepEqual(d.total.page, { views: 4, uniques: 3 });
  assert.deepEqual(d.course.pages.map((p) => p.path), [`${C}#/module/1`, `${C}#/module/1/section/2`]);
});

test('loadDashboard reads seeds only when the window opens after a UTC midnight', async () => {
  const runs = [
    ['7', 0, false],
    ['30', 0, false],
    ['all', 0, false],
    ['all', 8 * 3600, false],
    ['7', 8 * 3600, true],
    ['90', 8 * 3600, true],
    ['24h', 0, true],
    ['24h', 8 * 3600, true],
  ];
  for (const [range, offset, seeded] of runs) {
    const db = viewsDb([]);
    const { cur, prev } = periodFor(range, TODAY, NOW, offset);
    const unit = range === '24h' ? 'hour' : range === 'all' ? 'month' : 'day';
    await loadDashboard(db, cur, prev, unit, TODAY, offset, 'UTC');
    const seed = seedSql(db);
    assert.equal(Boolean(seed), seeded, `${range} at offset ${offset}`);
    if (seed) {
      const [from, to] = seed.args;
      assert.equal(from % 86400, 0);
      assert.ok(to > from && to - from < 86400, `${range} at offset ${offset}`);
    }
  }
});

test('loadDashboard reads at most SEED_LIMIT seeds, the newest, and warns when the cap is reached', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  // Singapore midnight is 16:00 UTC, so the window opens there and the seeds end
  const lo = Date.parse('2026-12-08T16:00:00Z');
  const seeds = Array.from({ length: SEED_LIMIT }, (_, i) => ({ at: new Date(lo - 2000 - i * 1000).toISOString(), visitor: `v${i}` }));
  const db = sqliteDb([
    { at: new Date(lo - 1000).toISOString(), path: '/', referrer: 'linkedin.com' },
    { at: new Date(lo + 1000).toISOString(), path: '/writing/' },
    ...seeds,
  ]);
  const offset = 8 * 3600;
  const { cur, prev } = periodFor('7', TODAY, NOW, offset);
  const d = await loadDashboard(db, cur, prev, 'day', TODAY, offset, 'Singapore');
  assert.equal(Math.max(...db.read), SEED_LIMIT);
  assert.deepEqual(d.sources, [{ name: 'linkedin.com', views: 1, uniques: 1, engaged: 1 }]);
  // one seed under the cap logs nothing
  await loadDashboard(sqliteDb(seeds.slice(1)), cur, prev, 'day', TODAY, offset, 'Singapore');
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments[0]), [`stats: the period opens after ${SEED_LIMIT} or more entry seeds; only the newest ${SEED_LIMIT} are read`]);
});

test('loadDashboard reads at most TRAIL_LIMIT trail rows, newest first, and warns and flags when the cap is reached', async () => {
  const at = Date.parse('2026-12-15T00:00:00Z') / 1000;
  const row = (i) => ({ day: '2026-12-15', visitor: `v${i % 500}`, ts: at + (i % 80000), kind: 'page', path: '/', referrer: null, browser: 'Chrome', country: 'SG' });
  const { cur, prev } = periodFor('7', TODAY, NOW, 0);
  const saved = console.warn;
  for (const [n, warned] of [[TRAIL_LIMIT - 1, false], [TRAIL_LIMIT, true]]) {
    const lines = [];
    console.warn = (...args) => lines.push(args.join(' '));
    try {
      const db = viewsDb(Array.from({ length: n }, (_, i) => row(i)));
      const d = await loadDashboard(db, cur, prev, 'day', TODAY, 0, 'UTC');
      const trail = db.stmts.find((s) => s.sql.includes("kind IN ('page', 'doc')"));
      assert.match(trail.sql, new RegExp(` ORDER BY ts DESC, id ASC LIMIT ${TRAIL_LIMIT}$`));
      assert.equal(d.total.page.views, n);
      assert.equal(d.capped, warned);
    } finally {
      console.warn = saved;
    }
    assert.deepEqual(lines, warned ? [`stats: the period holds ${TRAIL_LIMIT} or more trail rows; only the newest ${TRAIL_LIMIT} are counted`] : []);
  }
});

test('loadDashboard keeps two same-second page views from one visitor in the order they were stored', async () => {
  const ts = Date.parse('2026-12-14T09:00:00Z') / 1000;
  const view = (path, referrer) => ({ day: '2026-12-14', visitor: 'a', ts, kind: 'page', path, referrer, browser: 'Chrome', country: 'SG' });
  const { cur, prev } = periodFor('7', TODAY, NOW, 0);
  const d = await loadDashboard(viewsDb([view('/a/', 'google.com'), view('/b/', 'bing.com')]), cur, prev, 'day', TODAY, 0, 'UTC');
  assert.deepEqual(d.visitors.map((v) => [v.referrer, v.steps.map((s) => s.path)]), [['google.com', ['/a/', '/b/']]]);
  assert.deepEqual(d.site.referrers, [{ name: 'google.com', views: 2, uniques: 1 }]);
});

test('loadDashboard counts a document once per visitor, path, and UTC day, so repeats push no view out', async () => {
  const doc = (visitor, at, path = '/resume.pdf', extra = {}) => ({ visitor, at, path, kind: 'doc', ...extra });
  const db = sqliteDb([
    { visitor: 'a', at: '2026-12-14T09:00:00Z', path: '/resume/' },
    ...Array.from({ length: TRAIL_LIMIT }, (_, i) => doc('a', new Date(Date.parse('2026-12-14T09:01:00Z') + i * 100).toISOString())),
    doc('a', '2026-12-14T09:02:00Z', '/docs/other.pdf'),
    { visitor: 'a', at: '2026-12-15T09:00:00Z', path: '/' },
    doc('a', '2026-12-15T09:01:00Z'),
    // a marked download does not stand in for a later one
    doc('b', '2026-12-14T08:00:00Z', '/resume.pdf', { crawler: 1 }),
    { visitor: 'b', at: '2026-12-14T08:30:00Z', path: '/' },
    doc('b', '2026-12-14T08:31:00Z'),
    doc('b', '2026-12-14T08:32:00Z'),
  ]);
  const { cur, prev } = periodFor('7', TODAY, NOW, 0);
  const d = await loadDashboard(db, cur, prev, 'day', TODAY, 0, 'UTC');
  assert.equal(d.capped, false);
  assert.deepEqual(d.total.page, { views: 3, uniques: 3 });
  assert.deepEqual(d.site.docs, [
    { path: '/resume.pdf', views: 3, uniques: 3 },
    { path: '/docs/other.pdf', views: 1, uniques: 1 },
  ]);
  // the first download of the day is the one shown
  assert.deepEqual(
    d.visitors.map((v) => v.steps.map((s) => `${new Date(s.ts * 1000).toISOString().slice(5, 16)} ${s.path}`)),
    [
      ['12-15T09:00 /', '12-15T09:01 /resume.pdf'],
      ['12-14T09:00 /resume/', '12-14T09:01 /resume.pdf', '12-14T09:02 /docs/other.pdf'],
      ['12-14T08:30 /', '12-14T08:31 /resume.pdf'],
    ],
  );
});

test('loadDashboard counts a repeated document in a window that opens between its rows', async () => {
  // Singapore midnight is 16:00 UTC
  const db = sqliteDb([
    { at: '2026-12-08T15:40:00Z', path: '/resume/' },
    ...['15:50', '16:10', '16:20'].map((time) => ({ at: `2026-12-08T${time}:00Z`, path: '/resume.pdf', kind: 'doc' })),
  ]);
  const offset = 8 * 3600;
  const { cur, prev } = periodFor('7', TODAY, NOW, offset);
  const d = await loadDashboard(db, cur, prev, 'day', TODAY, offset, 'Singapore');
  assert.deepEqual(d.total.doc, { views: 1, uniques: 1 });
});

test('deleteOldViews runs one delete of the view rows older than 400 days', async () => {
  const db = fakeDb();
  await deleteOldViews(db, NOW);
  assert.equal(RETENTION_DAYS, 400);
  assert.deepEqual(db.stmts, [{ sql: 'DELETE FROM views WHERE ts < ?1', args: [NOW - 400 * 86400], ran: true }]);
});

/** The visitor and path of each row markCrawlers marked, in stored order. */
const marked = (db) => db.sql.prepare('SELECT visitor, path FROM views WHERE crawler = 1 ORDER BY id').all().map((r) => `${r.visitor} ${r.path}`);

test('markCrawlers marks every page and download of a visitor-day with three page views within three seconds', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-15T13:05:00Z') });
  const view = (visitor, time, path, kind = 'page') => ({ visitor, at: `2026-12-15T${time}Z`, path, kind });
  const db = sqliteDb([
    view('fast', '09:00:00', '/projects/'),
    view('fast', '12:00:00', '/'),
    view('fast', '12:00:01', '/about/'),
    view('fast', '12:00:03', '/writing/'),
    // newer than the ten minutes a download without a page view has
    view('fast', '13:04:00', '/resume.pdf', 'doc'),
    view('fast', '12:31:00', '/feed.xml', 'feed'),
    // one second slower, and three rows of which one is a download
    view('slow', '12:00:00', '/'),
    view('slow', '12:00:01', '/about/'),
    view('slow', '12:00:04', '/writing/'),
    view('mixed', '12:00:00', '/'),
    view('mixed', '12:00:01', '/resume/'),
    view('mixed', '12:00:02', '/resume.pdf', 'doc'),
    // four views in two seconds, two on each side of midnight UTC
    { visitor: 'split', at: '2026-12-14T23:59:58Z', path: '/' },
    { visitor: 'split', at: '2026-12-14T23:59:59Z', path: '/about/' },
    view('split', '00:00:00', '/'),
    view('split', '00:00:00', '/about/'),
  ]);
  await markCrawlers(db, NOW - 86400);
  assert.deepEqual(marked(db), ['fast /projects/', 'fast /', 'fast /about/', 'fast /writing/', 'fast /resume.pdf']);
});

test('markCrawlers marks a download only once ten minutes pass with no page view that day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-15T13:05:00Z') });
  const doc = (visitor, time) => ({ visitor, at: `2026-12-15T${time}Z`, path: '/resume.pdf', kind: 'doc' });
  const db = sqliteDb([
    doc('reader', '12:00:00'),
    { visitor: 'reader', at: '2026-12-15T12:40:00Z', path: '/resume/' },
    doc('fetcher', '12:54:59'),
    doc('recent', '12:55:00'),
    // yesterday's page view does not vouch for today's download
    { visitor: 'returning', at: '2026-12-14T12:00:00Z', path: '/' },
    doc('returning', '12:00:00'),
    // before the UTC day the run starts from
    { visitor: 'old', at: '2026-12-13T23:59:59Z', path: '/resume.pdf', kind: 'doc' },
  ]);
  await markCrawlers(db, NOW - 86400);
  assert.deepEqual(marked(db), ['fetcher /resume.pdf', 'returning /resume.pdf']);
});

test('loadHour counts the hour by path against the seven days before it, crawlers and downloads left out', async () => {
  const start = Date.parse('2026-12-15T12:00:00Z') / 1000;
  const at = (ts) => new Date(ts * 1000).toISOString();
  const db = sqliteDb([
    { at: at(start), visitor: 'a', path: '/a/', referrer: 'x.com' },
    { at: at(start + 60), visitor: 'b', path: '/a/', referrer: 'google.com' },
    { at: at(start + 120), visitor: 'c', path: '/a/', referrer: 'x.com' },
    { at: at(start + 3599), visitor: 'a', path: '/a/' },
    { at: at(start + 5), visitor: 'd', path: '/b/' },
    { at: at(start + 5), visitor: 'e', path: '/a/', referrer: 'bot.example', crawler: 1 },
    { at: at(start + 5), visitor: 'a', path: '/resume.pdf', kind: 'doc' },
    { at: at(start + 3600), visitor: 'f', path: '/a/' },
    // 84 views in the 168 hours before, the first at the edge of them
    ...Array.from({ length: 84 }, (_, i) => ({ at: at(start - 7 * 86400 + i * 7200), visitor: `w${i}`, path: '/a/' })),
    { at: at(start - 7 * 86400 - 1), visitor: 'g', path: '/a/' },
    { at: at(start - 60), visitor: 'e', path: '/a/', crawler: 1 },
  ]);
  await markAlerted(db, ['/a/', '/b/'], 100);
  await markAlerted(db, ['/b/'], 200);
  await markAlerted(db, [], 300);
  const { stats, lastAlerts } = await loadHour(db, start, start + 3600);
  assert.deepEqual(stats.sort((a, b) => b.views - a.views), [
    { path: '/a/', views: 4, uniques: 3, baseline: 0.5, referrers: [{ name: 'x.com', views: 2 }, { name: 'google.com', views: 1 }] },
    { path: '/b/', views: 1, uniques: 1, baseline: 0, referrers: [] },
  ]);
  assert.deepEqual([...lastAlerts], [['/a/', 100], ['/b/', 200]]);
});

test('loadHour reads the top five referrers of each path and no more', async () => {
  const start = Date.parse('2026-12-15T12:00:00Z') / 1000;
  // r0 sends nine views and r1 eight, down to one each from r8 on
  const from = (path, n) =>
    Array.from({ length: n }, (_, i) => Array.from({ length: Math.max(1, 9 - i) }, () => ({ at: '2026-12-15T12:00:00Z', path, referrer: `r${i}.example` }))).flat();
  const db = sqliteDb([...from('/a/', 50), ...from('/b/', 3)]);
  const { stats } = await loadHour(db, start, start + 3600);
  assert.deepEqual(
    stats.map((s) => [s.path, s.referrers.map((r) => `${r.name} ${r.views}`)]),
    [
      ['/a/', ['r0.example 9', 'r1.example 8', 'r2.example 7', 'r3.example 6', 'r4.example 5']],
      ['/b/', ['r0.example 9', 'r1.example 8', 'r2.example 7']],
    ],
  );
  assert.equal(Math.max(...db.read), 8);
});
