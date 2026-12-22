import { BURST_SEC } from './queries.ts';
import { CAPPED, niceMax, PAGES_SHOWN, sitePath, VISITORS_SHOWN } from './render.ts';
import { allDocs, COURSE_NAME, COURSE_PREFIX, pageLabel, pagesRead, readersFirst } from './sections.ts';
import type {
  Dashboard,
  HourStat,
  ModuleRow,
  PathRow,
  Point,
  ReaderRow,
  SpikeConfig,
  Totals,
  VisitorDay,
} from './types.ts';
import {
  addDays,
  clean,
  countryName,
  dayInZone,
  days,
  delta,
  esc,
  fmt,
  hhmmInZone,
  hostHtml,
  longDate,
  nameHtml,
  pctOf,
  perDay,
  shortDate,
} from './util.ts';

export interface Mail {
  subject: string;
  text: string;
  html: string;
}

export function detectSpikes(
  stats: HourStat[],
  lastAlerts: Map<string, number>,
  now: number,
  cfg: SpikeConfig,
): HourStat[] {
  return stats
    .filter(
      (s) =>
        s.views >= cfg.min &&
        s.views >= cfg.factor * s.baseline &&
        now - (lastAlerts.get(s.path) ?? 0) >= cfg.cooldownSec,
    )
    .sort((a, b) => b.views - a.views);
}

/** Rows in each ranked table, as on the dashboard before its disclosure,
 *  and pages in a spike mail. */
const TOP = 10;

/** Gmail clips a message whose HTML passes 102 KB and hides the rest behind
 *  a link. Past this many bytes, weeklyMail takes the next step of FITS
 *  until the HTML fits: fewer visitor-days, then fewer rows in each table,
 *  then names cut to NAME_CUT code points, then names without links, then
 *  one row in each. The count lines say how many rows show, in both parts.
 *  Visitors send the names, so a row has a ceiling in bytes only once its
 *  names are cut and unlinked. Five such rows in each table fit a week of
 *  the longest names the collector keeps; the last step leaves room for any
 *  other growth. */
const HTML_BUDGET = 95_000;
const NAME_CUT = 60;
/** The longest country or referrer in a visitor-day's line, in code
 *  points. A longer name has no break inside it and would widen the
 *  mail past a 320px phone. */
const VISIT_CUT = 36;

interface Fit {
  /** Rows in each ranked table. */
  top: number;
  /** Visitor-days listed. */
  shown: number;
  /** The longest name shown, in code points. */
  cut: number;
  /** Whether pages and documents link to the site. */
  links: boolean;
}

const FITS: readonly Fit[] = [
  { top: TOP, shown: VISITORS_SHOWN, cut: Infinity, links: true },
  { top: TOP, shown: 5, cut: Infinity, links: true },
  { top: 5, shown: 5, cut: Infinity, links: true },
  { top: 5, shown: 5, cut: NAME_CUT, links: true },
  { top: 5, shown: 5, cut: NAME_CUT, links: false },
  { top: 1, shown: 1, cut: NAME_CUT, links: false },
];

const plural = (n: number, one: string, many = `${one}s`): string => `${fmt(n)} ${n === 1 ? one : many}`;

/** A name cut to `n` code points, the last an ellipsis, when it is longer.
 *  The cut never splits a surrogate pair, but it can split a character
 *  built from several code points, such as a flag. */
const cutName = (s: string, n: number): string => {
  if (s.length <= n) return s;
  const cs = [...s];
  return cs.length > n ? `${cs.slice(0, n - 1).join('')}…` : s;
};

// --- HTML ---
//
// Every light style is inline, because some Gmail clients drop a <style>
// block; the light design must stand on inline styles alone. The dark
// palette is two <style> blocks (DARK_CSS) that override the inline colors
// through classes, for clients that report a dark theme (Apple Mail, Outlook
// on the web, Mac, iOS and Android, Fastmail). Outlook for Windows ignores
// both.
// Gmail's apps darken the message themselves; the palette is monochrome
// with one accent, so their recoloring keeps it legible. Colors are the
// dashboard's tokens.
// Sizes follow the dashboard's scale. The phone size and the phone layout
// are inline, and WIDE_CSS sets the larger sizes through t- classes and
// shows or joins the w- parts. NARROW_CSS stacks and hides parts on a
// phone through the stk and n- classes, below 481px, and the x- classes,
// below 360px.

const LIGHT = { ground: '#f7f4ef', ink: '#1e1c19', soft: '#57534b', faint: '#7d786e', line: '#d9d3c7', ai: '#2f5fb3' };
const DARK = { ground: '#101014', ink: '#e6e2d9', soft: '#a49f93', faint: '#767268', line: '#2c2c34', ai: '#78a0f0' };
const SERIF = "'Source Serif 4',Georgia,serif";
/** The figures' numerals are lining, as on the dashboard. Georgia has only
 *  old-style figures, so serifs with lining figures come before it. */
const FIG_SERIF = "'Source Serif 4',Charter,'Iowan Old Style','Times New Roman',Georgia,serif";
const MONO = "'IBM Plex Mono',ui-monospace,Menlo,Consolas,monospace";

/** The module heat steps: ink mixed into the ground at the dashboard's
 *  shares, 10, 20, 32 and 45% in light and 12, 20, 28 and 36% in dark. */
const HEAT = {
  light: ['#e1deda', '#ccc9c4', '#b2afab', '#95938f'],
  dark: ['#2a292c', '#3b3a3b', '#4c4b4b', '#5d5c5b'],
} as const;

/** Class names the dark palette targets: ground, ink and soft text,
 *  hairlines, the chart's half line across a short bar, the two bar fills
 *  (the chart, table rows), and the four heat steps. */
const DARK_RULES: readonly (readonly [cls: string, prop: 'color' | 'background-color' | 'border-color', value: string])[] = [
  ['bg', 'background-color', DARK.ground],
  ['ink', 'color', DARK.ink],
  ['soft', 'color', DARK.soft],
  ['rule', 'border-color', DARK.line],
  ['bl', 'background-color', DARK.line],
  ['ba', 'background-color', DARK.ai],
  ['bf', 'background-color', DARK.faint],
  ...HEAT.dark.map((v, i) => [`h${i + 1}`, 'background-color', v] as const),
];

/** The rows and cells of a table with the rt class take the dark hairline
 *  from it, so each carries only its inline light border. */
const DARK_CELLS = (pre: string): string => `${pre}.rt tr,${pre}.rt td,${pre}.rt th{border-color:${DARK.line}!important}`;

/** The dark palette: once for prefers-color-scheme, and once for the
 *  Outlook apps, which mark recolored text with data-ogsc and recolored
 *  backgrounds with data-ogsb. Two blocks, so a client that rejects the
 *  attribute selectors keeps the media query. */
