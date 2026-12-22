/** The dashboard's two sections: the AI literacy course, every path under
 *  COURSE_PREFIX, and the main website, everything else. Pure: the course's
 *  route labels and parts, and the aggregation of trail rows into the
 *  dashboard's figures, which reproduces the SQL definitions in queries.ts:
 *  uniques are distinct day|visitor pairs, buckets are date(ts + offset),
 *  page figures count page rows and download figures count doc rows. */
import type {
  Dashboard,
  ModuleRow,
  NameRow,
  PartRow,
  PathRow,
  Point,
  ReaderRow,
  Totals,
  TrailRow,
  Unit,
} from './types.ts';

/** Ends in a slash, so /courses/ai-literacy-old/ is not the course. The
 *  collector stores course routes as /courses/ai-literacy/#/route. Its own
 *  course test also takes the bare /courses/ai-literacy, which no stored row
 *  can carry: a course route needs the slash and a course download ends in
 *  .pdf. Here and in SQL that path would count as the main website. */
export const COURSE_PREFIX = '/courses/ai-literacy/';

export function isCourse(path: string): boolean {
  return path.startsWith(COURSE_PREFIX);
}

/** The course's modules in order and their section counts. Hardcoded beside
 *  the labels below; both change only when the course does. A section past a
 *  module's count belongs to no module: it goes to the Other part, so a
 *  forged route cannot widen the module table. */
export const MODULES: readonly { name: string; sections: number }[] = [
  { name: 'Context', sections: 8 },
  { name: 'Evidence', sections: 8 },
  { name: 'Mechanism', sections: 11 },
  { name: 'Application', sections: 10 },
];

/** Module and section numbers of one or two digits, as the collector
 *  accepts them. */
const MODULE_ROUTE = /^#\/module\/(\d{1,2})(?:\/section\/(\d{1,2}))?$/;
const SERIES_ROUTE = /^#\/(needs-analysis|evaluation|build)(?:\/([a-z0-9-]+))?$/;

const PAGES = new Map([
  ['pre-assessment', 'Pre-assessment'],
  ['post-assessment', 'Post-assessment'],
  ['thank-you', 'Completion page'],
  ['dashboard', 'Dashboard'],
  ['refresher', 'Refresher'],
]);
const SERIES = new Map([
  ['needs-analysis', 'Needs analysis'],
  ['evaluation', 'Evaluation'],
  ['build', 'Build'],
]);
const WORDS = new Map([['raci', 'RACI']]);

const route = (path: string): string => path.slice(COURSE_PREFIX.length);

/** A readable label for a course path: "Module 3 · Mechanism", "Module 3,
 *  section 4", "Build: RACI". Anything unrecognized is the path after the
 *  prefix, as stored. The caller escapes it. */
export function courseLabel(path: string): string {
  const r = route(path);
  if (r === '' || r === '#/') return 'Landing page';
  const m = MODULE_ROUTE.exec(r);
  if (m) {
    const n = Number(m[1]);
    if (m[2] !== undefined) return `Module ${n}, section ${Number(m[2])}`;
    const name = MODULES[n - 1]?.name;
    return name ? `Module ${n} · ${name}` : `Module ${n}`;
  }
  const page = r.startsWith('#/') ? PAGES.get(r.slice(2)) : undefined;
  if (page) return page;
  const s = SERIES_ROUTE.exec(r);
  const group = s ? SERIES.get(s[1] ?? '') : undefined;
  if (s && group) {
    if (!s[2]) return group;
    return `${group}: ${s[2]
      .split('-')
      .map((w) => WORDS.get(w) ?? w)
      .join(' ')}`;
  }
  return r;
}

/** A course path as its label, any other path as stored. */
export function pathLabel(path: string): string {
  return isCourse(path) ? courseLabel(path) : path;
}

// --- the lists the dashboard and the weekly mail both show ---

export const COURSE_NAME = 'AI literacy course';

/** The label of a page a visitor opened. */
export const pageLabel = (path: string): string => (path === '/' ? 'Homepage' : pathLabel(path));

