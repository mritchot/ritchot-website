import { BURST_SEC, TRAIL_LIMIT } from './queries.ts';
import { allDocs, COURSE_NAME, COURSE_PREFIX, pageLabel, pagesRead, pathLabel, readersFirst } from './sections.ts';
import type {
  Dashboard,
  ModuleRow,
  NameRow,
  Newsletter,
  PartRow,
  PathRow,
  Point,
  RangeKey,
  ReaderRow,
  Totals,
  Unit,
  VisitorDay,
} from './types.ts';
import { addDays, clean, countryName, dayInZone, days, delta, esc, fmt, hhmmInZone, hostHtml, longDate, nameHtml, pctOf, perDay, shortDate } from './util.ts';

export type Tz = 'utc' | 'local';

const r1 = (n: number): string => (Math.round(n * 10) / 10).toString();

const EMPTY = '<p class="empty">Nothing in this range.</p>';

/** Shown, on the dashboard and in the digest, when the period reached the
 *  trail cap. */
export const CAPPED = `Figures count only the newest ${fmt(TRAIL_LIMIT)} views and downloads in this period.`;

/** When the figures were read, on the dashboard and in the digest. */
export const asOfLine = (now: Date, offsetSec: number): string =>
  `As of ${shortDate(dayInZone(now, offsetSec))}, ${hhmmInZone(now, offsetSec)}`;

/** How visitors are counted, on the dashboard and in the digest, one
 *  paragraph each. */
export const countingNotes = (d: Pick<Dashboard, 'unit' | 'offsetSec'>): string[] => [
  'A view counts once per visitor, page, and day, after the reader scrolls, taps, types, or moves the pointer. ' +
    'A download counts once per visitor, document, and day, when the same visitor viewed a page that day.',
  ...(d.unit === 'hour'
    ? []
    : [
        'Due to the way the stats implementation works, someone who reads on three days counts three times.' +
          (d.offsetSec
            ? ` In local time a visitor-day can fall on two local days and then counts on both, so the per-${d.unit} figures can add up to more than the total.`
            : ''),
      ]),
  'A visitor-day is one browser on one UTC day.',
  `A visitor-day with three page views within ${BURST_SEC} seconds is considered a crawler, and its views and downloads are left out.`,
];

/** Rows in each ranked table; the rest fold into a disclosure, or are
 *  counted in a mail. Also the pages a spike mail lists. */
export const TOP = 10;

/** Visitor-days listed before the rest of the latest VISITOR_LIMIT fold. */
export const VISITORS_SHOWN = 8;
/** Pages a visitor's row names before the rest fold. */
export const PAGES_SHOWN = 4;

const LADDER = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/** The smallest step of the ladder, times a power of ten, at or above `v`:
 *  a peak of 249 tops out at 250, so the chart's upper half is not empty. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = LADDER.find((s) => v / p <= s + 1e-9) ?? 10;
  return Number((f * p).toPrecision(12));
}

/** Bars counted back from the last that carry an x label. */
function labelStep(unit: Unit, n: number): number {
  if (unit === 'hour') return 6;
  if (unit === 'month') return n <= 12 ? 1 : 3;
  return n <= 7 ? 1 : n <= 31 ? 7 : 14;
}

interface ChartOpts {
  /** Prefix for the ids of the chart's <title> and <desc>. */
  id: string;
  title: string;
  desc: string;
  /** Color of the bars. */
  tone?: 'ink' | 'ai';
  /** The last bucket is still running (today, this hour, this month): it is
   *  drawn with a light fill and an outline. */
  partial?: boolean;
}

/** The widest a bar gets, in viewBox units: about 2.5rem in the 34rem text
 *  column, so two monthly bars do not read as blocks. */
const BAR_MAX = 57;

/** "today", "this hour" or "this month": the bucket still running. */
const current = (unit: Unit): string => (unit === 'hour' ? 'this hour' : unit === 'day' ? 'today' : 'this month');

/** Server-rendered bar chart of visitors per bucket. The SVG holds only grid lines and bars and
 *  stretches to its box, so it reads at any width; axis labels are HTML
 *  beside it, one x label slot per bar so each sits under its bar. Every
 *  bar carries a <title> for hover, and the per-day table below the chart
 *  gives the same figures to touch screens and screen readers. Nothing here
 *  needs script or inline style. */