const DARK_CSS = [
  '<style>',
  ':root{color-scheme:light dark;supported-color-schemes:light dark}',
  '@media (prefers-color-scheme: dark){',
  ...DARK_RULES.map(([c, p, v]) => `.${c}{${p}:${v}!important}`),
  DARK_CELLS(''),
  '}',
  '</style>',
  '<style>',
  ...DARK_RULES.map(([c, p, v]) => `[data-ogs${p === 'color' ? 'c' : 'b'}] .${c}{${p}:${v}!important}`),
  DARK_CELLS('[data-ogsb] '),
  '</style>',
].join('\n');

/** The dashboard's scale in rem. Its root is 17px on a phone, 18px from
 *  480px and 19px from 760px. An element carries its phone value inline,
 *  so a client that drops <style> keeps the phone scale, and the class
 *  t-<key>, through which WIDE_CSS sets the other two. */
const ROOTS = [17, 18, 19] as const;
type Band = 0 | 1 | 2;
const SCALE = {
  // type
  l: ['font-size', [0.75, 0.75, 0.75]], // mono labels
  s: ['font-size', [0.7, 0.7, 0.7]], // column heads, chart text, the copyright line
  t: ['font-size', [0.8, 0.8, 0.8]], // tables, the footer links
  n: ['font-size', [0.7, 0.8, 0.8]], // the masthead link, as the range links
  b: ['font-size', [1, 1, 1]], // body text and a visitor's entry page
  c: ['font-size', [0.9, 0.9, 0.9]], // the counting notes
  h1: ['font-size', [1.9, 1.9, 2.4]],
  h2: ['font-size', [1.5, 1.5, 1.5]],
  nm: ['font-size', [1.05, 1.05, 1.05]], // the name in the masthead
  rl: ['font-size', [0.68, 0.68, 0.68]], // the role under it
  fk: ['font-size', [0.69, 0.75, 0.75]], // figure labels
  fn: ['font-size', [1.6, 1.95, 1.95]], // figure numerals
  fd: ['font-size', [0.65, 0.68, 0.68]], // figure details
  sw: ['width;height', [0.525, 0.525, 0.525]], // the heat legend's swatches, 0.7em of a label
  // space
  mt: ['padding-top', [0.9, 0.9, 0.9]], // the masthead, below 1024px
  mb: ['padding-bottom', [0.75, 0.75, 0.75]],
  hp: ['padding-top', [1.05, 1.05, 1.05]], // the name to the dashboard link in its own row
  fr: ['padding-top;padding-bottom', [0.715, 0.715, 0.715]], // a footer row, 2.75rem tall
  fpt: ['padding-top', [0.25, 0.25, 0.25]], // the footer, below 1024px
  fpb: ['padding-bottom', [0.35, 0.35, 0.35]],
  top: ['margin-top', [2, 2, 2.75]], // the masthead rule to the title
  sect: ['margin-top', [2.2, 2.2, 2.2]], // between sections
  hr: ['padding-top', [0.9, 0.9, 0.9]], // a section's rule to its heading
  blk: ['margin-top', [1.4, 1.4, 1.4]], // between the blocks of a section
  fig: ['margin-top', [1.4, 1.4, 1.4]], // the figures to the chart
  gap: ['padding-right', [0.75, 0.75, 0.75]], // a figure's numeral to its label
  hc: ['width', [1.9, 3.6, 11]], // the module column
  foot: ['padding-bottom', [2.75, 2.75, 2.75]], // the content to the footer rule
} as const;
type Key = keyof typeof SCALE;

/** A scale key's value in px at a band. */
const px = (k: Key, band: Band = 0): string => `${Math.round(SCALE[k][1][band] * ROOTS[band] * 100) / 100}px`;

const decl = (k: Key, band: Band, imp = ''): string => {
  const v = px(k, band);
  return SCALE[k][0]
    .split(';')
    .map((p) => `${p}:${v}${imp}`)
    .join(';');
};

/** A scale key's phone value, as an inline declaration. */
const sz = (k: Key): string => decl(k, 0);

/** The footer's gap on each side of the hairline between the copyright and
 *  the dashboard link, from 1024px. */
const FOOT_GAP = 17;

/** The two wider steps of the scale. From 481px the module column shows its
 *  heading, and from 760px the module names in full and the zone beside the range. From 1024px the masthead and footer join into one row each (w-r
 *  cells, w-ra aligned right, the footer's w-a table at its own width), and
 *  the footer's copyright and link take the hairline between them (w-p,
 *  w-h), with the dashboard's spacing for that layout. All as on the
 *  dashboard. */
const WIDE_CSS = [
  '<style>',
  ...([1, 2] as const).flatMap((band) => [
    `@media (min-width: ${band === 1 ? 481 : 760}px){`,
    ...(Object.keys(SCALE) as Key[]).map((k) => `.t-${k}{${decl(k, band, '!important')}}`),
    ...(band === 1
      ? ['.w-c{display:inline!important}']
      : ['.w-l{display:inline!important}', '.w-s{display:none!important}']),
    '}',
  ]),
  '@media (min-width: 1024px){',
  `.t-mt{padding-top:${ROOTS[2]}px!important}`,
  `.t-mb{padding-bottom:${0.95 * ROOTS[2]}px!important}`,
  `.t-fpt{padding-top:${0.9 * ROOTS[2]}px!important}`,
  `.t-fpb{padding-bottom:${ROOTS[2]}px!important}`,
  '.t-hp,.t-fr{padding-top:0!important;padding-bottom:0!important}',
  '.w-r{display:table-cell!important}',
  '.w-ra{text-align:right!important}',
  '.w-a{width:auto!important;margin-left:auto!important}',
  `.w-p{padding-right:${FOOT_GAP}px!important}`,
  `.w-h{padding-left:${FOOT_GAP}px!important;border-left-width:1px!important}`,
  '}',
  '</style>',
].join('\n');

/** As on the dashboard: on a phone the note cells stack with the
 *  dashboard's row gap, every other day label drops, and the day labels
 *  keep to one line. Below 360px the figure details wrap anywhere, the
 *  chart and heat figures step down, and the footer's copyright and
 *  dashboard link take a row each. */
const NARROW_CSS = [
  '<style>',
  '@media (max-width: 480px){',
  '.stk{display:block!important;width:auto!important;padding-bottom:12px!important}',
  '.stz{padding:0!important}',
  '.n-h{display:none!important}',
  '.n-nw{white-space:nowrap!important}',
  '}',
  '@media (max-width: 359px){',
  '.x-w{white-space:normal!important}',
  `.x-c{font-size:${Math.round(0.62 * ROOTS[0] * 100) / 100}px!important}`,
  `.x-h{font-size:${Math.round(0.6 * ROOTS[0] * 100) / 100}px!important}`,
  '.x-s{display:block!important;text-align:left!important;padding-left:0!important}',
  '}',
  '</style>',
].join('\n');

