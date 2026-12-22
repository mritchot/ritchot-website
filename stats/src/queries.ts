import { aggregate, COURSE_PREFIX, type EntrySeed } from './sections.ts';
import type { Dashboard, HourStat, TrailRow, Period, RangeKey, Totals, Unit } from './types.ts';
import { addDays, dayInZone, dayStartTs, days, groupVisitors, hours, months, utcDay } from './util.ts';

/** Visitor-days the dashboard lists, newest first. */
export const VISITOR_LIMIT = 100;

/** The most trail rows one load reads, newest first. Normal traffic stays
 *  far below it. A period that reaches it logs a warning, its oldest rows
 *  are left out of every figure, and the dashboard and digest say so. */
export const TRAIL_LIMIT = 50_000;

/** The most entry seeds one load reads, newest first. The Worker holds them
 *  beside the trail, so the limit is lower. A load that reaches it logs a
 *  warning, and a visitor-day whose first page is left out counts under the
 *  referrer of its next one. */
export const SEED_LIMIT = 10_000;

export function periodFor(
  range: RangeKey,
  today: string,
  nowSec: number,
  offsetSec: number,
): { cur: Period; prev: Period | null } {
  if (range === 'all') return { cur: { since: null, until: null }, prev: null };
  if (range === '24h') {
    // The current display-zone hour and the 23 before it, against the 24
    // hours before that.
    const end = Math.floor((nowSec + offsetSec) / 3600) * 3600 - offsetSec + 3600;
    const start = end - 86400;
    const day = (ts: number): string => dayInZone(new Date(ts * 1000), offsetSec);
    return {
      cur: { since: day(start), until: addDays(today, 1), start, end },
      prev: { since: day(start - 86400), until: day(start), start: start - 86400, end: start },
    };
  }
  const n = Number(range);
  const since = addDays(today, -(n - 1));
  const until = addDays(today, 1);
  return { cur: { since, until }, prev: { since: addDays(since, -n), until: since } };
}

/** Three page views from one visitor within this many seconds mark a
 *  crawler: no reader clicks that fast. Checked within each stored UTC day,
 *  since the visitor hash rotates daily. */
export const BURST_SEC = 3;

/** Page and document rows not marked by markCrawlers. */
const HUMAN = 'crawler = 0';

type Arg = string | number;

/** Day windows become timestamp windows in the display zone, so the
 *  (kind, ts) index serves every zone the same way. */
function bounds(p: Period, offset: number): [number | null, number | null] {
  return [
    p.start ?? (p.since ? dayStartTs(p.since, offset) : null),
    p.end ?? (p.until ? dayStartTs(p.until, offset) : null),
  ];
}

/** `cond` and the window of `p` as ts bounds, numbered from ?`n`. */
function within(p: Period, offset: number, cond: string, n: number): { where: string; args: number[] } {
  const [lo, hi] = bounds(p, offset);
  const parts = [cond];
  const args: number[] = [];
  if (lo !== null) {
    parts.push(`ts >= ?${n + args.length}`);
    args.push(lo);
  }
  if (hi !== null) {
    parts.push(`ts < ?${n + args.length}`);
    args.push(hi);
  }
  return { where: parts.join(' AND '), args };
}

/** The course test, bound to ?1 (the prefix length) and ?2 (the prefix): a
 *  plain compare, so no LIKE wildcard or case folding applies. */
const IN_COURSE = 'substr(path, 1, ?1) = ?2';
const SPLIT =
  `SUM(${IN_COURSE}) AS courseViews, ` +
  `COUNT(DISTINCT CASE WHEN ${IN_COURSE} THEN day || visitor END) AS courseUniques, ` +
  `COUNT(DISTINCT CASE WHEN ${IN_COURSE} THEN NULL ELSE day || visitor END) AS mainUniques`;

interface RawSplit {
  views: number;
  uniques: number;
  courseViews: number | null;
  courseUniques: number;
  mainUniques: number;
}