/** Countries or sources, the most visitors who read on first. */
export const readersFirst = (rows: readonly ReaderRow[]): ReaderRow[] =>
  [...rows].sort((a, b) => b.engaged - a.engaged || b.uniques - a.uniques);

/** What readers opened: the main website's pages and the course as one row,
 *  whose path is COURSE_PREFIX. */
export function pagesRead(d: Pick<Dashboard, 'site' | 'course'>): PathRow[] {
  const { uniques, views } = d.course.page;
  const course = views ? [{ path: COURSE_PREFIX, uniques, views }] : [];
  return [...d.site.pages, ...course].sort((a, b) => b.uniques - a.uniques);
}

/** Every document downloaded, from either section. */
export const allDocs = (d: Pick<Dashboard, 'site' | 'course'>): PathRow[] =>
  [...d.site.docs, ...d.course.docs].sort((a, b) => b.views - a.views || b.uniques - a.uniques);

/** The parts of the course in course order, named as the course names them. */
export const PARTS: readonly { key: string; label: string; group: 'course' | 'decision' }[] = [
  { key: 'landing', label: 'Landing page', group: 'course' },
  { key: 'pre-assessment', label: 'Pre-assessment', group: 'course' },
  ...MODULES.map((m, i) => ({ key: `module/${i + 1}`, label: `Module ${i + 1} · ${m.name}`, group: 'course' as const })),
  { key: 'post-assessment', label: 'Post-assessment', group: 'course' },
  { key: 'thank-you', label: 'Completion page', group: 'course' },
  { key: 'dashboard', label: 'Dashboard', group: 'course' },
  { key: 'refresher', label: 'Refresher', group: 'course' },
  { key: 'needs-analysis', label: 'The needs analysis', group: 'decision' },
  { key: 'evaluation', label: 'The evaluation framework', group: 'decision' },
  { key: 'build', label: 'Behind the build', group: 'decision' },
];

/** The key of the part a course path belongs to, or "other". A module
 *  includes its sections; each decision-maker series includes its subpages. */
export function coursePart(path: string): string {
  const r = route(path);
  if (r === '' || r === '#/') return 'landing';
  const m = MODULE_ROUTE.exec(r);
  if (m) {
    const n = Number(m[1]);
    const mod = n >= 1 ? MODULES[n - 1] : undefined;
    if (!mod) return 'other';
    if (m[2] === undefined) return `module/${n}`;
    const section = Number(m[2]);
    return section >= 1 && section <= mod.sections ? `module/${n}` : 'other';
  }
  if (r.startsWith('#/') && PAGES.has(r.slice(2))) return r.slice(2);
  const s = SERIES_ROUTE.exec(r);
  return s?.[1] ?? 'other';
}

/** The bucket a row falls in: YYYY-MM-DDTHH, YYYY-MM-DD, or YYYY-MM in the
 *  display zone, the day as date(ts + offset) gives it in SQL. */
export function bucketOf(ts: number, unit: Unit, offsetSec: number): string {
  const iso = new Date((ts + offsetSec) * 1000).toISOString();
  return iso.slice(0, unit === 'hour' ? 13 : unit === 'month' ? 7 : 10);
}

interface Tally {
  views: number;
  ids: Set<string>;
}

const tallyIn = (map: Map<string, Tally>, key: string): Tally => {
  let t = map.get(key);
  if (!t) {
    t = { views: 0, ids: new Set() };
    map.set(key, t);
  }
  return t;
};

const count = (t: Tally, id: string): void => {
  t.views += 1;
  t.ids.add(id);
};

const totals = (t: Tally | undefined): Totals => ({ views: t?.views ?? 0, uniques: t?.ids.size ?? 0 });

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A page row from before the window on the same UTC day. It sets its
 *  visitor-day's entry referrer and counts nowhere. */
export type EntrySeed = Pick<TrailRow, 'day' | 'visitor' | 'ts' | 'kind' | 'path' | 'referrer'>;

/** Time order. A tie within a second puts a page before a download, then a
 *  row with a referrer first: a visit's first report is the one that
 *  carries it. Rows that still tie keep the order they arrive in, which is
 *  the order they were stored. */