const LABEL = `font-family:${MONO};${sz('l')};line-height:1.5;color:${LIGHT.soft}`;
const SMALL = `font-family:${MONO};${sz('s')};line-height:1;color:${LIGHT.soft};font-variant-numeric:tabular-nums`;
const RULE = `1px solid ${LIGHT.line}`;
const H1 = `font-family:${SERIF};${sz('h1')};line-height:1.15;font-weight:600;letter-spacing:-0.01em;color:${LIGHT.ink}`;
// a spike's heading is a path a visitor sent, so it may break anywhere
const H2 = `margin:0;font-family:${SERIF};${sz('h2')};line-height:1.25;font-weight:600;overflow-wrap:anywhere;word-break:break-word;color:${LIGHT.ink}`;
const GRID = 'width="100%" cellpadding="0" cellspacing="0" border="0"';
/** A layout table; the ranked tables are data tables and drop the role. */
const TABLE = `role="presentation" ${GRID}`;
/** The dashboard's text column: 34rem at its 19px root. */
const COLUMN = 646;
/** The side margin, as on the dashboard on a phone. */
const SIDE = 21;

/** A class attribute, or nothing when no class is given. */
const cl = (...names: string[]): string => {
  const s = names.filter(Boolean).join(' ');
  return s ? ` class="${s}"` : '';
};



/** A link in the ink with no underline, as the dashboard's table names and
 *  masthead. `html` is already escaped. */
const inkLink = (href: string, html: string, style = ''): string =>
  `<a class="ink" href="${esc(href)}" style="color:${LIGHT.ink};text-decoration:none${style}">${html}</a>`;

/** A link in the soft ink with no underline, as the dashboard's range and
 *  footer links. The cell around it sets the type. It keeps to one line
 *  unless `wrap` is set. */
const softLink = (href: string, text: string, wrap = false): string =>
  `<a class="soft" href="${esc(href)}" style="color:${LIGHT.soft};text-decoration:none${wrap ? '' : ';white-space:nowrap'}">${esc(text)}</a>`;

const label = (text: string, margin = '0'): string => `<p class="soft t-l" style="margin:${margin};${LABEL}">${text}</p>`;

/** A table or chart heading, mono as the dashboard's h3 labels. `top` is
 *  the scale key of its top margin. A chart's heading sits 4px over the
 *  plot's 6px top padding, the dashboard's 10px to the top line. */
const sub = (title: string, top: Key = 'blk', bottom = 10): string =>
  `<h3 class="soft t-l t-${top}" style="margin:0 0 ${bottom}px;${sz(top)};${LABEL};font-weight:400">${esc(title)}</h3>`;

const EMPTY = `<p class="soft t-t" style="margin:0;font-family:${SERIF};${sz('t')};line-height:1.65;font-style:italic;color:${LIGHT.soft}">Nothing in this range.</p>`;

/** A section: a hairline across the column, the heading, and the mono
 *  lines under it when there are any. */
const section = (title: string, note: string | string[], body: string[]): string =>
  [
    `<div class="rule t-sect t-hr" style="margin:0;${sz('sect')};padding:0;${sz('hr')};border-top:${RULE}">`,
    `<h2 class="ink t-h2" style="${H2}">${nameHtml(title)}</h2>`,
    note.length ? label([note].flat().map(esc).join('<br>'), '11px 0 0') : '',
    ...body,
    '</div>',
  ].join('\n');

/** The dashboard's header and footer span its frame, wider than the text
 *  column: 65rem at its 19px root. */
const FRAME = 1235;

/** The dashboard's header: the name and role, linked to the site, and the
 *  dashboard link where the dashboard has its ranges, over a rule across
 *  the full width. The link takes a row under the name, as on the
 *  dashboard below 1024px, and joins the name's row from 1024px. A client
 *  that drops <style> keeps the two rows. */
const masthead = (site: string, dashboard: string): string =>
  `<td class="rule t-mt t-mb" align="center" style="padding:0 ${SIDE}px;${sz('mt')};${sz('mb')};border-bottom:${RULE}">` +
  `<table ${TABLE} style="max-width:${FRAME}px"><tr>` +
  `<td class="w-r" valign="bottom" style="display:block">${inkLink(
    `https://${site}/`,
    `<span class="t-nm" style="display:block;font-family:${SERIF};${sz('nm')};line-height:1.2;font-weight:600;letter-spacing:-0.005em">Michael Ritchot</span>` +
      `<span class="soft t-rl" style="display:block;padding-top:3px;font-family:${MONO};${sz('rl')};line-height:1.2;color:${LIGHT.soft}">AI Lead</span>`,
  )}</td>` +
  `<td class="w-r w-ra t-hp t-n" valign="bottom" style="display:block;text-align:left;${sz('hp')};font-family:${MONO};${sz('n')};line-height:1.65">${softLink(
    `${dashboard}/?r=7`,
    'Open the dashboard',
  )}</td>` +
  '</tr></table></td>';

/** The dashboard's footer, with the dashboard link where the dashboard has
 *  its theme control, under a rule across the full width. As on the
 *  dashboard below 1024px, the site link takes a row, and the copyright and
 *  the dashboard link a row under it, one at each end; a client that drops
 *  <style> keeps these rows. Below 360px the copyright and the link take a
 *  row each. From 1024px the rows join, with a hairline between the
 *  copyright and the link. */
const footer = (site: string, dashboard: string): string =>
  `<td class="rule t-fpt t-fpb" align="center" style="padding:0 ${SIDE}px;${sz('fpt')};${sz('fpb')};border-top:${RULE}">` +
  `<table ${TABLE} style="max-width:${FRAME}px"><tr>` +
  `<td class="w-r t-fr t-t" valign="middle" style="display:block;${sz('fr')};padding-right:${FOOT_GAP}px;font-family:${MONO};${sz(
    't',
  )};line-height:1.65">${softLink(`https://${site}/`, site)}</td>` +
  `<td class="w-r" valign="middle" style="display:block">` +
  `<table role="presentation" class="w-a" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
  `<td class="soft t-s t-fr w-p x-s" style="${sz('fr')};font-family:${MONO};${sz('s')};line-height:1.65;color:${LIGHT.soft};white-space:nowrap">© Michael Ritchot</td>` +
  // the link may wrap rather than widen the mail where <style> is dropped
  `<td class="rule t-t t-fr w-h x-s" align="right" style="${sz('fr')};padding-left:10px;border-left:0 solid ${LIGHT.line};font-family:${MONO};${sz(
    't',
  )};line-height:1.65">${softLink(`${dashboard}/?r=7`, 'Open the dashboard', true)}</td>` +
  '</tr></table></td></tr></table></td>';