export function barChart(points: readonly Point[], unit: Unit, opts: ChartOpts): string {
  const W = 720;
  const H = 100;
  const n = Math.max(points.length, 1);
  const max = niceMax(Math.max(1, ...points.map((p) => p.uniques)));
  const slot = W / n;
  const bw = Math.max(1, Math.min(slot * 0.7, BAR_MAX));
  const y = (v: number): number => H - (v / max) * H;
  let out = `<title id="${opts.id}-title">${esc(opts.title)}</title><desc id="${opts.id}-desc">${esc(opts.desc)}</desc>`;
  for (const t of [0, 0.5, 1]) {
    const yy = r1(H - t * H);
    out += `<line class="grid" x1="0" x2="${W}" y1="${yy}" y2="${yy}"/>`;
  }
  points.forEach((p, i) => {
    const x = i * slot + (slot - bw) / 2;
    const partial = opts.partial && i === points.length - 1;
    out += `<g><title>${esc(`${longDate(p.label)}: ${fmt(p.uniques)} visitors, ${fmt(p.views)} views`)}</title>`;
    if (p.uniques > 0) {
      out += `<rect class="${partial ? 'u partial' : 'u'}" x="${r1(x)}" y="${r1(y(p.uniques))}" width="${r1(bw)}" height="${r1(H - y(p.uniques))}"/>`;
    }
    out += '</g>';
  });

  const step = labelStep(unit, points.length);
  const xLabels = points
    .map((p, i) => {
      const back = points.length - 1 - i;
      if (back % step) return '<span></span>';
      // 7 and 90 days: every other label drops on a phone
      const alt = unit === 'day' && step !== 7 && (back / step) % 2 === 1 ? ' class="alt"' : '';
      return `<span${alt}>${esc(shortDate(p.label))}</span>`;
    })
    .join('');
  const tone = opts.tone === 'ai' ? ' ai' : '';
  // counts are whole: the half line keeps its label only when it is whole
  const mid = Number.isInteger(max / 2) ? fmt(max / 2) : '';
  return (
    `<div class="chart${tone}">` +
    `<div class="y" aria-hidden="true"><span>${fmt(max)}</span><span>${mid}</span><span>0</span></div>` +
    `<svg class="bars" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-labelledby="${opts.id}-title" aria-describedby="${opts.id}-desc">${out}</svg>` +
    // labels 14 days apart drop their alternates on wider phones too (stats.css)
    `<div class="x"${step === 14 ? ' data-step="14"' : ''} aria-hidden="true">${xLabels}</div>` +
    `</div>`
  );
}

type Col<T> = readonly [head: string, value: (p: T) => number];

/** The chart's figures as a collapsed table, newest first: the only way to
 *  read a single bar on a touch screen, and the chart's text equivalent.
 *  The newest bucket may still be running; the chart's legend says so. */