const inOrder = (a: EntrySeed, b: EntrySeed): number =>
  a.ts - b.ts ||
  (a.kind === 'page' ? 0 : 1) - (b.kind === 'page' ? 0 : 1) ||
  (b.referrer ? 1 : 0) - (a.referrer ? 1 : 0);

/** Most visitors first, then most views, then by key so ties hold still. */
function ranked(map: Map<string, Tally>): [string, Totals][] {
  return [...map]
    .map(([k, t]): [string, Totals] => [k, totals(t)])
    .sort((a, b) => b[1].uniques - a[1].uniques || b[1].views - a[1].views || byKey(a[0], b[0]));
}

/** Figures for one section, before the prior period and all time are added. */
export interface SectionCore {
  page: Totals;
  doc: Totals;
  series: Point[];
  pages: PathRow[];
  referrers: NameRow[];
  docs: PathRow[];
  /** Display-zone day of the section's first page row. */
  firstDay: string | null;
}

export interface Aggregate {
  firstDay: string | null;
  total: { page: Totals; doc: Totals; series: Point[] };
  site: Pick<SectionCore, 'pages' | 'docs'>;
  course: SectionCore & { parts: PartRow[]; modules: ModuleRow[] };
  both: number;
  engaged: number;
  sources: ReaderRow[];
  countries: ReaderRow[];
  browsers: ReaderRow[];
  /** The rows in time order, for groupVisitors. */
  sorted: TrailRow[];
  /** Each visitor-day's entry referrer, as `sources` counts it: keyed
   *  day|visitor, '' for direct. */
  entries: ReadonlyMap<string, string>;
}

const pathRows = (map: Map<string, Tally>): PathRow[] => ranked(map).map(([path, t]) => ({ path, ...t }));

/** Downloads rank by count. */
const docRows = (map: Map<string, Tally>): PathRow[] =>
  pathRows(map).sort((a, b) => b.views - a.views || b.uniques - a.uniques || byKey(a.path, b.path));

class Section {
  page: Tally = { views: 0, ids: new Set() };
  doc: Tally = { views: 0, ids: new Set() };
  series = new Map<string, Tally>();
  pages = new Map<string, Tally>();
  referrers = new Map<string, Tally>();
  docs = new Map<string, Tally>();
  /** Each visitor-day's entry referrer in this section, '' for direct,
   *  from its first page in the section, before the window included. */
  entry = new Map<string, string>();
  firstDay: string | null = null;

  core(labels: string[]): SectionCore {
    return {
      page: totals(this.page),
      doc: totals(this.doc),
      series: labels.map((label) => ({ label, ...totals(this.series.get(label)) })),
      pages: pathRows(this.pages),
      referrers: ranked(this.referrers).map(([name, t]) => ({ name, ...t })),
      docs: docRows(this.docs),
      firstDay: this.firstDay,
    };
  }
}

/** How many of `ids` are in `engaged`. */
function engagedIn(ids: ReadonlySet<string>, engaged: ReadonlySet<string>): number {
  let n = 0;
  for (const id of ids) if (engaged.has(id)) n += 1;
  return n;
}

function audienceRows(map: Map<string, Tally>, engaged: ReadonlySet<string>): ReaderRow[] {
  return [...map]
    .map(([name, a]) => ({ name, views: a.views, uniques: a.ids.size, engaged: engagedIn(a.ids, engaged) }))
    .sort((a, b) => b.uniques - a.uniques || b.views - a.views || byKey(a.name, b.name));
}

/** Every dashboard figure from the trail rows of one period: page and doc
 *  rows, crawlers already left out, in any order. `labelsFor` returns the
 *  chart's buckets given the display-zone day of the first page row.
 *  `seeds` are page rows from the same UTC day before the window opens, in
 *  any order: a visitor-day that started there keeps its entry referrer. */