function htmlPage(title: string, site: string, dashboard: string, body: string[]): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="supported-color-schemes" content="light dark">',
    `<title>${esc(title)}</title>`,
    DARK_CSS,
    NARROW_CSS,
    WIDE_CSS,
    '</head>',
    `<body class="bg" style="margin:0;padding:0;background-color:${LIGHT.ground};-webkit-text-size-adjust:100%">`,
    `<table ${TABLE} class="bg" bgcolor="${LIGHT.ground}" style="background-color:${LIGHT.ground}">`,
    `<tr>${masthead(site, dashboard)}</tr>`,
    `<tr><td class="t-foot" align="center" style="padding:0 ${SIDE}px;${sz('foot')}">`,
    // Outlook for Windows ignores max-width on a table, so a table of the
    // column's width holds the column there; the masthead and footer keep
    // the full width, as a fixed frame would overflow a narrower window
    `<!--[if mso]><table role="presentation" width="${COLUMN}" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->`,
    `<table ${TABLE} style="max-width:${COLUMN}px"><tr><td class="bg ink t-b" align="left" style="background-color:${LIGHT.ground};font-family:${SERIF};${sz(
      'b',
    )};line-height:1.65;color:${LIGHT.ink}">`,
    ...body,
    '</td></tr></table>',
    '<!--[if mso]></td></tr></table><![endif]-->',
    '</td></tr>',
    `<tr>${footer(site, dashboard)}</tr>`,
    '</table>',
    '</body>',
    '</html>',
  ].join('\n');
}

interface Fig {
  k: string;
  n: number;
  /** The detail line's phrases: a lead, then a part that never breaks
   *  inside, as on the dashboard. */
  d: (readonly [lead: string, whole: string])[];
}

/** A figure's detail line as text. */
const detailText = (f: Fig): string => f.d.map(([a, b]) => (a ? `${a} ${b}` : b)).join(', ');

/** A figure's detail line as HTML: a no-break space keeps each dot with the
 *  text before it, so a wrapped line never starts with one. */
const detailHtml = (f: Fig): string =>
  f.d.map(([a, b]) => `${a ? `${esc(a)} ` : ''}<span class="x-w" style="white-space:nowrap">${esc(b)}</span>`).join('&nbsp;· ');

/** A row per figure, as on the dashboard on a phone: the numeral, then its
 *  label over its detail. A mail client that ignores media queries shows
 *  the same rows, so they hold at every width. The labels are row headers,
 *  so a screen reader names each numeral with its label. */
function figuresHtml(figs: Fig[]): string {
  const row = (f: Fig, i: number): string => {
    const detail = detailHtml(f);
    const end = i < figs.length - 1 ? 13 : 0; // between figures
    const numeral =
      `<td${detail ? ' rowspan="2"' : ''} width="1%" valign="baseline" class="t-gap" style="padding:0;${sz('gap')};vertical-align:baseline;white-space:nowrap">` +
      `<span class="ink t-fn" style="font-family:${FIG_SERIF};${sz('fn')};line-height:1.15;font-weight:600;font-variant-numeric:lining-nums tabular-nums;color:${LIGHT.ink}">${fmt(f.n)}</span></td>`;
    const name = `<th scope="row" align="left" valign="baseline" class="t-fk" style="padding:0 0 ${detail ? 0 : end}px;${sz('fk')};font-weight:400;vertical-align:baseline">${esc(f.k)}</th>`;
    return `<tr>${numeral}${name}</tr>${detail ? `\n<tr><td valign="top" class="t-fd" style="padding:0 0 ${end}px;${sz('fd')}">${detail}</td></tr>` : ''}`;
  };
  return [`<table ${GRID} class="soft t-l t-blk" style="${LABEL};${sz('blk')}">`, ...figs.map(row), '</table>'].join('\n');
}

/** Each half of the plot in px. The plot runs 2 * HALF + 1 px from the
 *  baseline to the top line: the dashboard's 8.5rem phone plot. */
const HALF = 71;
/** A y label's height; it centers on its line. */
const Y_LABEL = 12;
const FILL = { ba: LIGHT.ai, bl: LIGHT.line };

/** Visitors per day, a column chart drawn with table cells, since Gmail shows no SVG, on the
 *  dashboard's pattern: the scale's top, half and 0 on a y axis, hairlines
 *  at those three, and a slot per day with its bar and its date, the month
 *  on each. A bar's cell spans both halves of the plot, so the half line
 *  passes behind it. The digest's week has seven days, so every day has a
 *  label, and on a phone every other one drops. */