/** Everything the dashboard shows. The trail rows, at most TRAIL_LIMIT of
 *  them, carry every figure for the period, aggregated in the Worker by
 *  sections.ts; SQL adds only what lies outside the period: all-time and
 *  prior-period totals per section, the crawler rows, and the entry seeds.
 *  The weekly digest reads the same figures. */
export async function loadDashboard(
  db: D1Database,
  cur: Period,
  prev: Period | null,
  unit: Unit,
  today: string,
  offsetSec: number,
  zoneLabel: string,
): Promise<Dashboard> {
  const offset = Math.trunc(offsetSec);
  // For all time the trail covers every row, so the all-time statement is
  // skipped and its figures come from the trail.
  const allRange = cur.since === null && cur.until === null && cur.start === undefined && cur.end === undefined;
  const course: [number, string] = [COURSE_PREFIX.length, COURSE_PREFIX];
  const human = "kind = 'page' AND crawler = 0";

  const names: string[] = [];
  const stmts: D1PreparedStatement[] = [];
  const add = (name: string, sql: string, args: Arg[]): void => {
    names.push(name);
    stmts.push(db.prepare(sql).bind(...args));
  };
  // The cap bounds what the Worker holds. Its ORDER BY makes the sorter read
  // every row twice; sections.ts sorts again in time order. id puts
  // same-second rows in the order they were stored, the order the index
  // gives without a sort, which sections.ts's stable sort keeps.
  // A document counts once per visitor, path, and UTC day, by its first row
  // in the window. The collector stores no repeats, but older rows hold some.
  const trail = within(cur, offset, "kind IN ('page', 'doc') AND crawler = 0", 1);
  const docs = within(cur, offset, "kind = 'doc' AND crawler = 0", 1);
  add(
    'trail',
    `SELECT day, visitor, ts, kind, path, referrer, browser, country FROM views WHERE ${trail.where} ` +
      `AND (kind = 'page' OR id IN (SELECT MIN(id) FROM views WHERE ${docs.where} GROUP BY day, visitor, path)) ` +
      `ORDER BY ts DESC, id ASC LIMIT ${TRAIL_LIMIT}`,
    trail.args,
  );
  // A window that opens after a UTC midnight (local days, the last 24
  // hours) cuts through visitor-days. Their earlier pages that UTC day give
  // each one its entry referrer and count nowhere: at most one day of rows.
  const [lo, hi] = bounds(cur, offset);
  if (lo !== null && lo % 86400 !== 0) {
    add(
      'seeds',
      `SELECT day, visitor, ts, kind, path, referrer FROM views WHERE ${human} AND ts >= ?1 AND ts < ?2 ORDER BY ts DESC, id ASC LIMIT ${SEED_LIMIT}`,
      [dayStartTs(utcDay(new Date(lo * 1000)), 0), lo],
    );
  }
  if (!allRange) {
    add(
      'allTime',
      `SELECT COUNT(*) AS views, COUNT(DISTINCT day || visitor) AS uniques, MIN(date(ts + ?3, 'unixepoch')) AS firstDay, ${SPLIT}, ` +
        `MIN(CASE WHEN ${IN_COURSE} THEN date(ts + ?3, 'unixepoch') END) AS courseFirstDay, ` +
        `MIN(CASE WHEN ${IN_COURSE} THEN NULL ELSE date(ts + ?3, 'unixepoch') END) AS mainFirstDay ` +
        `FROM views WHERE ${human}`,
      [...course, offset],
    );
  }
  const crawl = within(cur, offset, "kind = 'page' AND crawler = 1", 1);
  add('crawl', `SELECT COUNT(*) AS views, COUNT(DISTINCT day || visitor) AS uniques FROM views WHERE ${crawl.where}`, crawl.args);
  if (prev) {
    const p = within(prev, offset, human, 3);
    add('pagePrev', `SELECT COUNT(*) AS views, COUNT(DISTINCT day || visitor) AS uniques, ${SPLIT} FROM views WHERE ${p.where}`, [
      ...course,
      ...p.args,
    ]);
  }

  const results = await db.batch(stmts);
  const rows = <T>(name: string): T[] => (results[names.indexOf(name)]?.results ?? []) as T[];
  const at = rows<RawSplit & { firstDay: string | null; courseFirstDay: string | null; mainFirstDay: string | null }>('allTime')[0];
  const trailRows = rows<TrailRow>('trail');
  const capped = trailRows.length >= TRAIL_LIMIT;
  if (capped) {
    console.warn(`stats: the period holds ${TRAIL_LIMIT} or more trail rows; only the newest ${TRAIL_LIMIT} are counted`);
  }
  const seedRows = rows<EntrySeed>('seeds');
  if (seedRows.length >= SEED_LIMIT) {
    console.warn(`stats: the period opens after ${SEED_LIMIT} or more entry seeds; only the newest ${SEED_LIMIT} are read`);
  }
  const agg = aggregate(
    trailRows,
    unit,
    offset,
    (first) =>
      unit === 'hour'
        ? hours(lo ?? 0, hi ?? 0, offset)
        : unit === 'day'
          ? days(cur.since ?? addDays(today, -29), cur.until ?? addDays(today, 1))
          : months(((allRange ? first : at?.firstDay) ?? today).slice(0, 7), today.slice(0, 7)),
    seedRows,
  );

  const split = (r: RawSplit | undefined): { total: Totals; site: Totals; course: Totals } => {
    const views = r?.views ?? 0;
    const courseViews = r?.courseViews ?? 0;
    return {
      total: { views, uniques: r?.uniques ?? 0 },
      site: { views: views - courseViews, uniques: r?.mainUniques ?? 0 },
      course: { views: courseViews, uniques: r?.courseUniques ?? 0 },
    };
  };
  const p = prev ? split(rows<RawSplit>('pagePrev')[0]) : null;
  const a = split(at);
  const allTime = allRange
    ? {
        total: { ...agg.total.page, firstDay: agg.firstDay },
        site: { ...agg.site.page, firstDay: agg.site.firstDay },
        course: { ...agg.course.page, firstDay: agg.course.firstDay },
      }
    : {
        total: { ...a.total, firstDay: at?.firstDay ?? null },
        site: { ...a.site, firstDay: at?.mainFirstDay ?? null },
        course: { ...a.course, firstDay: at?.courseFirstDay ?? null },
      };

  return {
    period: cur,
    unit,
    total: { ...agg.total, prev: p?.total ?? null, allTime: allTime.total },
    site: { ...agg.site, prev: p?.site ?? null, allTime: allTime.site },
    course: { ...agg.course, prev: p?.course ?? null, allTime: allTime.course },
    both: agg.both,
    engaged: agg.engaged,
    sources: agg.sources,
    countries: agg.countries,
    browsers: agg.browsers,
    crawl: rows<Totals>('crawl')[0] ?? { views: 0, uniques: 0 },
    zoneLabel,
    offsetSec: offset,
    visitors: groupVisitors(agg.sorted, VISITOR_LIMIT, agg.entries),
    capped,
  };
}