export function aggregate(
  rows: readonly TrailRow[],
  unit: Unit,
  offsetSec: number,
  labelsFor: (firstDay: string | null) => string[],
  seeds: readonly EntrySeed[] = [],
): Aggregate {
  // of the main website, only the pages and documents are shown
  const site = { pages: new Map<string, Tally>(), docs: new Map<string, Tally>() };
  const course = new Section();
  const all = new Section();
  const parts = new Map<string, Tally>();
  const cells = new Map<string, Set<string>>();
  const read = new Map<string, number>();
  const engaged = new Set<string>();
  const countries = new Map<string, Tally>();
  const browsers = new Map<string, Tally>();

  for (const r of [...seeds].sort(inOrder)) {
    if (r.kind !== 'page') continue;
    const id = `${r.day}|${r.visitor}`;
    for (const s of isCourse(r.path) ? [course, all] : [all]) if (!s.entry.has(id)) s.entry.set(id, r.referrer ?? '');
  }

  const sorted = [...rows].sort(inOrder);
  for (const r of sorted) {
    const id = `${r.day}|${r.visitor}`;
    const inCourse = isCourse(r.path);
    const paths = inCourse ? course : site;
    const sections = inCourse ? [course, all] : [all];
    if (r.kind === 'doc') {
      for (const s of sections) count(s.doc, id);
      count(tallyIn(paths.docs, r.path), id);
      continue;
    }
    if (r.kind !== 'page') continue;
    const label = bucketOf(r.ts, unit, offsetSec);
    const day = unit === 'day' ? label : bucketOf(r.ts, 'day', offsetSec);
    for (const s of sections) {
      count(s.page, id);
      count(tallyIn(s.series, label), id);
      if (s.firstDay === null || day < s.firstDay) s.firstDay = day;
    }
    count(tallyIn(paths.pages, r.path), id);
    // Later pages arrive with no referrer: the collector stores a same-site
    // referrer as none, and the course reports one with a visit's first route
    // only. Each visitor-day counts under the referrer of its first page in
    // the course, and on the site, so one visit never splits into Direct.
    for (const s of sections) {
      let ref = s.entry.get(id);
      if (ref === undefined) {
        ref = r.referrer ?? '';
        s.entry.set(id, ref);
      }
      count(tallyIn(s.referrers, ref), id);
    }
    if (r.path !== '/') engaged.add(id);
    read.set(id, (read.get(id) ?? 0) | (inCourse ? 2 : 1));
    count(tallyIn(countries, r.country ?? ''), id);
    count(tallyIn(browsers, r.browser), id);
    if (!inCourse) continue;
    const part = coursePart(r.path);
    count(tallyIn(parts, part), id);
    const m = MODULE_ROUTE.exec(route(r.path));
    if (part !== 'other' && m?.[2] !== undefined) {
      const key = `${Number(m[1])}|${Number(m[2])}`;
      let ids = cells.get(key);
      if (!ids) {
        ids = new Set();
        cells.set(key, ids);
      }
      ids.add(id);
    }
  }

  const labels = labelsFor(all.firstDay);
  const courseCore = course.core(labels);
  const totalCore = all.core(labels);
  const partRows: PartRow[] = PARTS.map((p) => ({ ...p, ...totals(parts.get(p.key)) }));
  const other = parts.get('other');
  if (other) partRows.push({ key: 'other', label: 'Other', group: 'other', ...totals(other) });
  const modules: ModuleRow[] = MODULES.map((m, i) => ({
    module: i + 1,
    name: m.name,
    cells: Array.from({ length: m.sections }, (_, s) => cells.get(`${i + 1}|${s + 1}`)?.size ?? 0),
  }));

  return {
    firstDay: all.firstDay,
    total: {
      page: totalCore.page,
      doc: totalCore.doc,
      series: totalCore.series,
    },
    site: { pages: pathRows(site.pages), docs: docRows(site.docs) },
    course: { ...courseCore, parts: partRows, modules },
    both: [...read.values()].filter((v) => v === 3).length,
    engaged: engaged.size,
    sources: ranked(all.referrers).map(([name, t]) => ({ name, ...t, engaged: engagedIn(all.referrers.get(name)?.ids ?? new Set(), engaged) })),
    countries: audienceRows(countries, engaged),
    browsers: audienceRows(browsers, engaged),
    sorted,
    entries: all.entry,
  };
}