function chartHtml(points: readonly Point[]): string {
  const n = Math.max(points.length, 1);
  const max = niceMax(Math.max(1, ...points.map((p) => p.uniques)));
  const full = 2 * HALF + 1;
  const slot = 100 / n;
  // 70% of the slot, and no wider than the dashboard's 57 of 720 units
  const bw = Math.min(slot * 0.7, (57 / 720) * 100);
  const pc = (v: number): string => `${Math.round(v * 100) / 100}%`;
  const side = pc((slot - bw) / 2);
  // no font in these cells, so a client cannot grow them to a line; the
  // light fill is the bgcolor attribute, which the dark classes override
  const run = (cls: keyof typeof FILL | '', h: number): string =>
    `<tr><td${cl(cls)} height="${h}"${cls ? ` bgcolor="${FILL[cls]}"` : ''}></td></tr>`;
  const bar = (p: Point): string => {
    const h = p.uniques > 0 ? Math.max(1, Math.round((p.uniques / max) * full)) : 0;
    const runs = h ? [run('ba', h)] : [];
    // a bar under the half line leaves the line across its slot
    if (h <= HALF) runs.unshift(run('bl', 1), ...(h < HALF ? [run('', HALF - h)] : []));
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:0;line-height:0">${runs.join('')}</table>`;
  };
  const first = (i: number): string => (i ? '' : ` height="${HALF}"`);
  const upper = points
    .map(
      (p, i) =>
        `<td width="${side}"${first(i)}${i ? '' : ` style="height:${HALF}px"`}></td>` +
        `<td width="${pc(bw)}" rowspan="2" valign="bottom">${bar(p)}</td><td width="${side}"></td>`,
    )
    .join('');
  const lower = points.map((_, i) => `<td${first(i)}${i ? '' : ` style="height:${HALF}px"`}></td><td></td>`).join('');
  const dates = points
    .map((p, i) => {
      const date = esc(shortDate(p.label));
      // counted back from the last, as on the dashboard
      const alt = (points.length - 1 - i) % 2 === 1;
      return `<td colspan="3" class="n-nw" style="padding-top:6px">${alt ? `<span class="n-h">${date}</span>` : date}</td>`;
    })
    .join('');
  const line = (cells: string, align = ''): string => `<tr class="rule"${align} style="border-top:${RULE}">${cells}</tr>`;
  const plot =
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed;border-collapse:collapse">` +
    `${line(upper)}${line(lower)}${line(dates, ' align="center"')}</table>`;
  // counts are whole: the half line keeps its label only when it is whole
  const mid = Number.isInteger(max / 2) ? fmt(max / 2) : '';
  const tick = (text: string): string => `<tr><td align="right" height="${Y_LABEL}" style="height:${Y_LABEL}px">${text}</td></tr>`;
  const space = `<tr><td height="${HALF - 11}" style="height:${HALF - 11}px"></td></tr>`;
  const y =
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="line-height:${Y_LABEL}px;white-space:nowrap">` +
    `${tick(fmt(max))}${space}${tick(mid)}${space}${tick('0')}</table>`;
  return (
    `<table ${TABLE} class="soft t-s x-c" style="${SMALL}"><tr>` +
    `<td valign="top" style="padding-right:8px">${y}</td><td width="100%" valign="top" style="padding-top:6px">${plot}</td>` +
    '</tr></table>'
  );
}

interface Row {
  /** HTML, already escaped. */
  name: string;
  cells: string[];
  /** The figure the row's bar shows. */
  bar?: number;
}

interface TableOpts {
  /** Names that may be one long unbroken string break anywhere: paths,
   *  referrer hosts, documents, and browsers, which the collector takes
   *  from what visitors send. Countries and course parts are fixed names
   *  and wrap at spaces. */
  anywhere?: boolean;
}

/** Figure and bar column widths, as shares of the table: the dashboard's
 *  4.5rem and 6.5rem columns, between their phone and desktop shares. Every
 *  table uses the same two, so the columns line up down the page. */
const FIG_W = '14%';
const BAR_W = '18%';

/** A ranked table on the dashboard's pattern: names in the serif, figures
 *  in mono on the right at the same size, hairlines between rows, every
 *  cell on the first line of its row, and a 6px bar beside the figures.
 *  The cells sit on their row's first baseline, as on the dashboard, so the
 *  bar, a block with no text, sits on that line too, and a figure cell
 *  needs no padding of its own: the table's 5px is the dashboard's phone
 *  padding, and the name carries the 7px above and below. The hairline is
 *  on the row, which keeps the HTML under Gmail's clipping when every table
 *  is full; Outlook for Windows draws no row borders, so it shows none. */
function tableHtml(head: string[], rows: Row[], o: TableOpts = {}): string {
  if (!rows.length) return EMPTY;
  const max = rows.reduce((m, r) => Math.max(m, r.bar ?? 0), 1);
  const tr = `<tr valign="baseline" style="border-bottom:${RULE}">`;
  const first = 'padding:7px 5px 7px 0';
  const th = head
    .map(
      (h, i) =>
        `<th class="soft t-s"${i ? ` align="right" width="${FIG_W}"` : ' align="left"'} style="${i ? 'white-space:nowrap' : first};${sz(
          's',
        )};font-weight:400;color:${LIGHT.soft}">${esc(h)}</th>`,
    )
    .join('');
  const barHead = `<th width="${BAR_W}"></th>`;
  const name = `${first};font-family:${SERIF}${o.anywhere ? ';word-break:break-word' : ''}`;
  const body = rows.map((r) => {
    const pct = Math.round(((r.bar ?? 0) / max) * 100);
    // Outlook for Windows ignores a div's width, so it hides the bar
    const bar = `<td style="padding-right:0">${
      pct > 0 ? `<div class="bf" style="width:${pct}%;height:6px;background-color:${LIGHT.faint};mso-hide:all"></div>` : ''
    }</td>`;
    return `${tr}<td style="${name}">${r.name}</td>${r.cells.map((c) => `<td align="right">${esc(c)}</td>`).join('')}${bar}</tr>`;
  });
  return [
    `<table width="100%" cellpadding="5" cellspacing="0" border="0" class="ink rt t-t" style="border-collapse:collapse;font-family:${MONO};${sz(
      't',
    )};line-height:1.65;font-variant-numeric:tabular-nums;color:${LIGHT.ink}">`,
    `${tr}${th}${barHead}</tr>`,
    ...body,
    '</table>',
  ].join('\n');
}

/** "10 of 23 pages" when a table shows the top rows only, or nothing. */
const countText = (top: number, n: number, one: string, many?: string): string =>
  n > top ? `${fmt(top)} of ${plural(n, one, many)}` : '';

type NoteItem = readonly [term: string, lines: string[]];

/** The dashboard's note figures: a term over its figures, three to a row,
 *  and one to a row on a phone, 12px apart, the dashboard's 0.7rem gap.
 *  Nothing follows the last note, so the next block's margin alone sets the
 *  space below; the empty cells that fill out the last row have no height
 *  once stacked. The notes stand a block apart from the figures or chart
 *  above them, where the dashboard has its per-day row. */
function notesHtml(items: readonly NoteItem[]): string {
  const last = items.length - 1;
  const lastRow = last - (last % 3);
  const cell = (at: number, j: number): string => {
    const it = items[at];
    if (!it) return '<td class="stk stz" width="33%" style="padding:0"></td>';
    return `<td${cl('stk', at === last ? 'stz' : '')} width="33%" valign="top" style="padding:0 ${j < 2 ? 21 : 0}px ${at < lastRow ? 12 : 0}px 0">${esc(
      it[0],
    )}<br>${it[1].map((l) => `<span class="ink" style="color:${LIGHT.ink}">${esc(l)}</span>`).join('<br>')}</td>`;
  };
  const rows: string[] = [];
  for (let i = 0; i < items.length; i += 3) rows.push(`<tr>${[0, 1, 2].map((j) => cell(i + j, j)).join('')}</tr>`);
  return `<table ${TABLE} class="soft t-l t-blk" style="${sz('blk')};${LABEL}">${rows.join('')}</table>`;
}

/** The dashboard's module sections: visitor-days per section of each
 *  module, each row shaded by share of its first section, and the
 *  dashboard's legend. Rows read M1 to M4 on a phone and in clients that
 *  drop <style>, and from 760px name each module in full. Outlook for
 *  Windows shows a hidden span unless mso-hide says otherwise. A cell's
 *  light shade is its bgcolor, which the dark classes override. */
