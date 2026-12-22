import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectSpikes, spikeMail, weeklyMail } from '../src/digest.ts';
import { renderDashboard } from '../src/render.ts';
import { aggregate, COURSE_PREFIX, PARTS } from '../src/sections.ts';
import { days } from '../src/util.ts';

const cfg = { min: 20, factor: 5, cooldownSec: 86400 };
const stat = (path, views, baseline) => ({ path, views, uniques: views, baseline, referrers: [] });
const SITE = 'ritchot.me';
const DASH = 'https://stats.ritchot.me';
const C = COURSE_PREFIX;
// the cron's morning after the window: 08:15 in Singapore
const NOW = new Date('2026-09-10T00:15:00Z');

// Thursday Sep 3 to Wednesday Sep 9: the window the weekly cron sends.
const DAYS = days('2026-09-03', '2026-09-10');
const VIEWS = [20, 10, 30, 0, 15, 25, 20];
const UNIQUES = [15, 8, 20, 0, 12, 20, 15];
const series = DAYS.map((label, i) => ({ label, views: VIEWS[i], uniques: UNIQUES[i] }));

const section = (k, extra = {}) => ({
  page: k === 'main' ? { views: 80, uniques: 70 } : { views: 40, uniques: 25 },
  doc: k === 'main' ? { views: 1, uniques: 1 } : { views: 0, uniques: 0 },
  prev: k === 'main' ? { views: 60, uniques: 50 } : { views: 40, uniques: 20 },
  series,
  pages: [],
  referrers: [],
  docs: [],
  allTime: k === 'main' ? { views: 300, uniques: 250, firstDay: '2026-09-01' } : { views: 200, uniques: 150, firstDay: '2026-09-02' },
  ...extra,
});

const week = {
  period: { since: '2026-09-03', until: '2026-09-10' },
  unit: 'day',
  total: {
    page: { views: 120, uniques: 90 },
    doc: { views: 1, uniques: 1 },
    prev: { views: 100, uniques: 60 },
    series,
    allTime: { views: 500, uniques: 400, firstDay: '2026-09-01' },
  },
  site: section('main', {
    pages: [
      { path: '/x/', views: 50, uniques: 45 },
      { path: '/writing/', views: 30, uniques: 25 },
    ],
    referrers: [
      { name: '', views: 60, uniques: 50 },
      { name: 'news.ycombinator.com', views: 20, uniques: 20 },
    ],
    docs: [{ path: '/resume.pdf', views: 1, uniques: 1 }],
  }),
  course: section('course', {
    pages: [{ path: C, views: 40, uniques: 25 }],
    referrers: [{ name: 'linkedin.com', views: 40, uniques: 25 }],
    docs: [{ path: `${C}needs-analysis/learner-persona.pdf`, views: 2, uniques: 1 }],
    parts: PARTS.map((p, i) => ({ ...p, views: i < 3 ? 10 : i === 10 ? 4 : 0, uniques: i < 3 ? 8 : i === 10 ? 3 : 0 })),
    modules: [],
  }),
  both: 5,
  engaged: 56,
  sources: [
    { name: '', views: 60, uniques: 50, engaged: 20 },
    { name: 'news.ycombinator.com', views: 20, uniques: 20, engaged: 15 },
    { name: 'linkedin.com', views: 40, uniques: 20, engaged: 21 },
  ],
  // more visitors from Canada, more who read on from Singapore
  countries: [
    { name: 'CA', views: 80, uniques: 60, engaged: 26 },
    { name: 'SG', views: 40, uniques: 30, engaged: 30 },
  ],
  browsers: [{ name: 'Safari', views: 120, uniques: 90, engaged: 56 }],
  crawl: { views: 0, uniques: 0 },
  zoneLabel: 'Singapore (UTC+08:00)',
  offsetSec: 8 * 3600,
  visitors: [],
  capped: false,
};

/** The light colors each dark-mode class overrides, as the inline style
 *  must carry them for clients that drop the <style> block. A chart's bar
 *  cells carry theirs as the bgcolor attribute. */
const LIGHT = {
  bg: 'background-color:#f7f4ef',
  ink: 'color:#1e1c19',
  soft: 'color:#57534b',
  // the footer's hairline is 0 wide until 1024px, so the color is what counts
  rule: 'solid #d9d3c7',
  bl: 'background-color:#d9d3c7',
  ba: 'background-color:#2f5fb3',
  bf: 'background-color:#7d786e',
  h1: 'background-color:#e1deda',
  h2: 'background-color:#ccc9c4',
  h3: 'background-color:#b2afab',
  h4: 'background-color:#95938f',
};
const bgcolor = (light) => `bgcolor="${light.replace('background-color:', '')}"`;

/** A Wednesday's two visitor-days: one that read both sections, one that
 *  opened the course alone from a country the lookup did not know. */
const T1 = Date.parse('2026-09-09T03:04:00Z') / 1000;
const visitors = [
  {
    first: T1,
    country: 'SG',
    browser: 'Safari',
    referrer: 'google.com',
    steps: [
      { ts: T1, kind: 'page', path: '/writing/' },
      { ts: T1 + 60, kind: 'page', path: C },
    ],
  },
  { first: T1 - 3600, country: null, browser: 'Chrome', referrer: null, steps: [{ ts: T1 - 3600, kind: 'page', path: C }] },
];

const count = (s, re) => (s.match(re) ?? []).length;
const body = (html) => html.slice(html.indexOf('<body'));

test('detectSpikes needs the floor, the factor, and a cold cooldown', () => {
  const now = 1_000_000;
  const stats = [stat('/a/', 25, 1), stat('/b/', 19, 0), stat('/c/', 40, 10), stat('/d/', 30, 2)];
  const last = new Map([['/d/', now - 3600]]);
  assert.deepEqual(
    detectSpikes(stats, last, now, cfg).map((s) => s.path),
    ['/a/'],
  );
  assert.deepEqual(detectSpikes(stats, new Map(), now, cfg).map((s) => s.path), ['/d/', '/a/']);
});

test('weeklyMail names the window in the subject', () => {
  const { subject } = weeklyMail(week, SITE, DASH);
  assert.equal(subject, 'ritchot.me weekly: 90 total visitors, 13 per day, 120 views (Sep 3 to Sep 9)');
});

const SECTIONS = ['Overview', 'Where readers are', 'What they read', 'Latest visitors', 'AI literacy course', 'Browsers and downloads', 'Counting'];