/** Per-path views in [start, end) with each path's trailing 7-day hourly
 *  mean, its top five referrers in the hour, and the alert cooldown table.
 *  Crawler visitor-days are left out of all three, as on the dashboard. */
export async function loadHour(
  db: D1Database,
  start: number,
  end: number,
): Promise<{ stats: HourStat[]; lastAlerts: Map<string, number> }> {
  const week = 7 * 86400;
  const page = `kind = 'page' AND ${HUMAN} AND ts >= ? AND ts < ?`;
  const [hour, base, refs, alerts] = await db.batch([
    db
      .prepare(
        `SELECT path, COUNT(*) AS views, COUNT(DISTINCT visitor) AS uniques FROM views WHERE ${page} GROUP BY path`,
      )
      .bind(start, end),
    db
      .prepare(`SELECT path, COUNT(*) AS views FROM views WHERE ${page} GROUP BY path`)
      .bind(start - week, start),
    db
      .prepare(
        `SELECT path, name, views FROM (SELECT path, referrer AS name, COUNT(*) AS views, ` +
          `ROW_NUMBER() OVER (PARTITION BY path ORDER BY COUNT(*) DESC, referrer) AS n ` +
          `FROM views WHERE ${page} AND referrer IS NOT NULL GROUP BY path, referrer) WHERE n <= 5 ORDER BY path, n`,
      )
      .bind(start, end),
    db.prepare('SELECT path, last_ts FROM alerts'),
  ]);
  const baseline = new Map(
    ((base?.results ?? []) as { path: string; views: number }[]).map((r) => [r.path, r.views / 168]),
  );
  const refsBy = new Map<string, { name: string; views: number }[]>();
  for (const r of (refs?.results ?? []) as { path: string; name: string; views: number }[]) {
    const list = refsBy.get(r.path) ?? [];
    list.push({ name: r.name, views: r.views });
    refsBy.set(r.path, list);
  }
  const stats = ((hour?.results ?? []) as { path: string; views: number; uniques: number }[]).map((r) => ({
    ...r,
    baseline: baseline.get(r.path) ?? 0,
    referrers: refsBy.get(r.path) ?? [],
  }));
  const lastAlerts = new Map(
    ((alerts?.results ?? []) as { path: string; last_ts: number }[]).map((r) => [r.path, r.last_ts]),
  );
  return { stats, lastAlerts };
}