function heatHtml(modules: ModuleRow[]): string {
  const cols = Math.max(...modules.map((m) => m.cells.length));
  const step = (v: number, base: number): number => {
    const s = v / base;
    return s >= 0.75 ? 4 : s >= 0.5 ? 3 : s >= 0.25 ? 2 : 1;
  };
  const box = `border:${RULE}`;
  const nums = Array.from(
    { length: cols },
    (_, i) => `<th style="padding:6px 3px;border-bottom:${RULE};font-weight:400">${i + 1}</th>`,
  ).join('');
  const body = modules
    .map((m) => {
      // a module nobody started at section 1 shades by its largest cell
      const base = m.cells[0] || Math.max(1, ...m.cells);
      const cells = Array.from({ length: cols }, (_, i) => {
        const v = m.cells[i];
        if (v === undefined) return '<td></td>';
        if (!v) return `<td class="soft" style="${box};color:${LIGHT.soft}">0</td>`;
        const h = step(v, base);
        return `<td class="h${h}" bgcolor="${HEAT.light[h - 1]}" style="${box}">${fmt(v)}</td>`;
      }).join('');
      return (
        `<tr align="center"><th class="t-t" align="left" style="padding:6px 8px 6px 0;font-family:${FIG_SERIF};${sz('t')};font-weight:400;white-space:nowrap">` +
        `<span class="w-l" style="display:none;mso-hide:all">Module ${m.module} · ${esc(m.name)}</span><span class="w-s">M${m.module}</span></th>${cells}</tr>`
      );
    })
    .join('');
  const swatch = (h: number, name: string): string =>
    `<span style="white-space:nowrap"><span class="rule h${h} t-sw" style="display:inline-block;${sz('sw')};box-sizing:border-box;margin-right:5px;vertical-align:-1px;${box};background-color:${
      HEAT.light[h - 1]
    }"></span>${esc(name)}</span>`;
  return (
    `<table ${GRID} class="ink rt t-s x-h" style="border-collapse:collapse;table-layout:fixed;font-family:${MONO};${sz(
      's',
    )};line-height:1.65;font-variant-numeric:tabular-nums;color:${LIGHT.ink}">` +
    `<tr class="soft" style="color:${LIGHT.soft}"><th class="t-hc" rowspan="2" align="left" valign="bottom" style="${sz(
      'hc',
    )};padding:6px 0;border-bottom:${RULE};font-weight:400"><span class="w-c" style="display:none;mso-hide:all">Module</span></th>` +
    `<th colspan="${cols}" align="left" style="padding:6px 3px 0;font-weight:400">Section</th></tr>` +
    `<tr class="soft" align="center" style="color:${LIGHT.soft}">${nums}</tr>${body}</table>` +
    label(
      `Visitor-days that opened each section, shaded by share of the module&#39;s first section: ${swatch(1, 'under 25%')} ${swatch(2, '25%')} ${swatch(
        3,
        '50%',
      )} ${swatch(4, '75% and up')}`,
      '10px 0 0',
    )
  );
}

// --- shared figures for both parts ---

interface SectionFigures {
  visitors: Fig;
  views: Fig;
  downloads: Fig;
  /** Visitors per day, as the visitors figure and the subject give it. */
  perDay: string;
}

/** Visitors, views and downloads with the per-day average and the change
 *  against the prior week, worded as on the dashboard. The average runs from
 *  the later of the week's first day and the section's, as there. */
function sectionFigures(page: Totals, doc: Totals, prev: Totals | null, firstDay: string | null, since: string, until: string): SectionFigures {
  const from = firstDay && firstDay > since ? firstDay : since;
  const daily = perDay(page.uniques, days(from, until).length);
  const cmp = (cur: number, p: number | undefined): Fig['d'] => (p === undefined ? [] : [[delta(cur, p), 'vs prior period']]);
  return {
    perDay: daily,
    visitors: {
      k: 'Total visitors',
      n: page.uniques,
      d: [['', `${daily} per day`], ...cmp(page.uniques, prev?.uniques)],
    },
    views: { k: 'Views', n: page.views, d: cmp(page.views, prev?.views) },
    // the unique count only when it says something the count does not
    downloads: { k: 'Downloads', n: doc.views, d: doc.uniques !== doc.views ? [['', `${fmt(doc.uniques)} unique`]] : [] },
  };
}

const allTimeLines = (t: Totals): string[] => [`${fmt(t.uniques)} total visitors`, plural(t.views, 'view')];

/** One visitor-day in the Latest visitors list, as on the dashboard: the
 *  entry time in the zone, the pages opened in order, how many more there
 *  were, and the country and source. Names are cleaned. */
interface Visit {
  time: string;
  /** `path` stays whole, for the link. */
  steps: { path: string; name: string; done: string }[];
  more: string;
  meta: string;
}

/** `short` cleans a name and cuts it to the mail's length. */
function visit(v: VisitorDay, offsetSec: number, short: (s: string) => string): Visit {
  const at = new Date(v.first * 1000);
  const more = v.steps.length - PAGES_SHOWN;
  return {
    time: `${shortDate(dayInZone(at, offsetSec))}, ${hhmmInZone(at, offsetSec)}`,
    steps: v.steps
      .slice(0, PAGES_SHOWN)
      .map((s) => ({ path: s.path, name: short(pageLabel(s.path)), done: s.kind === 'doc' ? 'downloaded ' : '' })),
    more: more > 0 ? `and ${fmt(more)} more` : '',
    meta: [countryName(v.country), v.referrer || DIRECT].map((s) => cutName(short(s), VISIT_CUT)).join(' · '),
  };
}

const DIRECT = 'Direct or unknown';

/** `now` is when the figures are read, for the "As of" line; the cron
 *  builds the mail as it reads them. A mail whose HTML passes the budget is
 *  built again at the next step of FITS. */
export function weeklyMail(d: Dashboard, site: string, dashboard: string, now = new Date()): Mail {
  let mail = buildWeekly(d, site, dashboard, now, FITS[0]);
  for (const fit of FITS.slice(1)) {
    if (new TextEncoder().encode(mail.html).length <= HTML_BUDGET) break;
    mail = buildWeekly(d, site, dashboard, now, fit);
  }
  return mail;
}

/** The weekly mail at one step of FITS: its rows, visitor-days, name
 *  length and links. */