export function perDayTable<T extends Point>(points: readonly T[], unit: Unit, cols: readonly Col<T>[]): string {
  const head = unit === 'hour' ? 'Hour' : unit === 'day' ? 'Day' : 'Month';
  const rows = [...points]
    .reverse()
    .map(
      (p) =>
        `<tr><th scope="row" class="name">${esc(longDate(p.label))}</th>` +
        `${cols.map(([, f]) => `<td class="n">${fmt(f(p))}</td>`).join('')}</tr>`,
    )
    .join('');
  return (
    `<details class="per-day"><summary class="label">Per ${unit}</summary><table><thead><tr><th>${head}</th>` +
    `${cols.map(([h]) => `<th class="n">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></details>`
  );
}

const rowBar = (n: number, max: number): string =>
  `<svg class="bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect width="${r1(
    max ? (n / max) * 100 : 0,
  )}" height="6"/></svg>`;

interface Row {
  /** HTML, already escaped. */
  name: string;
  /** Text, escaped here. */
  cells: string[];
  bar: number;
}

/** Rows a disclosure lists at most: the rest of a ranked table or a
 *  visitor-day's steps. Referrer hosts come from what the beacon posts, so
 *  their number has no other bound. */
const REST_CAP = 200;

/** A line counting the rows beyond REST_CAP, if any. */
const overLine = (n: number): string => (n > REST_CAP ? `<p class="over label">and ${fmt(n - REST_CAP)} more</p>` : '');

interface TableOpts {
  /** Rows shown before the rest fold; Infinity folds nothing. */
  top?: number;
  /** Summary of the disclosure: the rest after `top`, or with `top` 0 the
   *  whole table. Given the full row count. */
  more?: (n: number) => string;
  cls?: string;
}

/** A ranked table with a 6px bar on the figure each row names in `bar`.
 *  Past `top` rows the rest continue in a disclosure, on the same bar
 *  scale, up to REST_CAP rows and a line counting any beyond. */
function rankTable(head: string[], rows: Row[], o: TableOpts = {}): string {
  if (!rows.length) return EMPTY;
  // reduce, not a spread: a spread of every row can pass V8's argument limit
  const max = rows.reduce((m, r) => Math.max(m, r.bar), 1);
  const cls = o.cls ? ` class="${o.cls}"` : '';
  const thead = `<thead><tr>${head
    .map((h, i) => `<th scope="col"${i > 0 ? ' class="n"' : ''}>${esc(h)}</th>`)
    .join('')}<td class="bar" aria-hidden="true"></td></tr></thead>`;
  const body = (rs: Row[]): string =>
    rs
      .map(
        (r) =>
          `<tr><th scope="row" class="name">${r.name}</th>${r.cells.map((c) => `<td class="n">${esc(c)}</td>`).join('')}` +
          `<td class="bar">${rowBar(r.bar, max)}</td></tr>`,
      )
      .join('');
  const top = o.top ?? TOP;
  const table = (rs: Row[], cont = false): string =>
    `<table${cont ? ` class="${o.cls ? `${o.cls} ` : ''}cont"` : cls}>${thead}<tbody>${body(rs)}</tbody></table>`;
  const folded = (rs: Row[], cont: boolean): string => table(rs.slice(0, REST_CAP), cont) + overLine(rs.length);
  if (top === 0) return `<details class="rest"><summary class="label">${esc(o.more?.(rows.length) ?? '')}</summary>${folded(rows, false)}</details>`;
  const rest = rows.slice(top);
  return (
    table(rows.slice(0, top)) +
    (rest.length && o.more
      ? `<details class="rest"><summary class="label">${esc(o.more(rows.length))}</summary>${folded(rest, true)}</details>`
      : '')
  );
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${fmt(n)} ${n === 1 ? one : many}`;

type NoteItem = readonly [term: string, detail: string];

/** Figures for the note column: a term and its figures, one per line. The
 *  detail is HTML, already escaped. */
function note(items: readonly NoteItem[]): string {
  if (!items.length) return '';
  return `<dl class="note label">${items.map(([t, d]) => `<div><dt>${esc(t)}</dt><dd>${d}</dd></div>`).join('')}</dl>`;
}

const lines = (...parts: string[]): string => parts.map((p) => `<span>${esc(p)}</span>`).join('');

/** Counts for the note column, one per line. */
const noteLines = (...parts: string[]): string => (parts.length ? `<p class="note label">${lines(...parts)}</p>` : '');

/** One row of a section: primary content in the text column, figures in the
 *  note column from L, after the content below it. */
const block = (body: string, aside = ''): string => `<div class="blk span"><div class="body">${body}</div>${aside}</div>`;

const sub = (title: string): string => `<h3 class="label">${esc(title)}</h3>`;

/** A legend entry: swatch and name kept on one line. */
const legendKey = (cls: string, name: string): string => `<span class="key"><i class="sw ${cls}"></i>${esc(name)}</span>`;

/** A figure: label, numeral, detail line. `k` and `d` are HTML, already
 *  escaped. */
const fig = (k: string, n: string, d: string): string =>
  `<div class="fig"><p class="k label">${k}</p><p class="n">${n}</p><p class="d label">${d}</p></div>`;

/** A phrase that never breaks inside. */
const nw = (t: string): string => `<span class="nw">${esc(t)}</span>`;

interface Ctx {
  unit: Unit;
  today: string;
  site: string;
  /** First day of the period, or null for all time. */
  since: string | null;
  /** Span of the period in a chart description: "Nov 16 to Dec 15". */
  span: string;
}

/** The change against the prior period, or nothing without one. */
const change = (cur: number, prev: number | undefined): string[] =>
  prev === undefined ? [] : [`${esc(delta(cur, prev))} ${nw('vs prior period')}`];

/** The visitors figure, with the per-day average and the change against the
 *  prior period. */
function visitorsFig(page: Totals, prev: Totals | null, firstDay: string | null, c: Ctx): string {
  // The visitor hash rotates daily, so over more than a day the total is
  // each day's visitors added together; the Counting section says so.
  if (c.unit === 'hour') return fig('Visitors', fmt(page.uniques), change(page.uniques, prev?.uniques).join(''));
  // The average runs from the later of the period's start and the section's
  // first day, so a section that began inside the period is not divided by
  // days it did not exist.
  const from = c.since && !(firstDay && firstDay > c.since) ? c.since : (firstDay ?? c.today);
  const dayCount = days(from, addDays(c.today, 1)).length;
  // a no-break space keeps each dot with the text before it, so a wrapped
  // line never starts with one
  return fig(
    'Total visitors',
    fmt(page.uniques),
    [nw(`${perDay(page.uniques, dayCount)} per day`), ...change(page.uniques, prev?.uniques)].join('&nbsp;· '),
  );
}

const viewsFig = (page: Totals, prev: Totals | null): string => fig('Views', fmt(page.views), change(page.views, prev?.views).join(''));

const figs = (...items: string[]): string => `<div class="figs">${items.join('')}</div>`;

/** The newsletter's figures: who gets it now, whatever the range, then who
 *  joined and left in the period. */
const newsletterFigs = (n: Newsletter | null): string[] =>
  n
    ? [
        fig('Newsletter subscribers', fmt(n.active), ['active now', ...(n.unconfirmed ? [nw(`${fmt(n.unconfirmed)} unconfirmed`)] : [])].join('&nbsp;· ')),
        fig('New subscribers', fmt(n.joined), change(n.joined, n.prev?.joined).join('')),
        fig('Subscribers lost', fmt(n.left), change(n.left, n.prev?.left).join('')),
      ]
    : [fig('Newsletter subscribers', '–', 'no answer from Buttondown')];

/** How the newsletter is counted, for the Counting section. */
const newsletterNote = (n: Newsletter | null, offsetSec: number): string =>
  'Newsletter figures come from Buttondown when the page loads. Active subscribers are the readers who get the newsletter now. ' +
  'A subscriber is new on confirming the address, and lost on unsubscribing or when Buttondown stops sending to it.' +
  (n?.since ? ` New and lost subscribers count from ${shortDate(dayInZone(new Date(n.since * 1000), offsetSec))}.` : '');

function peak(points: readonly Point[], unit: Unit): string {
  let best: Point | null = null;
  for (const p of points) if (p.uniques > (best?.uniques ?? 0)) best = p;
  if (!best) return 'No views in this range.';
  const when = unit === 'day' ? `on ${shortDate(best.label)}` : unit === 'hour' ? `at ${longDate(best.label)}` : `in ${longDate(best.label)}`;
  return `Peak ${plural(best.uniques, 'visitor')} ${when}.`;
}

const visitorWord = (unit: Unit): string => (unit === 'hour' ? 'visitors' : 'total visitors');

/** Whether a stored path is a path on the site: one leading slash, not
 *  two, and no backslash. The collector stores no other kind, and the
 *  dashboard and the digest link no other kind, so a link built from the
 *  site and the path always opens the site. */
export const sitePath = (path: string): boolean => /^\/(?!\/)[^\\]*$/.test(path);

// labels break after a slash, and referrer hosts after a dot too, as in the
// digest; any other stored path shows its label without a link
const linkTo = (site: string, path: string, label: string): string =>
  sitePath(path) ? `<a href="https://${esc(site)}${esc(clean(path))}">${nameHtml(label)}</a>` : nameHtml(label);

const pathRows = (rows: PathRow[], site: string, label: (p: string) => string): Row[] =>
  rows.map((p) => ({ name: linkTo(site, p.path, label(p.path)), cells: [fmt(p.uniques), fmt(p.views)], bar: p.uniques }));

const sourceHtml = (name: string): string => (name ? hostHtml(name) : '<em>Direct or unknown</em>');

const refRows = (rows: NameRow[]): Row[] =>
  rows.map((p) => ({ name: sourceHtml(p.name), cells: [fmt(p.uniques), fmt(p.views)], bar: p.uniques }));

const readerRows = (rows: readonly ReaderRow[], name: (n: string) => string): Row[] =>
  readersFirst(rows).map((p) => ({ name: name(p.name), cells: [fmt(p.engaged), fmt(p.uniques)], bar: p.engaged }));

const docRows = (rows: PathRow[], site: string): Row[] =>
  rows.map((p) => ({ name: linkTo(site, p.path, p.path), cells: [fmt(p.uniques), fmt(p.views)], bar: p.views }));

const tableNote = (n: number, one: string, many?: string): string => (n ? noteLines(plural(n, one, many)) : '');

/** The course parts in course order, in two named row groups. */
function partsTable(parts: PartRow[]): string {
  if (!parts.some((p) => p.views)) return EMPTY;
  const max = Math.max(1, ...parts.map((p) => p.uniques));
  const row = (p: PartRow): string =>
    `<tr><th scope="row" class="name">${esc(p.label)}</th><td class="n">${fmt(p.uniques)}</td><td class="n">${fmt(
      p.views,
    )}</td><td class="bar">${rowBar(p.uniques, max)}</td></tr>`;
  const group = (g: PartRow['group'], title: string | null): string => {
    const rs = parts.filter((p) => p.group === g);
    if (!rs.length) return '';
    const head = title ? `<tr class="grp"><th scope="rowgroup" colspan="4">${esc(title)}</th></tr>` : '';
    return `<tbody>${head}${rs.map(row).join('')}</tbody>`;
  };
  return (
    `<table class="parts"><thead><tr><th scope="col">Part</th><th scope="col" class="n">Visitors</th><th scope="col" class="n">Views</th><td class="bar" aria-hidden="true"></td></tr></thead>` +
    `${group('course', 'Course')}${group('decision', 'For decision-makers')}${group('other', null)}</table>`
  );
}

/** The shade of a module's cell, 0 to 4, by share of the module's first
 *  section. A module nobody started at section 1 shades by its largest
 *  cell. */
export function heatStep(v: number, cells: number[]): number {
  if (!v) return 0;
  const s = v / (cells[0] || Math.max(1, ...cells));
  return s >= 0.75 ? 4 : s >= 0.5 ? 3 : s >= 0.25 ? 2 : 1;
}

/** Visitor-days per module section, each row shaded by share of its first
 *  section, so the falloff inside every module shows. A real table: the
 *  figures are their own text equivalent. */
function heatTable(modules: ModuleRow[]): string {
  if (!modules.some((m) => m.cells.some(Boolean))) return EMPTY;
  const cols = Math.max(...modules.map((m) => m.cells.length));
  const head = Array.from({ length: cols }, (_, i) => `<th scope="col" class="n">${i + 1}</th>`).join('');
  const body = modules
    .map((m) => {
      const cells = Array.from({ length: cols }, (_, i) => {
        const v = m.cells[i];
        return v === undefined ? '<td class="none"></td>' : `<td class="n h${heatStep(v, m.cells)}">${fmt(v)}</td>`;
      }).join('');
      return (
        `<tr><th scope="row"><span class="mword">Module </span><span class="mabbr" aria-hidden="true">M</span>${m.module}` +
        `<span class="mname"> · ${esc(m.name)}</span></th>${cells}</tr>`
      );
    })
    .join('');
  return (
    `<table class="heat"><thead><tr><th scope="col" rowspan="2" class="corner"><span class="mword">Module</span></th>` +
    `<th colspan="${cols}" class="secs">Section</th></tr><tr>${head}</tr></thead><tbody>${body}</tbody></table>` +
    `<p class="legend label">Visitor-days that opened each section, shaded by share of the module's first section: ` +
    `${legendKey('h1', 'under 25%')} ${legendKey('h2', '25%')} ${legendKey('h3', '50%')} ${legendKey('h4', '75% and up')}</p>`
  );
}

const section = (id: string, title: string, aside: string, body: string): string =>
  `<section id="${id}" class="sect span" aria-labelledby="${id}-h"><hr class="rule">` +
  `<div class="blk span"><h2 id="${id}-h">${esc(title)}</h2>${aside}</div>${body}</section>`;

/** A section's body behind one line that sums it up. */
const disclosed = (summary: string, body: string): string =>
  `<details class="more"><summary class="label">${esc(summary)}</summary><div class="regrid">${body}</div></details>`;

/** A visitors chart with its heading, legend and per-day table. */
const trend = (series: readonly Point[], chart: string, tone: 'ink' | 'ai', unit: Unit): string =>
  `<figure class="trend"><figcaption>${sub(`Visitors per ${unit}`)}</figcaption>${chart}` +
  `<p class="legend label">${legendKey(tone === 'ai' ? 'u ai' : 'u', 'visitors')} ${legendKey(`out ${tone}`, current(unit))}</p></figure>` +
  perDayTable(series, unit, [
    ['Visitors', (p) => p.uniques],
    ['Views', (p) => p.views],
  ]);

/** The course's own figures, behind a line with its visitors and views. */
function courseHtml(d: Dashboard, c: Ctx): string {
  const s = d.course;
  const name = COURSE_NAME;
  const chart = barChart(s.series, c.unit, {
    id: 'course-chart',
    title: `${name}: visitors per ${c.unit}`,
    desc: `${name}: visitors per ${c.unit}, ${c.span}. ${peak(s.series, c.unit)} ${fmt(s.page.uniques)} ${visitorWord(
      c.unit,
    )}, ${fmt(s.page.views)} views. The last bar is ${current(c.unit)}.`,
    tone: 'ink',
    partial: true,
  });
  const trendNote: NoteItem[] = [['Share of all views', esc(pctOf(s.page.views, d.total.page.views))]];
  if (d.unit !== 'month') {
    trendNote.push(['All time', lines(`${fmt(s.allTime.uniques)} ${visitorWord('day')}`, plural(s.allTime.views, 'view'))]);
  }
  trendNote.push(
    ['Counting since', esc(s.allTime.firstDay ? shortDate(s.allTime.firstDay) : 'No views yet')],
    ['Also read the main website that day', esc(`${fmt(d.both)} of ${plural(s.page.uniques, 'visitor-day')}`)],
  );
  // the unique count only when it says something the count does not
  const unique = s.doc.uniques !== s.doc.views ? nw(`${fmt(s.doc.uniques)} unique`) : '';
  const body =
    block(
      figs(visitorsFig(s.page, s.prev, s.allTime.firstDay, c), viewsFig(s.page, s.prev), fig('Downloads', fmt(s.doc.views), unique)) +
        trend(s.series, chart, 'ink', c.unit),
      note(trendNote),
    ) +
    block(`${sub('Course parts')}${partsTable(s.parts)}`) +
    block(`${sub('Module sections')}${heatTable(s.modules)}`) +
    // the folded list has no heading of its own; Course parts already says
    // when the range is empty
    (s.pages.length
      ? block(rankTable(['Route', 'Visitors', 'Views'], pathRows(s.pages, c.site, pathLabel), { top: 0, more: (n) => `All ${plural(n, 'route')}` }))
      : '') +
    block(
      `${sub('Referrers')}${rankTable(['Referrer', 'Visitors', 'Views'], refRows(s.referrers), { more: (n) => `All ${plural(n, 'referrer')}` })}`,
      tableNote(s.referrers.length, 'referrer'),
    );
  return section('course', name, noteLines(COURSE_PREFIX), disclosed(`${plural(s.page.uniques, 'visitor')}, ${plural(s.page.views, 'view')}`, body));
}

/** Each visitor-day as a ledger row: the entry time on its own line, the
 *  pages opened in order, and the country and source in the note column. A
 *  row with more steps than PAGES_SHOWN opens to them, at most REST_CAP. */
export function visitorList(visitors: VisitorDay[], site: string, offsetSec: number, multiDay: boolean): string {
  if (!visitors.length) return EMPTY;
  const at = (ts: number): string => {
    const d = new Date(ts * 1000);
    const hm = hhmmInZone(d, offsetSec);
    return multiDay ? `${shortDate(dayInZone(d, offsetSec))}, ${hm}` : hm;
  };
  const row = (v: VisitorDay): string => {
    const iso = new Date(v.first * 1000).toISOString().slice(0, 16);
    // the note column sets the source on its own line; inline it follows a dot
    const meta =
      `${esc(clean(countryName(v.country)))}<span class="v-sep"> · </span>` +
      `<span class="v-ref">${v.referrer ? esc(clean(v.referrer)) : 'Direct or unknown'}</span>`;
    const time = `<p class="v-rail label"><time datetime="${iso}Z">${esc(at(v.first))}</time></p>`;
    const done = (s: VisitorDay['steps'][number]): string => (s.kind === 'doc' ? 'downloaded ' : '');
    if (v.steps.length <= PAGES_SHOWN) {
      return (
        `<li class="vrow one span">${time}<p class="v-body">${v.steps.map((s) => `${done(s)}${linkTo(site, s.path, pageLabel(s.path))}`).join(', ')}</p>` +
        `<p class="v-note label">${meta}</p></li>`
      );
    }
    const steps = v.steps
      .slice(0, REST_CAP)
      .map(
        (s) =>
          `<li><time>${esc(hhmmInZone(new Date(s.ts * 1000), offsetSec))}</time> ` +
          `${done(s)}${linkTo(site, s.path, pageLabel(s.path))}</li>`,
      )
      .join('');
    // below 80.75em the meta rides in the summary, so it stays above the steps
    return (
      `<li class="vrow span">${time}<div class="v-body"><details class="visitor"><summary>` +
      `<span class="entry">${v.steps.slice(0, PAGES_SHOWN).map((s) => `${done(s)}${nameHtml(pageLabel(s.path))}`).join(', ')}</span> ` +
      `<span class="count label">and ${fmt(v.steps.length - PAGES_SHOWN)} more</span><span class="v-inline label">${meta}</span></summary>` +
      `<ol class="steps">${steps}</ol>${overLine(v.steps.length)}</details></div><p class="v-note label">${meta}</p></li>`
    );
  };
  const rest = visitors.slice(VISITORS_SHOWN);
  return (
    `<ol class="rows span">${visitors.slice(0, VISITORS_SHOWN).map(row).join('')}</ol>` +
    (rest.length
      ? `<details class="more"><summary class="label">${fmt(rest.length)} more</summary><ol class="rows regrid" start="${
          VISITORS_SHOWN + 1
        }">${rest.map(row).join('')}</ol></details>`
      : '')
  );
}

const href = (range: RangeKey, tz: Tz): string => `/?r=${range}&tz=${tz}`;

// the site's mark (Header.astro): M and R in Source Serif 4 Black sharing one
// stem, in font units with the baseline at y=0; the viewBox runs from cap
// height to the baseline, and the R's tail draws 14 units below it
const MARK =
  '<svg class="mark" viewBox="19 -652 1229 652" width="65" height="34" aria-hidden="true">' +
  '<path fill="currentColor" d="M19 0L19-70L107-76L107-578L35-583L35-652L335-652L464-243L490-348L587-652L891-652L891-583L821-579Q821-566 821-554Q820-504 820-455L820-198Q820-148 821-99Q821-86 821-74L893-70L893 0L546 0L546-70L617-75Q617-87 617-99L617-281L618-529L598-452L450 0L350 0L172-540L184-284L184-76L261-70L261 0ZM544 0L544-70L617-74Q617-87 617-100L617-552Q617-565 617-579L544-583L544-652L890-652Q1028-652 1099.5-611Q1171-570 1171-493Q1171-453 1145.5-420.5Q1120-388 1065-368.5Q1010-349 921-346L921-340Q987-339 1029.5-330.5Q1072-322 1097.5-303.5Q1123-285 1136-253.5Q1149-222 1156-174L1170-75L1248-68L1248 0Q1228 4 1209.5 7Q1191 10 1171 12Q1151 14 1124 14Q1047 14 1004-14.5Q961-43 953-111L942-208Q939-239 929.5-258Q920-277 904-286.5Q888-296 862-296L822-296L822-204Q822-152 823-102Q823-88 823-74L893-70L893 0ZM822-362L853-362Q895-362 920.5-375.5Q946-389 957-413.5Q968-438 968-472Q968-530 938.5-556.5Q909-583 854-583L823-583Q823-568 823-553Q822-502 822-451Z"></path></svg>';

const CONTENTS: readonly [string, string][] = [
  ['overview', 'Overview'],
  ['from', 'Where readers are'],
  ['read', 'What they read'],
  ['visitors', 'Latest visitors'],
  ['course', COURSE_NAME],
  ['more', 'Browsers and downloads'],
  ['counting', 'Counting'],
];

export function renderDashboard(
  d: Dashboard,
  range: RangeKey,
  site: string,
  today: string,
  tz: Tz,
  localLabel: string,
  nowSec: number,
  newsletter: Newsletter | null,
): string {
  const ranges: [RangeKey, string][] = [
    ['24h', '24 hours'],
    ['7', '7 days'],
    ['30', '30 days'],
    ['90', '90 days'],
    ['all', 'All time'],
  ];
  const nav = ranges
    .map(([k, l]) => `<li><a href="${href(k, tz)}"${k === range ? ' aria-current="page"' : ''}>${l}</a></li>`)
    .join('');
  const zones: [Tz, string][] = [
    ['local', localLabel],
    ['utc', 'UTC'],
  ];
  const zoneLinks = zones
    .map(([k, l]) => `<a href="${href(range, k)}"${k === tz ? ' aria-current="true"' : ''}>${esc(l)}</a>`)
    .join(' ');
  const zone = `<span>${d.unit === 'hour' ? 'Hours' : 'Days'} in</span> ${zoneLinks}`;

  const first = d.total.allTime.firstDay;
  const rangeLabel =
    d.unit === 'hour'
      ? 'Last 24 hours, by hour'
      : d.period.since
        ? `${range} days, ${shortDate(d.period.since)} to ${shortDate(today)}`
        : `All time${first ? `, since ${shortDate(first)}` : ''}`;
  const labels = d.total.series.map((p) => p.label);
  const ends = (a: string | undefined, b: string | undefined): string =>
    !a || !b ? 'no days' : a === b ? shortDate(a) : `${shortDate(a)} to ${shortDate(b)}`;
  const span =
    d.unit === 'hour'
      ? 'last 24 hours'
      : d.unit === 'day'
        ? ends(d.period.since ?? labels[0], today)
        : ends(labels[0], labels[labels.length - 1]);
  const c: Ctx = { unit: d.unit, today, site, since: d.period.since, span };
  const multiDay = d.unit !== 'hour';
  const contentsList = CONTENTS.map(([id, t]) => `<li><a href="#${id}">${esc(t)}</a></li>`).join('');

  // --- overview ---
  const t = d.total;
  const overviewChart = barChart(t.series, d.unit, {
    id: 'overview-chart',
    title: `Visitors per ${d.unit}`,
    desc: `Visitors per ${d.unit}, ${span}. ${peak(t.series, d.unit)} The last bar is ${current(d.unit)}.`,
    tone: 'ai',
    partial: true,
  });
  const overviewNote: NoteItem[] = [];
  if (d.unit !== 'month') {
    overviewNote.push([
      `All time${t.allTime.firstDay ? `, since ${shortDate(t.allTime.firstDay)}` : ''}`,
      lines(`${fmt(t.allTime.uniques)} ${visitorWord('day')}`, plural(t.allTime.views, 'view')),
    ]);
  }
  if (d.crawl.views) overviewNote.push(['Left out', `<a href="#counting">${esc(`${fmt(d.crawl.views)} crawler page views`)}</a>`]);
  const overview = section(
    'overview',
    'Overview',
    '',
    block(
      figs(
        visitorsFig(t.page, t.prev, t.allTime.firstDay, c),
        fig('Read past the homepage', fmt(d.engaged), nw(`${pctOf(d.engaged, t.page.uniques)} of visitors`)),
        viewsFig(t.page, t.prev),
        ...newsletterFigs(newsletter),
      ) + trend(t.series, overviewChart, 'ai', d.unit),
      note(overviewNote),
    ),
  );

  // --- where readers are ---
  const from = section(
    'from',
    'Where readers are',
    '',
    block(
      `${sub('Countries')}${rankTable(['Country', 'Read on', 'Visitors'], readerRows(d.countries, (n) => esc(clean(countryName(n || null)))), {
        more: (n) => `All ${plural(n, 'country', 'countries')}`,
      })}`,
    ) +
      block(
        `${sub('Came from')}${rankTable(['Source', 'Read on', 'Visitors'], readerRows(d.sources, sourceHtml), {
          more: (n) => `All ${plural(n, 'source')}`,
        })}`,
      ),
  );

  // --- what they read ---
  const pageRows = pagesRead(d).map((p) => ({
    name: p.path === COURSE_PREFIX ? `<a href="#course">${COURSE_NAME}</a>` : linkTo(site, p.path, pageLabel(p.path)),
    cells: [fmt(p.uniques), fmt(p.views)],
    bar: p.uniques,
  }));
  const read = section(
    'read',
    'What they read',
    '',
    block(rankTable(['Page', 'Visitors', 'Views'], pageRows, { more: (n) => `All ${plural(n, 'page')}` })),
  );

  // --- latest visitors ---
  const listed = d.visitors.length;
  const visitors = section(
    'visitors',
    'Latest visitors',
    listed ? noteLines(`Latest ${fmt(listed)}`, `of ${plural(t.page.uniques, 'visitor-day')}`) : '',
    visitorList(d.visitors, site, d.offsetSec, multiDay),
  );

  // --- browsers and downloads ---
  const more = section(
    'more',
    'Browsers and downloads',
    '',
    disclosed(
      `${plural(d.browsers.length, 'browser')}, ${plural(t.doc.views, 'download')}`,
      block(
        `${sub('Browsers')}${rankTable(
          ['Browser', 'Visitors', 'Share'],
          d.browsers.map((r) => ({ name: esc(clean(r.name)), cells: [fmt(r.uniques), pctOf(r.uniques, t.page.uniques)], bar: r.uniques })),
          { more: (n) => `All ${plural(n, 'browser')}` },
        )}`,
      ) +
        block(
          `${sub('Downloads')}${rankTable(['Document', 'Visitors', 'Downloads'], docRows(allDocs(d), site), {
            more: (n) => `All ${plural(n, 'document')}`,
          })}`,
        ),
    ),
  );

  // --- counting ---
  const counting = section(
    'counting',
    'Counting',
    '',
    disclosed(
      'How these figures are counted',
      block(
        `<div class="counting">${[...countingNotes(d), newsletterNote(newsletter, d.offsetSec)]
          .map((p) => `<p>${esc(p)}</p>`)
          .join('')}</div>`,
      ),
    ),
  );

  const now = new Date(nowSec * 1000);
  const asOf = asOfLine(now, d.offsetSec);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(site)} stats</title>
<script src="/theme.js"></script>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="robots" content="noindex, nofollow">
<link rel="preload" href="/fonts/source-serif-4-latin-var.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/css/tokens.css">
<link rel="stylesheet" href="/css/fonts.css">
<link rel="stylesheet" href="/css/stats.css">
<script src="/contents.js" defer></script>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header>
<div class="mast frame">
<a class="home" href="https://${esc(site)}/">${MARK}<span class="name">Michael Ritchot</span><span class="role">AI Lead</span></a>
<nav class="sections" aria-label="Range"><ul>${nav}</ul></nav>
</div>
</header>
<main id="main" class="leaf">
<div class="blk span head"><h1>Stats</h1>${noteLines(asOf, ...(d.capped ? [CAPPED] : []))}</div>
<div class="rail-area"><aside class="rail" aria-label="Range and contents">
<p class="range label">${esc(rangeLabel)}</p>
<p class="zone label">${zone}</p>
<nav class="contents" aria-label="Contents"><p class="label">Contents</p><ol class="spine">${contentsList}</ol></nav>
</aside></div>
<div class="intro">
<p class="label"><span class="range">${esc(rangeLabel)}</span> <span class="zone">${zone}</span></p>
<details class="toc-inline"><summary class="label">Contents</summary><nav aria-label="Contents"><ol>${contentsList}</ol></nav></details>
</div>
${overview}
${from}
${read}
${visitors}
${courseHtml(d, c)}
${more}
${counting}
</main>
<footer><div class="inner frame"><p><a href="https://${esc(site)}/">${esc(site)}</a></p><div class="end"><p class="rights">© Michael Ritchot</p><button class="theme-toggle" type="button" aria-label="Theme: Auto. Activate for Light.">Theme <span class="theme-state">Auto</span></button></div></div></footer>
</body>
</html>
`;
}