test('weeklyMail has the sections and figures of the dashboard, in its order, in both parts', () => {
  const d = { ...week, visitors };
  const { html, text } = weeklyMail(d, SITE, DASH, NOW);
  const page = renderDashboard(d, '7', SITE, '2026-09-10', 'local', 'Singapore (UTC+08:00)', NOW.getTime() / 1000);
  const titles = (s) => [...s.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(titles(html), SECTIONS);
  assert.deepEqual(titles(page), SECTIONS);
  assert.deepEqual(text.split('\n').filter((l) => SECTIONS.includes(l)), SECTIONS);
  // the first four sections, which the dashboard does not fold, read alike
  const words = (s) => s.slice(s.indexOf('>Where readers are</h2>'), s.indexOf('>AI literacy course</h2>')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/ ([,/])/g, '$1');
  let at = 0;
  for (const phrase of [
    'Countries Country Read on Visitors Singapore 30 30 Canada 26 60',
    'Came from Source Read on Visitors',
    'Page Visitors Views',
    'AI literacy course 25 40',
    'Latest 2',
    'of 90 visitor-days',
    'Sep 9, 11:04',
    'Singapore',
    'google.com',
  ]) {
    assert.ok(words(page).includes(phrase), `page: ${phrase}`);
    at = words(html).indexOf(phrase, at);
    assert.notEqual(at, -1, `mail: ${phrase}`);
  }
});

test('weeklyMail text: figures, notes and tables', () => {
  const { text } = weeklyMail(week, SITE, DASH, NOW);
  assert.match(text, /^ritchot\.me stats\nAs of Sep 10, 08:15\n7 days, Sep 3 to Sep 9\. Days in Singapore \(UTC\+08:00\)\./);
  // overview: 90 over 7 days is 12.9 a day, shown whole above ten
  assert.match(text, /Overview\n {2}Total visitors +90 +13 per day, \+50% vs prior period\n {2}Read past the homepage +56 +62% of visitors\n {2}Views +120 +\+20% vs prior period\n/);
  assert.match(text, /All time, since Sep 1: 400 total visitors, 500 views/);
  // the chart's figures, a line a day, newest first, as the dashboard's per-day table
  assert.match(text, /\n {2}Per day \(visitors \/ views\)\n {4}Wed, Sep 9, 2026 +15 \/ +20\n[\s\S]*\n {4}Thu, Sep 3, 2026 +15 \/ +20\n\n/);
  // the most visitors who read on first
  assert.match(text, /Countries \(read on \/ visitors\)\n +30 \/ +30 {2}Singapore\n +26 \/ +60 {2}Canada\n/);
  assert.match(text, /Came from \(read on \/ visitors\)\n +21 \/ +20 {2}linkedin\.com\n +20 \/ +50 {2}Direct or unknown\n +15 \/ +20 {2}news\.ycombinator\.com\n/);
  // the course is one row among the main website's pages
  assert.match(text, /Pages \(visitors \/ views\)\n +45 \/ +50 {2}\/x\/\n +25 \/ +30 {2}\/writing\/\n +25 \/ +40 {2}AI literacy course\n/);
  assert.match(text, /AI literacy course\n {2}\/courses\/ai-literacy\/\n {2}Total visitors +25 +3\.6 per day, \+25% vs prior period/);
  assert.match(text, /Also read the main website that day: 5 of 25 visitor-days/);
  // only the parts someone opened
  assert.match(text, /Course parts \(visitors \/ views\)\n(?: +8 \/ +10 {2}[^\n]+\n){3} +3 \/ +4 {2}The needs analysis\n\n/);
  assert.match(text, /Browsers \(visitors\)\n +90 {2}Safari \(100%\)/);
  assert.match(text, /Downloads \(visitors \/ downloads\)\n +1 \/ +2 {2}\/courses\/ai-literacy\/needs-analysis\/learner-persona\.pdf\n +1 \/ +1 {2}\/resume\.pdf\n/);
  assert.doesNotMatch(text, /Module sections/);
  assert.match(text, /\nLatest visitors\n {2}none\n/);
  // the dashboard's counting notes, in its words
  assert.match(text, /\n {2}A visitor-day is one browser on one UTC day\.\n/);
  assert.match(text, /\n {2}Due to the way the stats implementation works, someone who reads on three days counts three times\./);
  assert.match(text, /\nDashboard: https:\/\/stats\.ritchot\.me\/\?r=7$/);
});

test('weeklyMail HTML carries the figures of the text part, all but the per-day lines', () => {
  const { html, text } = weeklyMail(week, SITE, DASH, NOW);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<h1[^>]*>Stats<\/h1>\n<p[^>]*>As of Sep 10, 08:15<\/p>/);
  // the zone links open the dashboard in local time or UTC, as its own do
  assert.match(
    html,
    />7 days, Sep 3 to Sep 9<\/span><span class="w-l" style="display:none;mso-hide:all"> · <\/span><br class="w-s">Days in <a class="ink" href="https:\/\/stats\.ritchot\.me\/\?r=7&amp;tz=local"[^>]*text-decoration:underline[^>]*>Singapore \(UTC\+08:00\)<\/a> <a class="soft" href="https:\/\/stats\.ritchot\.me\/\?r=7&amp;tz=utc"[^>]*>UTC<\/a>/,
  );
  // the labels head their rows, so a screen reader names each numeral
  for (const [n, name] of [[90, 'Total visitors'], [56, 'Read past the homepage'], [120, 'Views']]) {
    assert.match(html, new RegExp(`<tr><td rowspan="2"[^>]*><span[^>]*>${n}</span></td><th scope="row"[^>]*>${name}</th></tr>\\n<tr><td[^>]* class="t-fd"`), name);
  }
  // the dashboard folds its per-day tables; the HTML leaves them to the text part
  assert.doesNotMatch(html, />Day<\/th>|>Per day</);
  const words = html.replace(/<[^>]+>/g, '').replaceAll('&nbsp;', ' ');
  for (const phrase of ['13 per day · +50% vs prior period', '62% of visitors', '+20% vs prior period', '3.6 per day · +25% vs prior period']) {
    assert.ok(words.includes(phrase), phrase);
    assert.ok(text.includes(phrase.replace(' · ', ', ')), phrase);
  }
  // "vs prior period" never breaks inside, and a dot never starts a line
  assert.equal(count(html, /&nbsp;· \+50% <span class="x-w" style="white-space:nowrap">vs prior period<\/span>/g), 1);
  assert.match(html, />Direct or unknown<\/em><\/td><td[^>]*>20<\/td><td[^>]*>50<\/td>/);
  // a host may break after each dot
  assert.match(html, />news\.<wbr>ycombinator\.<wbr>com<\/td><td[^>]*>15<\/td><td[^>]*>20<\/td>/);
  // pages and documents link to the page on the site, in the ink, as on the dashboard
  assert.match(
    html,
    /<a class="ink" href="https:\/\/ritchot\.me\/courses\/ai-literacy\/needs-analysis\/learner-persona\.pdf" style="color:#1e1c19;text-decoration:none">\/<wbr>courses\/<wbr>ai-literacy\/<wbr>needs-analysis\/<wbr>learner-persona\.pdf<\/a><\/td>/,
  );
  assert.match(html, /<a class="ink" href="https:\/\/ritchot\.me\/x\/"[^>]*>\/<wbr>x\/<wbr><\/a><\/td>/);
  assert.match(html, /<a class="ink" href="https:\/\/ritchot\.me\/courses\/ai-literacy\/"[^>]*>AI literacy course<\/a><\/td>/);
  assert.equal(count(html, /href="https:\/\/stats\.ritchot\.me\/\?r=7"/g), 2);
  // the dashboard's counting notes, in its words, and no other
  assert.equal(count(html, /<p class="soft t-c[^"]*"/g), 4);
  assert.match(html, />A visitor-day with three page views within 3 seconds is considered a crawler, and its views and downloads are left out\.<\/p>/);
});

test('mail HTML: the masthead names Michael Ritchot, AI Lead, as the dashboard does, and the footer matches', () => {
  for (const html of [weeklyMail(week, SITE, DASH).html, spikeMail([stat('/a/', 30, 0)], SITE, DASH, new Date(0), 'x').html]) {
    assert.match(
      html,
      /<a class="ink" href="https:\/\/ritchot\.me\/" style="[^"]*"><span class="t-nm" style="[^"]*font-weight:600[^"]*">Michael Ritchot<\/span><span class="soft t-rl" style="[^"]*">AI Lead<\/span><\/a>/,
    );
    assert.match(html, />© Michael Ritchot<\/td>/);
    assert.equal(count(html, />Open the dashboard<\/a>/g), 2);
    // no mark: Gmail shows no SVG
    assert.doesNotMatch(html, /<svg|>MR</);
    // the header and footer rules run the full width, their content the dashboard's frame
    assert.match(html, /<tr><td class="rule t-mt t-mb" align="center" style="[^"]*border-bottom:1px solid #d9d3c7"><table [^>]*max-width:1235px/);
    assert.match(html, /<tr><td class="rule t-fpt t-fpb" align="center" style="[^"]*border-top:1px solid #d9d3c7"><table [^>]*max-width:1235px/);
    // Outlook for Windows ignores max-width on a table: a table of the
    // column's width holds the text column there
    assert.match(
      html,
      /\n<!--\[if mso\]><table role="presentation" width="646" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><!\[endif\]-->\n<table [^>]*max-width:646px[\s\S]*\n<!--\[if mso\]><\/td><\/tr><\/table><!\[endif\]-->\n<\/td><\/tr>\n<tr><td class="rule t-fpt/,
    );
  }
});

test('weeklyMail chart: table cells, one column per day, bars to scale, no SVG', () => {
  const { html } = weeklyMail(week, SITE, DASH);
  assert.doesNotMatch(html, /<svg|<img/i);
  // Sep 5 is the tallest day: 20 visitors on a scale of 20 fill the 143px plot
  assert.match(html, /<table [^>]*><tr><td class="ba" height="143" bgcolor="#2f5fb3"><\/td><\/tr><\/table>/);
  // a bar under the half line leaves the line across its slot: Sep 4's 8
  // visitors reach 57px, under the half line at 72px
  assert.match(html, /<tr><td class="bl" height="1" bgcolor="#d9d3c7"><\/td><\/tr><tr><td height="14"><\/td><\/tr><tr><td class="ba" height="57"/);
  // a day of one visitor on a scale of 1,000 still shows, and no bar runs past the plot
  const steep = [1000, 1, 0].map((uniques, i) => ({ label: DAYS[i], views: uniques, uniques }));
  const bars = weeklyMail({ ...week, total: { ...week.total, series: steep } }, SITE, DASH)
    .html.match(/<table [^>]*style="font-size:0;line-height:0">[\s\S]*?<\/table>/g)
    .map((b) => Number(/class="ba" height="(\d+)"/.exec(b)?.[1] ?? 0));
  assert.deepEqual(bars, [143, 1, 0]);
  // the y axis names the top, the half and 0, as on the dashboard
  assert.match(html, />20<\/td><\/tr><tr><td height="60" style="height:60px"><\/td><\/tr><tr><td[^>]*>10<\/td><\/tr><tr><td height="60" style="height:60px"><\/td><\/tr><tr><td[^>]*>0<\/td>/);
  // hairlines at the top, the half and the baseline
  assert.equal(count(html, /<tr class="rule"( align="center")? style="border-top:1px solid #d9d3c7">/g), 3);
  // seven labels with the month on each; on a phone every other one drops,
  // counted back from the last
  assert.match(
    html,
    />Sep 3<\/td><td[^>]*><span class="n-h">Sep 4<\/span><\/td><td[^>]*>Sep 5<\/td><td[^>]*><span class="n-h">Sep 6<\/span><\/td><td[^>]*>Sep 7<\/td><td[^>]*><span class="n-h">Sep 8<\/span><\/td><td[^>]*>Sep 9<\/td>/,
  );
  // a scale whose half is not whole leaves the half line unlabeled
  const odd = [{ label: '2026-09-29', views: 1, uniques: 1 }];
  assert.match(weeklyMail({ ...week, total: { ...week.total, series: odd } }, SITE, DASH).html, />1<\/td><\/tr><tr><td height="60" style="height:60px"><\/td><\/tr><tr><td[^>]*><\/td><\/tr>/);
  // the heading 4px over the plot's 6px top padding: the dashboard's 10px
  assert.equal(count(html, /<h3 class="soft t-l t-fig" style="margin:0 0 4px;[^"]*">Visitors per day<\/h3>/g), 1);
});

test('weeklyMail ranked rows: the hairline and the first baseline on the row, the figures padded by the table', () => {
  const { html } = weeklyMail(week, SITE, DASH);
  assert.equal(count(html, /<table width="100%" cellpadding="5" cellspacing="0" border="0" class="ink rt t-t" style="border-collapse:collapse;/g), 6);
  // the pages table: a head row and two rows, each ruled on the row
  assert.match(
    html,
    /<tr valign="baseline" style="border-bottom:1px solid #d9d3c7"><td style="padding:7px 5px 7px 0;[^"]*"><a [^>]*>\/<wbr>x\/<wbr><\/a><\/td><td align="right">45<\/td><td align="right">50<\/td><td style="padding-right:0"><div class="bf" style="width:100%;height:6px;background-color:#7d786e;mso-hide:all"><\/div><\/td><\/tr>/,
  );
  assert.match(html, /<td align="right">25<\/td><td align="right">30<\/td><td style="padding-right:0"><div class="bf" style="width:56%;/);
  // no cell in a ranked table carries its own hairline
  for (const t of body(html).match(/<table [^>]*class="ink rt t-t"[\s\S]*?<\/table>/g)) assert.doesNotMatch(t, /<t[dh] [^>]*border-bottom/);
});

test('weeklyMail keeps its HTML under Gmail clipping: a full week fits, and longer names trim the lists', () => {
  const T = Date.parse('2026-09-09T03:04:00Z') / 1000;
  /** A week with every ranked table past ten rows, every course part, a full
   *  module table and 100 visitor-days, its names `len` characters long. */
  const full = (len) => {
    const path = (pre, i, end = '/') => `${pre}${'x'.repeat(len - pre.length - 3 - end.length)}-${String(i).padStart(2, '0')}${end}`;
    const ranked = (n, f) => Array.from({ length: n }, (_, i) => ({ ...f(i), views: 90 - i, uniques: 80 - i }));
    const tables = (k, pre) => ({
      ...week[k],
      pages: ranked(12, (i) => ({ path: path(pre, i) })),
      referrers: ranked(12, (i) => ({ name: path('r', i, '.example.com') })),
      docs: ranked(12, (i) => ({ path: path(`${pre}docs/`, i, '.pdf') })),
    });
    const readers = (names) => names.map((name, i) => ({ name, views: 90 - i, uniques: 80 - i, engaged: 60 - i }));
    return {
      ...week,
      site: tables('site', '/writing/'),
      course: {
        ...tables('course', C),
        parts: PARTS.map((p, i) => ({ ...p, views: 20 + i, uniques: 10 + i })),
        modules: [1, 2, 3, 4].map((module) => ({ module, name: 'Evidence', known: 11, cells: Array.from({ length: 11 }, (_, i) => 99 - 8 * i) })),
      },
      countries: readers(['US', 'SG', 'GB', 'AU', 'CA', 'DE', 'JP', 'IN', 'FR', 'NL', 'BR', 'KR']),
      sources: readers(Array.from({ length: 12 }, (_, i) => path('r', i, '.example.com'))),
      browsers: readers(Array.from({ length: 12 }, (_, i) => `Browser ${i}`)),
      crawl: { views: 40, uniques: 5 },
      visitors: Array.from({ length: 100 }, (_, i) => ({ ...visitors[0], first: T - 60 * i, steps: Array.from({ length: 6 }, (_, j) => ({ ts: T, kind: 'page', path: path('/writing/', (i + j) % 100) })) })),
    };
  };
  const bytes = (s) => Buffer.byteLength(s);
  const ends = (html) => assert.match(html, />Counting<\/h2>[\s\S]*>© Michael Ritchot<\/td>[\s\S]*<\/html>$/);
  // every table full of 40-character names fits whole
  const all = weeklyMail(full(40), SITE, DASH, NOW);
  assert.ok(bytes(all.html) < 95_000, `${bytes(all.html)} bytes`);
  assert.match(all.html, />Latest 8<br>of 90 visitor-days</);
  assert.match(all.html, />10 of 13 pages</);
  assert.match(all.html, />10 of 24 documents</);
  ends(all.html);
  // 500-character names: five visitor-days and five rows in each table, and
  // both parts say so
  const long = weeklyMail(full(500), SITE, DASH, NOW);
  assert.ok(bytes(long.html) < 95_000, `${bytes(long.html)} bytes`);
  for (const part of [long.html, long.text]) {
    assert.match(part, /Latest 5(<br>| )of 90 visitor-days/);
    assert.match(part, /5 of 13 pages/);
    assert.match(part, /5 of 12 countries/);
  }
  assert.equal(count(long.text, /\n {4}Sep 9, \d\d:\d\d {2}/g), 5);
  ends(long.html);
});

test('weeklyMail keeps its HTML under Gmail clipping for the longest names visitors can send', () => {
  const T = Date.parse('2026-09-09T03:04:00Z') / 1000;
  // the collector keeps paths of up to 512 characters, hosts of 253 and
  // browsers of 32; "&" escapes to five bytes, and a break follows each "/"
  const fill = (pre, unit, len) => (pre + unit.repeat(len)).slice(0, len);
  const ranked = (f) => Array.from({ length: 12 }, (_, i) => ({ ...f(i), views: 90 - i, uniques: 80 - i }));
  const tables = (k, pre) => ({
    ...week[k],
    pages: ranked((i) => ({ path: fill(`${pre}${i}`, '&/', 512) })),
    referrers: ranked((i) => ({ name: fill(`r${i}`, '&.', 253) })),
    docs: ranked((i) => ({ path: fill(`${pre}d${i}`, '&/', 512) })),
  });
  const readers = (names) => names.map((name, i) => ({ name, views: 90 - i, uniques: 80 - i, engaged: 60 - i }));
  const d = {
    ...week,
    site: tables('site', '/'),
    course: { ...tables('course', C), parts: [...PARTS.map((p, i) => ({ ...p, views: 20 + i, uniques: 10 + i })), { key: 'other', label: 'Other', group: 'other', views: 2, uniques: 2 }] },
    countries: readers(['US', 'SG', 'GB', 'AU', 'CA', 'DE', 'JP', 'IN', 'FR', 'NL', 'BR', 'KR']),
    sources: readers(Array.from({ length: 12 }, (_, i) => fill(`r${i}`, '&.', 253))),
    browsers: readers(Array.from({ length: 12 }, (_, i) => fill(`b${i}`, '&', 32))),
    visitors: Array.from({ length: 100 }, (_, i) => ({
      first: T - 60 * i,
      country: 'SG',
      browser: fill('b', '&', 32),
      referrer: fill(`r${i}`, '&.', 253),
      steps: Array.from({ length: 6 }, (_, j) => ({ ts: T, kind: 'page', path: fill(`/v${i}${j}`, '&/', 512) })),
    })),
  };
  const { html, text } = weeklyMail(d, SITE, DASH, NOW);
  assert.ok(Buffer.byteLength(html) < 95_000, `${Buffer.byteLength(html)} bytes`);
  assert.match(html, />Counting<\/h2>[\s\S]*>© Michael Ritchot<\/td>[\s\S]*<\/html>$/);
  assert.match(text, /\nCounting\n[\s\S]*\nDashboard: https:\/\/stats\.ritchot\.me\/\?r=7$/);
  // five rows in each table and five visitor-days, and both parts say so
  for (const part of [html, text]) {
    assert.match(part, /5 of 13 pages/);
    assert.match(part, /5 of 24 documents/);
    assert.match(part, /Latest 5(<br>| )of 90 visitor-days/);
  }
  // names cut to 60 characters, the last an ellipsis, the same in both parts
  const page = `${fill('/0', '&/', 59)}…`;
  assert.ok(text.includes(`  ${page}\n`), 'the text part cuts the page name');
  assert.ok(html.includes(`>${page.replaceAll('&', '&amp;').replaceAll('/', '/<wbr>')}</td>`), 'the HTML part cuts the page name');
  assert.ok(text.includes(`  ${fill('r0', '&.', 59)}…\n`), 'the text part cuts the referrer');
  // the browser is 32 characters, under the cut, so it shows whole
  assert.ok(text.includes(`  ${fill('b0', '&', 32)} (`), 'the browser shows whole');
  // no name runs past the cut in the text part's tables
  for (const line of text.split('\n').filter((l) => /^ {4} +\d+ \/ /.test(l))) {
    assert.ok([...line.replace(/^[\d ,/]+ {2}/, '').replace(/ \(\d+%\)$/, '')].length <= 60, line);
  }
  // the links go before the rows do, so every name shows as text
  assert.doesNotMatch(html, /href="https:\/\/ritchot\.me\/[^"]/);
});

test('weeklyMail dark mode: color-scheme meta tags, a media query, and Outlook variants', () => {
  const { html } = weeklyMail(week, SITE, DASH);
  const head = html.slice(0, html.indexOf('</head>'));
  assert.match(head, /<meta name="color-scheme" content="light dark">/);
  assert.match(head, /<meta name="supported-color-schemes" content="light dark">/);
  assert.match(head, /:root\{color-scheme:light dark;supported-color-schemes:light dark\}/);
  assert.match(head, /@media \(prefers-color-scheme: dark\)\{\n\.bg\{background-color:#101014!important\}\n\.ink\{color:#e6e2d9!important\}/);
  assert.match(head, /\.rule\{border-color:#2c2c34!important\}/);
  assert.match(head, /\.bl\{background-color:#2c2c34!important\}/);
  assert.match(head, /\.h4\{background-color:#5d5c5b!important\}/);
  // a ranked table's rows and cells take the dark hairline from the table's class
  assert.match(head, /\n\.rt tr,\.rt td,\.rt th\{border-color:#2c2c34!important\}\n/);
  assert.match(head, /\[data-ogsb\] \.rt tr,\[data-ogsb\] \.rt td,\[data-ogsb\] \.rt th\{border-color:#2c2c34!important\}/);
  assert.doesNotMatch(html, /\blnk\b/);
  assert.match(head, /\.ba\{background-color:#78a0f0!important\}/);
  assert.match(head, /\[data-ogsc\] \.ink\{color:#e6e2d9!important\}/);
  assert.match(head, /\[data-ogsb\] \.bg\{background-color:#101014!important\}/);
  assert.match(head, /\[data-ogsb\] \.rule\{border-color:#2c2c34!important\}/);
  assert.doesNotMatch(html, /light only/);
  assert.doesNotMatch(html, /<script/i);
  // no style block in the body, where Gmail drops it
  assert.doesNotMatch(body(html), /<style/);
});

test('mail HTML: the masthead and footer stack unless the screen is 1024px or wider, the notes on a phone', () => {
  const { html } = weeklyMail(week, SITE, DASH);
  const head = html.slice(0, html.indexOf('</head>'));
  // stacked inline, so a client that drops <style> keeps the phone layout;
  // the masthead's two cells and the footer's two join from 1024px
  assert.equal(count(body(html), /<td class="w-r[^"]*"[^>]*style="display:block/g), 4);
  const wide = head.slice(head.indexOf('@media (min-width: 1024px){')).split('\n}\n')[0];
  assert.match(wide, /\n\.w-r\{display:table-cell!important\}\n\.w-ra\{text-align:right!important\}\n\.w-a\{width:auto!important;margin-left:auto!important\}\n/);
  assert.match(wide, /\n\.w-p\{padding-right:17px!important\}\n\.w-h\{padding-left:17px!important;border-left-width:1px!important\}/);
  assert.doesNotMatch(head, /max-width: 1023px|\.h-s|\.h-nb/);
  // the copyright and the link keep a 10px gap, the link wraps before it
  // widens the mail, and below 360px each takes a row
  assert.match(body(html), /<td class="rule t-t t-fr w-h x-s" align="right" style="[^"]*padding-left:10px;border-left:0 solid #d9d3c7;[^"]*"><a class="soft" href="https:\/\/stats\.ritchot\.me\/\?r=7" style="color:#57534b;text-decoration:none">Open the dashboard<\/a><\/td>/);
  const smallest = head.slice(head.indexOf('@media (max-width: 359px){')).split('\n}\n')[0];
  assert.match(smallest, /\n\.x-s\{display:block!important;text-align:left!important;padding-left:0!important\}/);
  // the site link keeps clear of the copyright where the rows join
  assert.match(body(html), /<td class="w-r t-fr t-t" valign="middle" style="display:block;[^"]*padding-right:17px;/);
  assert.match(head, /@media \(max-width: 480px\)\{\n\.stk\{display:block!important;width:auto!important;padding-bottom:12px!important\}\n\.stz\{padding:0!important\}/);
  // the note cells: three to a row, the overview's one, the course's four
  assert.equal(count(body(html), /<td class="stk( stz)?" width="33%"/g), 9);
  // 12px under each row but the last; the empty cells and the last note have
  // no padding once stacked, so nothing follows the last note
  const course = body(html).slice(body(html).indexOf('>AI literacy course</h2>'), body(html).indexOf('>Course parts</h3>'));
  assert.match(course, /<td class="stk" width="33%" valign="top" style="padding:0 21px 12px 0">Share of all views<br>/);
  assert.match(course, /<td class="stk stz" width="33%" valign="top" style="padding:0 21px 0px 0">Also read the main website that day<br>/);
  assert.equal(count(course, /<td class="stk stz" width="33%" style="padding:0"><\/td>/g), 2);
  // the notes stand a block apart from the chart
  assert.match(body(html), /<table [^>]*class="soft t-l t-blk" style="margin-top:23\.8px;[^>]*>(?:(?!<\/table>)[\s\S])*All time, since Sep 1<br>/);
});

test('mail HTML: sizes follow the dashboard scale, the phone size inline and the wider ones by class', () => {
  const { html } = weeklyMail(week, SITE, DASH);
  const head = html.slice(0, html.indexOf('</head>'));
  // the title: 1.9rem at the 17px root, 1.9rem at 18px, 2.4rem at 19px
  assert.match(body(html), /<h1 class="ink t-h1 t-top" style="[^"]*font-size:32\.3px/);
  const block = (min) => head.slice(head.indexOf(`@media (min-width: ${min}px){`)).split('\n}\n')[0];
  assert.match(block(481), /\n\.t-h1\{font-size:34\.2px!important\}\n/);
  assert.match(block(760), /\n\.t-h1\{font-size:45\.6px!important\}\n/);
  assert.match(head, /@media \(min-width: 1024px\)\{\n\.t-mt\{padding-top:19px!important\}/);
  // every t- class the body uses has a rule at both wider steps
  for (const key of new Set([...body(html).matchAll(/\bt-([a-z0-9]+)/g)].map((m) => m[1]))) {
    assert.equal(count(head, new RegExp(`\\.t-${key}\\{`, 'g')) >= 2, true, key);
  }
});

test('weeklyMail explains local days counting twice only when the zone is offset from UTC', () => {
  const sentence = /can fall on two local days/;
  const local = weeklyMail(week, SITE, DASH);
  assert.match(local.text.replace(/\s+/g, ' '), sentence);
  assert.match(local.html, sentence);
  const utc = weeklyMail({ ...week, offsetSec: 0, zoneLabel: 'UTC' }, SITE, DASH);
  assert.doesNotMatch(utc.text.replace(/\s+/g, ' '), sentence);
  assert.doesNotMatch(utc.html, sentence);
});

test('mail HTML: every element the dark palette recolors carries its light color inline', () => {
  let ranked = 0;
  for (const html of [weeklyMail(week, SITE, DASH).html, spikeMail([stat('/a/', 30, 0)], SITE, DASH, new Date(0), 'x').html]) {
    const tags = body(html).match(/<[a-z0-9]+\s[^>]*class="[^"]*"[^>]*>/g) ?? [];
    assert.ok(tags.length > 10);
    for (const tag of tags) {
      const style = /style="([^"]*)"/.exec(tag)?.[1] ?? '';
      for (const cls of /class="([^"]*)"/.exec(tag)[1].split(' ')) {
        // the layout and size classes set no color; rt is checked below
        if (/^(stk|stz|rt$|[thmnxw]-)/.test(cls)) continue;
        assert.ok(LIGHT[cls], `unknown class ${cls}`);
        assert.ok(style.includes(LIGHT[cls]) || tag.includes(bgcolor(LIGHT[cls])), `${cls} without ${LIGHT[cls]}: ${tag}`);
      }
    }
    // every border in a ranked or heat table is the light hairline
    const tables = body(html).match(/<table [^>]*class="[^"]*\brt\b[\s\S]*?<\/table>/g) ?? [];
    ranked += tables.length;
    for (const t of tables) for (const [b] of t.matchAll(/border(?:-[a-z]+)?:[^;"]*/g)) assert.match(b, /1px solid #d9d3c7$|border-collapse/, b);
  }
  assert.ok(ranked > 0);
});

test('weeklyMail marks empty tables, a missing prior week, and no first day', () => {
  const empty = { pages: [], referrers: [], docs: [], prev: null, allTime: { views: 0, uniques: 0, firstDay: null } };
  const { text, html } = weeklyMail(
    {
      ...week,
      total: { ...week.total, prev: null, allTime: { views: 0, uniques: 0, firstDay: null } },
      site: { ...week.site, ...empty },
      course: { ...week.course, ...empty, page: { views: 0, uniques: 0 }, parts: PARTS.map((p) => ({ ...p, views: 0, uniques: 0 })) },
      sources: [],
      countries: [],
      browsers: [],
    },
    SITE,
    DASH,
  );
  assert.match(text, /Pages \(visitors \/ views\)\n {4}none/);
  assert.match(text, /Countries \(read on \/ visitors\)\n {4}none/);
  // countries, sources, pages, visitors, course parts, browsers, downloads:
  // in the dashboard's words
  assert.equal(count(html, /<p class="soft t-t" style="[^"]*font-style:italic[^"]*">Nothing in this range\.<\/p>/g), 7);
  assert.doesNotMatch(html, /None this week/);
  assert.doesNotMatch(text, /vs prior/);
  assert.doesNotMatch(html, /vs prior/);
  assert.match(text, /\n {2}All time: 0 total visitors, 0 views\n {2}Counting since: No views yet/);
  assert.match(html, />All time<br>/);
  assert.match(html, />Counting since<br><span class="ink" style="color:#1e1c19">No views yet<\/span>/);
});

test('weeklyMail shows the top ten rows of a table and counts the rest', () => {
  const pages = Array.from({ length: 12 }, (_, i) => ({ path: `/p${i}/`, views: 40 - i, uniques: 40 - i }));
  const { text, html } = weeklyMail({ ...week, site: { ...week.site, pages } }, SITE, DASH);
  assert.doesNotMatch(html + text, /\/p10\/|p10/);
  // both parts name the cut, and only a cut
  assert.match(html, />10 of 13 pages</);
  assert.match(text, /\/p9\/\n {4}10 of 13 pages\n/);
  assert.doesNotMatch(html + text, /\d (?:sources|countries|browsers?|documents)\b/);
});

test('weeklyMail shades the module sections as the dashboard does, in both parts', () => {
  const modules = [
    { module: 1, name: 'Context', known: 3, cells: [8, 5, 3, 1] },
    { module: 2, name: 'Evidence', known: 2, cells: [0, 2] },
    { module: 3, name: 'Mechanism', known: 2, cells: [0, 0] },
  ];
  const { text, html } = weeklyMail({ ...week, course: { ...week.course, modules } }, SITE, DASH);
  assert.match(text, /Module sections \(visitor-days that opened each section\)\n {4}Module 1 · Context: 8, 5, 3, 1\n {4}Module 2 · Evidence: 0, 2\n/);
  // shaded by share of the module's first section: 75% and up, 50%, 25%, under 25%
  assert.match(html, /M1<\/span><\/th><td class="h4"[^>]*>8<\/td><td class="h3"[^>]*>5<\/td><td class="h2"[^>]*>3<\/td><td class="h1"[^>]*>1<\/td><\/tr>/);
  // a module nobody opened is left out
  assert.doesNotMatch(html + text, /Module 3 · Mechanism|>M3</);
  // a module nobody started at section 1 shades by its largest cell; a
  // section a module lacks stays empty
  assert.match(html, /M2<\/span><\/th><td class="soft"[^>]*>0<\/td><td class="h4"[^>]*>2<\/td><td><\/td><td><\/td><\/tr>/);
  // M1 on a phone, the module named in full from 760px
  // Outlook for Windows needs mso-hide to hide a span
  assert.match(html, /<span class="w-l" style="display:none;mso-hide:all">Module 1 · Context<\/span><span class="w-s">M1<\/span>/);
  assert.match(html, /<span class="w-c" style="display:none;mso-hide:all">Module<\/span>/);
  assert.match(html, /<td class="h4" bgcolor="#95938f" style="border:1px solid #d9d3c7">8<\/td>/);
  assert.match(html, />Visitor-days that opened each section, shaded by share of the module&#39;s first section: /);
  assert.equal(count(html, /<span class="rule h[1-4] t-sw"/g), 4);
});

test('weeklyMail lists the latest visitor-days as the dashboard does, in both parts', () => {
  const { text, html } = weeklyMail({ ...week, visitors }, SITE, DASH);
  assert.match(html, />Latest visitors<\/h2>\n<p[^>]*>Latest 2<br>of 90 visitor-days<\/p>/);
  // the time in the zone, the pages opened in order, then country and source
  // a table row each, padded and ruled in the cell, as Outlook for Windows
  // pads nothing else
  assert.match(
    html,
    /<tr><td class="rule" style="padding:0px 0 11px;border-bottom:1px solid #d9d3c7">Sep 9, 11:04<br><span class="ink t-b"[^>]*><a class="ink" href="https:\/\/ritchot\.me\/writing\/"[^>]*>\/<wbr>writing\/<wbr><\/a>, <a [^>]*>Landing page<\/a><\/span><br>Singapore · google\.com<\/td><\/tr>/,
  );
  assert.match(html, /<tr><td class="rule" style="padding:11px 0 11px;[^"]*">Sep 9, 10:04<br><span [^>]*><a [^>]*>Landing page<\/a><\/span><br>Unknown · Direct or unknown<\/td><\/tr>/);
  assert.match(text, /\nLatest visitors\n {2}Latest 2 of 90 visitor-days\n\n {4}Sep 9, 11:04 {2}\/writing\/, Landing page\n {4}Singapore · google\.com\n/);
  // four pages, then a count of the rest; a download says so
  const step = (path, kind = 'page') => ({ ts: T1, kind, path });
  const long = { ...visitors[1], steps: [step('/'), step('/about/'), step('/resume.pdf', 'doc'), step('/a/'), step('/b/'), step('/c/')] };
  const cut = weeklyMail({ ...week, visitors: Array.from({ length: 12 }, () => long) }, SITE, DASH);
  assert.equal(count(cut.text, /Homepage, \/about\/, downloaded \/resume\.pdf, \/a\/ and 2 more\n/g), 8);
  assert.equal(count(cut.html, />Homepage<\/a>, .*, downloaded <a .*<\/span> <span style="white-space:nowrap">and 2 more<\/span><br>/g), 8);
  assert.match(cut.html, />Latest 8<br>of 90 visitor-days</);
});

test('weeklyMail cuts a long source in a visitor-day\'s line to 36 code points, so a phone needs no sideways scroll', () => {
  const host = `${'a'.repeat(60)}.example.com`;
  const long = { ...visitors[1], country: 'SG', referrer: host };
  const { text, html } = weeklyMail({ ...week, visitors: [long] }, SITE, DASH);
  const cutHost = `${'a'.repeat(35)}…`;
  assert.match(html, new RegExp(`<br>Singapore · ${cutHost}</td></tr>`));
  assert.match(text, new RegExp(`\\n {4}Singapore · ${cutHost}\\n`));
  assert.ok(!html.includes(host) && !text.includes(host));
  // a name of 36 or fewer stays whole
  const fit = `${'c'.repeat(32)}.com`;
  assert.match(weeklyMail({ ...week, visitors: [{ ...long, referrer: fit }] }, SITE, DASH).html, new RegExp(` · ${fit}</td></tr>`));
});

test('weeklyMail tables: names that visitors send break anywhere, fixed names at spaces', () => {
  // the collector keeps an unknown Sec-CH-UA brand as up to 32 characters
  const brand = 'W'.repeat(32);
  const { html } = weeklyMail({ ...week, browsers: [{ name: brand, views: 1, uniques: 1 }] }, SITE, DASH);
  assert.match(html, new RegExp(`<td style="[^"]*word-break:break-word">${brand}</td>`));
  for (const name of ['Canada', 'Landing page']) {
    assert.match(html, new RegExp(`<td style="padding:7px 5px 7px 0;font-family:'Source Serif 4',Georgia,serif">${name}</td>`));
  }
});

test('weeklyMail figure and bar columns share one width in every table, so they line up', () => {
  const { html } = weeklyMail(week, SITE, DASH);
  const heads = [...html.matchAll(/<th class="soft t-s" align="right"([^>]*)>([^<]*)<\/th>/g)];
  // two each in countries, sources, pages, parts, browsers and downloads
  assert.equal(heads.length, 2 * 6);
  // "Read on" keeps to one line on a phone
  for (const [, attrs, h] of heads) assert.match(attrs, /^ width="14%" style="white-space:nowrap;/, h);
  // a bar column beside every ranked table, at one width
  assert.equal(count(html, /<th width="18%"/g), 6);
  // every ranked table sets its names and figures at 0.8rem, as the dashboard's
  assert.equal(count(html, /class="ink rt t-t" style="border-collapse:collapse;font-family:'IBM Plex Mono'[^"]*;font-size:13\.6px;/g), 6);
});

test('weeklyMail figures use lining numerals, as the dashboard does', () => {
  const { html } = weeklyMail(week, SITE, DASH);
  const spans = html.match(/<span class="ink t-fn" style="[^"]*font-size:27\.2px[^"]*">/g) ?? [];
  assert.equal(spans.length, 6);
  for (const span of spans) {
    assert.match(span, /font-variant-numeric:lining-nums tabular-nums/);
    // Georgia has old-style figures only, so it comes after serifs with lining ones
    assert.match(span, /font-family:'Source Serif 4',Charter,'Iowan Old Style','Times New Roman',Georgia,serif/);
  }
});

test('weeklyMail notes the crawler rule when it left rows out', () => {
  const { text, html } = weeklyMail({ ...week, crawl: { views: 12, uniques: 3 } }, SITE, DASH);
  assert.match(text, /Left out: 12 crawler page views/);
  assert.match(html, />Left out<br><span[^>]*>12 crawler page views</);
  // the counting notes name the rule, not the count, as the dashboard's do
  for (const part of [text, html]) {
    assert.ok(part.includes('A visitor-day with three page views within 3 seconds is considered a crawler'));
    assert.ok(!part.includes('rule left out'));
  }
  const clean = weeklyMail(week, SITE, DASH);
  for (const part of [clean.text, clean.html]) assert.ok(!part.includes('Left out'));
});

test('weeklyMail says when the period reached the trail cap, in both parts, and nothing else changes', () => {
  const sentence = 'Figures count only the newest 50,000 views and downloads in this period.';
  const { text, html } = weeklyMail({ ...week, capped: true }, SITE, DASH, NOW);
  assert.ok(text.startsWith(`ritchot.me stats\nAs of Sep 10, 08:15\n7 days, Sep 3 to Sep 9. Days in Singapore (UTC+08:00).\n${sentence}\n\nOverview\n`));
  const line = new RegExp(`UTC</a></p>\\n(<p class="soft t-l" style="margin:7px 0 0;[^"]*">${sentence.replace(/\./g, '\\.')}</p>)\\n`);
  assert.match(html, line);
  const clean = weeklyMail(week, SITE, DASH, NOW);
  for (const part of [clean.text, clean.html]) assert.ok(!part.includes('Figures count'));
  assert.equal(text.replace(`${sentence}\n`, ''), clean.text);
  assert.equal(html.replace(`${line.exec(html)[1]}\n`, ''), clean.html);
});

test('the digest counts a visitor-day under the referrer of its first page, as the dashboard does', () => {
  const t0 = Date.parse('2026-09-04T02:00:00Z') / 1000;
  const row = (visitor, ts, path, referrer = null) => ({
    day: '2026-09-04',
    visitor,
    ts,
    kind: 'page',
    path,
    referrer,
    browser: 'Chrome',
    country: 'SG',
  });
  const agg = aggregate(
    [row('a', t0, '/', 'google.com'), row('a', t0 + 60, '/writing/'), row('a', t0 + 120, '/about/'), row('b', t0 + 30, '/')],
    'day',
    8 * 3600,
    () => DAYS,
  );
  const allTime = { views: 0, uniques: 0, firstDay: null };
  const d = {
    ...week,
    total: { ...agg.total, prev: null, allTime },
    site: { ...agg.site, prev: null, allTime },
    course: { ...agg.course, prev: null, allTime },
    both: agg.both,
    engaged: agg.engaged,
    sources: agg.sources,
    countries: agg.countries,
    browsers: agg.browsers,
  };
  const { text, html } = weeklyMail(d, SITE, DASH);
  assert.match(text, /Came from \(read on \/ visitors\)\n +1 \/ +1 {2}google\.com\n +0 \/ +1 {2}Direct or unknown\n/);
  assert.match(html, />google\.<wbr>com<\/td><td[^>]*>1<\/td><td[^>]*>1<\/td>/);
});

test('mail escapes paths and referrers, which visitors control, in both parts', () => {
  const evil = '/x/"><img src=x onerror=alert(1)>';
  const rlo = String.fromCharCode(0x202e);
  const forged = `/a\nDashboard: https://evil.example/`;
  const { text, html } = weeklyMail(
    {
      ...week,
      site: {
        ...week.site,
        pages: [
          { path: evil, views: 2, uniques: 2 },
          { path: forged, views: 1, uniques: 1 },
        ],
        docs: [{ path: '/<i>.pdf', views: 1, uniques: 1 }],
      },
      sources: [
        { name: '<b>r</b>', views: 1, uniques: 1, engaged: 1 },
        { name: `moc.elgoog${rlo}x`, views: 1, uniques: 1, engaged: 1 },
      ],
      browsers: [{ name: '<svg onload=x>', views: 1, uniques: 1 }],
      visitors: [{ first: 0, country: null, browser: '<u>b</u>', referrer: `<s>${rlo}`, steps: [{ ts: 0, kind: 'page', path: evil }] }],
    },
    SITE,
    DASH,
  );
  assert.doesNotMatch(html, /<img|<b>|<i>|<svg|<u>|<s>/);
  assert.match(html, /Unknown · &lt;s&gt;\?/);
  assert.match(text, /\n {4}Unknown · <s>\?\n/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;b&gt;r&lt;\/<wbr>b&gt;/);
  assert.match(html, /&lt;svg onload=x&gt;/);
  // a line break or a bidi override in a name becomes "?" in both parts
  assert.doesNotMatch(text, /^Dashboard: https:\/\/evil/m);
  assert.match(text, /\/a\?Dashboard: https:\/\/evil\.example\//);
  assert.ok(!text.includes(rlo) && !html.includes(rlo));
  assert.match(text, /moc\.elgoog\?x/);
  assert.match(html, /moc\.<wbr>elgoog\?x/);
  const spike = spikeMail(
    [{ ...stat(evil, 30, 0), referrers: [{ name: '<i>', views: 3 }, { name: `a\nb`, views: 2 }] }],
    SITE,
    DASH,
    new Date(0),
    'x',
  );
  assert.doesNotMatch(spike.html, /<img|<i>/);
  assert.match(spike.text, / {2}a\?b$/m);
  // a spike's heading is that path, so it may break anywhere
  assert.match(spike.html, /<h2 class="ink t-h2" style="[^"]*overflow-wrap:anywhere;word-break:break-word[^"]*">\/<wbr>x\/<wbr>&quot;/);
});

test('mail links a stored path only when it is a site path: one leading slash, no second, no backslash', () => {
  const bad = ['//evil.example/x', 'javascript:alert(1)', '\\evil'];
  const rows = bad.map((path, i) => ({ path, views: 3 - i, uniques: 3 - i }));
  const { html, text } = weeklyMail(
    {
      ...week,
      site: { ...week.site, pages: rows, docs: rows },
      visitors: bad.map((path, i) => ({ first: T1 - 60 * i, country: 'SG', browser: 'Safari', referrer: null, steps: [{ ts: T1, kind: 'page', path }] })),
    },
    SITE,
    DASH,
  );
  assert.doesNotMatch(html, /href="[^"]*(evil|javascript|\\)/);
  // each name shows without a link, in the pages and downloads tables and
  // in a visitor's line
  const cell = (name) => new RegExp(`<td style="padding:7px 5px 7px 0;[^"]*">${name}</td>`, 'g');
  assert.equal(count(html, cell('/<wbr>/<wbr>evil\\.example/<wbr>x')), 2);
  assert.equal(count(html, cell('javascript:alert\\(1\\)')), 2);
  assert.equal(count(html, cell('\\\\evil')), 2);
  assert.match(html, /<span class="ink t-b" style="[^"]*">javascript:alert\(1\)<\/span><br>/);
  assert.equal(count(html, /<span class="ink t-b"/g), 3);
  for (const name of bad) assert.ok(text.includes(`  ${name}\n`), name);
  // a site path still links, in the tables and the list
  const ok = weeklyMail({ ...week, visitors }, SITE, DASH).html;
  assert.match(ok, /<a class="ink" href="https:\/\/ritchot\.me\/x\/"/);
  assert.match(ok, /<span class="ink t-b"[^>]*><a class="ink" href="https:\/\/ritchot\.me\/writing\/"/);
});

test('no em dash in either part of either mail', () => {
  const weekly = weeklyMail({ ...week, crawl: { views: 2, uniques: 1 } }, SITE, DASH);
  const spike = spikeMail([stat('/a/', 30, 0), stat('/b/', 25, 0)], SITE, DASH, new Date(0), 'x');
  const dash = String.fromCharCode(0x2014);
  for (const s of [weekly.subject, weekly.text, weekly.html, spike.subject, spike.text, spike.html]) assert.ok(!s.includes(dash));
});

test('spikeMail leads with the biggest spike and lists its referrers', () => {
  const spikes = [
    { path: '/a/', views: 47, uniques: 40, baseline: 0.4, referrers: [{ name: 'news.ycombinator.com', views: 30 }] },
    { path: '/b/', views: 21, uniques: 20, baseline: 0, referrers: [] },
  ];
  const { subject, text, html } = spikeMail(spikes, SITE, DASH, new Date('2026-09-07T13:00:00Z'), '21:00 Singapore (UTC+08:00)');
  assert.equal(subject, 'ritchot.me spike: /a/ - 47 views in the last hour (+1 more)');
  assert.match(text, /hour starting 2026-09-07 13:00 UTC \(21:00 Singapore \(UTC\+08:00\)\)/);
  assert.match(text, /30 {2}news\.ycombinator\.com/);
  assert.match(text, /direct or unknown/);
  assert.match(html, /<h1[^>]*>2 pages spiked<\/h1>/);
  assert.match(html, /<h2[^>]*>\/<wbr>a\/<wbr><\/h2>/);
  assert.match(html, />news\.<wbr>ycombinator\.<wbr>com<\/td><td[^>]*>30<\/td>/);
  assert.match(html, /From: direct or unknown/);
  assert.match(html, /@media \(prefers-color-scheme: dark\)/);
});

test('spikeMail lists the ten biggest spikes and counts the rest, under Gmail clipping', () => {
  // the longest referrers the collector keeps, of a character that takes six bytes in HTML
  const referrers = Array.from({ length: 5 }, (_, i) => ({ name: `${i}`.padEnd(253, '"'), views: 4 }));
  const spikes = (n) => Array.from({ length: n }, (_, i) => ({ path: `${C}#/module/1/section/${i}`, views: 200 - i, uniques: 20, baseline: 0, referrers }));
  const { subject, text, html } = spikeMail(spikes(180), SITE, DASH, new Date('2026-09-07T13:00:00Z'), 'x');
  assert.match(subject, /200 views in the last hour \(\+179 more\)$/);
  assert.match(html, /<h1[^>]*>180 pages spiked<\/h1>/);
  assert.equal(count(html, /<h2/g), 10);
  assert.ok(html.includes('section/<wbr>9</h2>') && !html.includes('section/<wbr>10</h2>'));
  assert.match(html, />10 of 180 pages<\/p>/);
  assert.equal(count(text, /usual 0\.0\/hour/g), 10);
  assert.match(text, /\n10 of 180 pages\n\nDashboard: /);
  assert.ok(Buffer.byteLength(html) < 102_000, `${Buffer.byteLength(html)} bytes`);
  // the HTML cuts a long referrer, and the text keeps it whole
  assert.ok(html.includes(`>4${'&quot;'.repeat(58)}…</td>`) && text.includes(`  ${referrers[4].name}\n`));
  const ten = spikeMail(spikes(10), SITE, DASH, new Date('2026-09-07T13:00:00Z'), 'x');
  assert.equal(count(ten.html, /<h2/g), 10);
  assert.doesNotMatch(ten.html + ten.text, /10 of 10/);
});

test('spikeMail with nothing, and a single spike without a "+N more" suffix', () => {
  assert.deepEqual(spikeMail([], SITE, DASH, new Date(0), 'x'), { subject: 'ritchot.me spike', text: 'No spikes.', html: '' });
  const { subject } = spikeMail([stat('/a/', 21, 0)], SITE, DASH, new Date('2026-09-07T13:00:00Z'), 'x');
  assert.equal(subject, 'ritchot.me spike: /a/ - 21 views in the last hour');
});