function buildWeekly(d: Dashboard, site: string, dashboard: string, now: Date, fit: Fit): Mail {
  const { top, shown } = fit;
  /** A name a visitor sent, or a country, as shown in both parts. */
  const short = (s: string): string => cutName(clean(s), fit.cut);
  const since = d.period.since ?? '';
  const until = d.period.until ?? '';
  const last = until ? addDays(until, -1) : '';
  const span = `${shortDate(since)} to ${shortDate(last)}`;
  const range = `7 days, ${span}`;
  const asOf = `As of ${shortDate(dayInZone(now, d.offsetSec))}, ${hhmmInZone(now, d.offsetSec)}`;
  const t = d.total;
  const figs = (s: { page: Totals; doc: Totals; prev: Totals | null; allTime: { firstDay: string | null } }): SectionFigures =>
    sectionFigures(s.page, s.doc, s.prev, s.allTime.firstDay, since, until);
  const overviewFigs = figs(t);
  const subject = `${site} weekly: ${fmt(t.page.uniques)} total visitors, ${overviewFigs.perDay} per day, ${fmt(t.page.views)} views (${span})`;
  const visits = d.visitors.slice(0, shown).map((v) => visit(v, d.offsetSec, short));
  const overview: Fig[] = [
    overviewFigs.visitors,
    { k: 'Read past the homepage', n: d.engaged, d: [['', `${pctOf(d.engaged, t.page.uniques)} of visitors`]] },
    overviewFigs.views,
  ];
  const overviewNote: NoteItem[] = [
    [`All time${t.allTime.firstDay ? `, since ${shortDate(t.allTime.firstDay)}` : ''}`, allTimeLines(t.allTime)],
  ];
  if (d.crawl.views) overviewNote.push(['Left out', [`${fmt(d.crawl.views)} crawler page views`]]);
  const countries = readersFirst(d.countries).map((r) => ({ ...r, name: short(countryName(r.name || null)) }));
  const sources = readersFirst(d.sources);
  const read = pagesRead(d);
  const readName = (path: string): string => (path === COURSE_PREFIX ? COURSE_NAME : short(pageLabel(path)));
  const docs = allDocs(d);
  // the dashboard folds the course; mail cannot, so it gives the course's
  // figures and what was opened, and leaves the rest to the dashboard
  const course = d.course;
  const parts = course.parts.filter((p) => p.views);
  const modules = course.modules.filter((m) => m.cells.some(Boolean));
  const courseFigs = figs(course);
  const courseRow: Fig[] = [courseFigs.visitors, courseFigs.views, courseFigs.downloads];
  const courseNote: NoteItem[] = [
    ['Share of all views', [pctOf(course.page.views, t.page.views)]],
    ['All time', allTimeLines(course.allTime)],
    ['Counting since', [course.allTime.firstDay ? shortDate(course.allTime.firstDay) : 'No views yet']],
    ['Also read the main website that day', [`${fmt(d.both)} of ${plural(course.page.uniques, 'visitor-day')}`]],
  ];
  // the dashboard's notes for a range of more than one day, in its words
  const counting = [
    'A view counts once per visitor, page, and day, after the reader scrolls, taps, types, or moves the pointer. A download counts when the same visitor viewed a page that day.',
    `Due to the way the stats implementation works, someone who reads on three days counts three times.${
      d.offsetSec
        ? ' In local time a visitor-day can fall on two local days and then counts on both, so the per-day figures can add up to more than the total.'
        : ''
    }`,
    'A visitor-day is one browser on one UTC day.',
    `A visitor-day with three page views within ${BURST_SEC} seconds is considered a crawler, and its views and downloads are left out.`,
  ];

  // --- text part ---
  const pad = (s: string, n: number): string => s.padStart(n);
  const out: string[] = [];
  const nums = (ns: number[]): string => ns.map((n) => pad(fmt(n), 6)).join(' / ');
  const figLines = (fs: Fig[]): string[] =>
    fs.map((g) => `  ${g.k.padEnd(24)}${pad(fmt(g.n), 7)}${g.d.length ? `   ${detailText(g)}` : ''}`.trimEnd());
  const noteLines = (items: readonly NoteItem[]): string[] => items.map(([k, ls]) => `  ${k}: ${ls.join(', ')}`);
  /** A list. A ranked one, given its noun, shows the top rows and then the
   *  count line the HTML part prints under a cut table. */
  const list = (title: string, cols: string, rows: [number[], string][], noun?: [string, string?]): void => {
    out.push('', `  ${title} (${cols})`);
    for (const [ns, name] of noun ? rows.slice(0, top) : rows) out.push(`    ${nums(ns)}  ${name}`);
    if (!rows.length) out.push('    none');
    const cut = noun ? countText(top, rows.length, ...noun) : '';
    if (cut) out.push(`    ${cut}`);
  };
  out.push(`${site} stats`, asOf, `${range}. Days in ${d.zoneLabel}.`, ...(d.capped ? [CAPPED] : []), '', 'Overview');
  out.push(
    ...figLines(overview),
    '',
    // the chart's figures, newest first, as the dashboard's per-day table
    '  Per day (visitors / views)',
    ...[...t.series].reverse().map((p) => `    ${longDate(p.label).padEnd(18)}${nums([p.uniques, p.views])}`),
    '',
    ...noteLines(overviewNote),
  );
  const reader = (r: ReaderRow, name: string): [number[], string] => [[r.engaged, r.uniques], name];
  out.push('', 'Where readers are');
  list('Countries', 'read on / visitors', countries.map((r) => reader(r, r.name)), ['country', 'countries']);
  list('Came from', 'read on / visitors', sources.map((r) => reader(r, r.name ? short(r.name) : DIRECT)), ['source']);
  out.push('', 'What they read');
  list('Pages', 'visitors / views', read.map((r) => [[r.uniques, r.views], readName(r.path)]), ['page']);
  out.push('', 'Latest visitors');
  if (visits.length) out.push(`  Latest ${fmt(visits.length)} of ${plural(t.page.uniques, 'visitor-day')}`);
  for (const v of visits) {
    out.push('', `    ${v.time}  ${v.steps.map((s) => s.done + s.name).join(', ')}${v.more ? ` ${v.more}` : ''}`, `    ${v.meta}`);
  }
  if (!visits.length) out.push('  none');
  out.push('', COURSE_NAME, `  ${COURSE_PREFIX}`, ...figLines(courseRow), '', ...noteLines(courseNote));
  list('Course parts', 'visitors / views', parts.map((p) => [[p.uniques, p.views], p.label]));
  if (modules.length) {
    out.push('', '  Module sections (visitor-days that opened each section)');
    for (const m of modules) out.push(`    Module ${m.module} · ${m.name}: ${m.cells.map(fmt).join(', ')}`);
  }
  out.push('', 'Browsers and downloads');
  list('Browsers', 'visitors', d.browsers.map((r) => [[r.uniques], `${short(r.name)} (${pctOf(r.uniques, t.page.uniques)})`]), ['browser']);
  list('Downloads', 'visitors / downloads', docs.map((r) => [[r.uniques, r.views], short(r.path)]), ['document']);
  out.push('', 'Counting', ...counting.map((c) => `  ${c}`), '', `Dashboard: ${dashboard}/?r=7`);

  // --- HTML part ---
  const countLine = (n: number, one: string, many?: string): string => {
    const cut = countText(top, n, one, many);
    return cut ? label(cut, '11px 0 0') : '';
  };
  /** A page or document's name, linked to it on the site as on the
   *  dashboard, unless this step drops links or the stored path is not a
   *  site path. */
  const pageName = (path: string, html: string): string => {
    const p = clean(path);
    return fit.links && sitePath(p) ? inkLink(`https://${site}${p}`, html) : html;
  };
  const pathRows = (rows: PathRow[], name: (p: string) => string, bar: 'uniques' | 'views'): Row[] =>
    rows.slice(0, top).map((p) => ({
      name: pageName(p.path, nameHtml(name(p.path))),
      cells: [fmt(p.uniques), fmt(p.views)],
      bar: p[bar],
    }));
  const readerRows = (rows: ReaderRow[], name: (n: string) => string): Row[] =>
    rows.slice(0, top).map((r) => ({ name: name(r.name), cells: [fmt(r.engaged), fmt(r.uniques)], bar: r.engaged }));
  // a row per visitor-day under a hairline. Table cells, as Outlook for
  // Windows pads nothing else.
  const body = `font-family:${SERIF};${sz('b')};line-height:1.65;word-break:break-word`;
  const visitorRows = visits.length
    ? `<table ${TABLE} class="soft t-l t-blk" style="${LABEL};${sz('blk')}">${visits
        .map(
          (v, i) =>
            `<tr><td class="rule" style="padding:${i ? 11 : 0}px 0 11px;border-bottom:${RULE}">${esc(v.time)}<br>` +
            `<span class="ink t-b" style="${body};color:${LIGHT.ink}">${v.steps.map((s) => s.done + pageName(s.path, nameHtml(s.name))).join(', ')}</span>` +
            `${v.more ? ` <span style="white-space:nowrap">${v.more}</span>` : ''}<br>${esc(v.meta)}</td></tr>`,
        )
        .join('\n')}</table>`
    : `<div class="t-blk" style="${sz('blk')}">${EMPTY}</div>`;

  const html = htmlPage(subject, site, dashboard, [
    `<h1 class="ink t-h1 t-top" style="margin:0;${sz('top')};${H1}">Stats</h1>`,
    label(esc(asOf), '7px 0 0'),
    // the zone links open the dashboard in that zone, where the dashboard
    // switches its own; below 760px they take a line under the range
    label(
      `<span class="ink" style="color:${LIGHT.ink}">${esc(range)}</span><span class="w-l" style="display:none;mso-hide:all"> · </span><br class="w-s">Days in ` +
        `<a class="ink" href="${esc(`${dashboard}/?r=7&tz=local`)}" style="color:${LIGHT.ink};text-decoration:underline;white-space:nowrap">${esc(
          d.zoneLabel,
        )}</a> ` +
        `<a class="soft" href="${esc(`${dashboard}/?r=7&tz=utc`)}" style="margin-left:0.5em;color:${LIGHT.soft};text-decoration:none">UTC</a>`,
      '18px 0 0',
    ),
    ...(d.capped ? [label(esc(CAPPED), '7px 0 0')] : []),
    section('Overview', '', [figuresHtml(overview), sub('Visitors per day', 'fig', 4), chartHtml(t.series), notesHtml(overviewNote)]),
    section('Where readers are', '', [
      sub('Countries'),
      tableHtml(['Country', 'Read on', 'Visitors'], readerRows(countries, nameHtml)),
      countLine(countries.length, 'country', 'countries'),
      sub('Came from'),
      tableHtml(['Source', 'Read on', 'Visitors'], readerRows(sources, (n) => (n ? hostHtml(short(n)) : `<em>${DIRECT}</em>`)), { anywhere: true }),
      countLine(sources.length, 'source'),
    ]),
    section('What they read', '', [
      `<div class="t-blk" style="${sz('blk')}">${tableHtml(['Page', 'Visitors', 'Views'], pathRows(read, readName, 'uniques'), { anywhere: true })}</div>`,
      countLine(read.length, 'page'),
    ]),
    section('Latest visitors', visits.length ? [`Latest ${fmt(visits.length)}`, `of ${plural(t.page.uniques, 'visitor-day')}`] : '', [visitorRows]),
    section(COURSE_NAME, COURSE_PREFIX, [
      figuresHtml(courseRow),
      notesHtml(courseNote),
      sub('Course parts'),
      tableHtml(
        ['Part', 'Visitors', 'Views'],
        parts.map((p) => ({ name: esc(p.label), cells: [fmt(p.uniques), fmt(p.views)], bar: p.uniques })),
      ),
      ...(modules.length ? [sub('Module sections'), heatHtml(modules)] : []),
    ]),
    section('Browsers and downloads', '', [
      sub('Browsers'),
      tableHtml(
        ['Browser', 'Visitors', 'Share'],
        d.browsers.slice(0, top).map((r) => ({ name: nameHtml(short(r.name)), cells: [fmt(r.uniques), pctOf(r.uniques, t.page.uniques)], bar: r.uniques })),
        { anywhere: true },
      ),
      countLine(d.browsers.length, 'browser'),
      sub('Downloads'),
      tableHtml(['Document', 'Visitors', 'Downloads'], pathRows(docs, short, 'views'), { anywhere: true }),
      countLine(docs.length, 'document'),
    ]),
    section(
      'Counting',
      '',
      counting.map(
        (c, i) =>
          `<p${cl('soft', 't-c', i ? '' : 't-blk')} style="margin:${i ? '12px 0 0' : `0;${sz('blk')}`};font-family:${SERIF};${sz('c')};line-height:1.6;color:${
            LIGHT.soft
          }">${esc(c)}</p>`,
      ),
    ),
  ]);
  return { subject, text: out.join('\n'), html };
}