/** Marks the page and document rows of every crawler visitor-day from the
 *  UTC day containing `sinceTs` onward, and every document download older
 *  than ten minutes whose visitor-day has no counted page view: a reader
 *  opens a page before a document, so a download without one is a fetcher.
 *  The crons call it before they read, so the hour just ended is always
 *  marked; the dashboard sees new crawlers within the hour. */
export async function markCrawlers(db: D1Database, sinceTs: number): Promise<void> {
  const since = dayStartTs(utcDay(new Date(sinceTs * 1000)), 0);
  const settled = Math.floor(Date.now() / 1000) - 600;
  await db.batch([
    db
      .prepare(
        `UPDATE views SET crawler = 1 WHERE kind IN ('page', 'doc') AND crawler = 0 AND ts >= ?1 AND day || '|' || visitor IN (` +
          `SELECT day || '|' || visitor FROM (SELECT day, visitor, ts - LAG(ts, 2) OVER (PARTITION BY day, visitor ORDER BY ts) AS gap ` +
          `FROM views WHERE kind = 'page' AND ts >= ?1) WHERE gap <= ${BURST_SEC})`,
      )
      .bind(since),
    db
      .prepare(
        `UPDATE views SET crawler = 1 WHERE kind = 'doc' AND crawler = 0 AND ts >= ?1 AND ts < ?2 AND day || '|' || visitor NOT IN (` +
          `SELECT day || '|' || visitor FROM views WHERE kind = 'page' AND crawler = 0 AND ts >= ?1)`,
      )
      .bind(since, settled),
  ]);
}

export async function markAlerted(db: D1Database, paths: string[], ts: number): Promise<void> {
  if (!paths.length) return;
  await db.batch(
    paths.map((p) =>
      db
        .prepare('INSERT INTO alerts (path, last_ts) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET last_ts = excluded.last_ts')
        .bind(p, ts),
    ),
  );
}

/** Days a view row is kept. */
export const RETENTION_DAYS = 400;

/** Deletes every view row older than RETENTION_DAYS before `nowSec`. No
 *  index leads with ts, so the weekly run reads the whole table once. */
export async function deleteOldViews(db: D1Database, nowSec: number): Promise<void> {
  await db
    .prepare('DELETE FROM views WHERE ts < ?1')
    .bind(nowSec - RETENTION_DAYS * 86400)
    .run();
}