export function spikeMail(
  spikes: HourStat[],
  site: string,
  dashboard: string,
  hourStart: Date,
  localTime: string,
): Mail {
  const top = spikes[0];
  if (!top) return { subject: `${site} spike`, text: 'No spikes.', html: '' };
  const more = spikes.length > 1 ? ` (+${spikes.length - 1} more)` : '';
  const subject = `${site} spike: ${top.path} - ${fmt(top.views)} views in the last hour${more}`;
  const hh = hourStart.toISOString().slice(11, 16);
  const hour = `hour starting ${hourStart.toISOString().slice(0, 10)} ${hh} UTC (${localTime})`;
  const usual = (s: HourStat): string =>
    `${fmt(s.views)} views, ${fmt(s.uniques)} unique; usual ${s.baseline.toFixed(1)}/hour over the prior 7 days`;
  const out: string[] = [`${site} - ${hour}`, ''];
  const body: string[] = [
    `<h1 class="ink t-h1 t-top" style="margin:0;${sz('top')};${H1}">${spikes.length > 1 ? `${spikes.length} pages spiked` : 'A page spiked'}</h1>`,
    label(esc(hour.charAt(0).toUpperCase() + hour.slice(1)), '7px 0 0'),
  ];
  // Ten pages with five referrers each, their names cut, stay under the size
  // at which Gmail clips a message.
  for (const s of spikes.slice(0, TOP)) {
    out.push(clean(s.path));
    out.push(`  ${usual(s)}`);
    if (s.referrers.length) {
      out.push('  from:');
      for (const r of s.referrers) out.push(`    ${fmt(r.views).padStart(5)}  ${clean(r.name)}`);
    } else {
      out.push('  from: direct or unknown');
    }
    out.push('');
    body.push(
      section(s.path, usual(s), [
        `<div style="margin-top:16px">${
          s.referrers.length
            ? tableHtml(
                ['Referrer', 'Views'],
                s.referrers.map((r) => ({ name: hostHtml(cutName(r.name, NAME_CUT)), cells: [fmt(r.views)], bar: r.views })),
                { anywhere: true },
              )
            : `<p class="soft t-t" style="margin:0;font-family:${SERIF};${sz('t')};line-height:1.65;color:${LIGHT.soft}">From: direct or unknown</p>`
        }</div>`,
      ]),
    );
  }
  const cut = countText(TOP, spikes.length, 'page');
  if (cut) {
    out.push(cut, '');
    body.push(label(cut, '16px 0 0'));
  }
  out.push(`Dashboard: ${dashboard}/?r=7`);
  return { subject, text: out.join('\n'), html: htmlPage(subject, site, dashboard, body) };
}
