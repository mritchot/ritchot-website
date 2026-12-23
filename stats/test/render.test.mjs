import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barChart, heatStep, niceMax, perDayTable, renderDashboard, visitorList } from '../src/render.ts';
import { MODULES, PARTS } from '../src/sections.ts';

const C = '/courses/ai-literacy/';
const series = [
  { label: '2026-09-01', views: 10, uniques: 7 },
  { label: '2026-09-02', views: 0, uniques: 0 },
  { label: '2026-09-03', views: 30, uniques: 20 },
];
const VIEWS = { course: [4, 0, 12], views: [10, 0, 30] };
const sectionSeries = (k) => series.map(({ label }, i) => ({ label, views: VIEWS[k][i], uniques: Math.round(VIEWS[k][i] * 0.6) }));

const dashboard = {
  period: { since: '2026-09-01', until: '2026-09-08' },
  unit: 'day',
  total: {
    page: { views: 100, uniques: 70 },
    doc: { views: 3, uniques: 3 },
    prev: { views: 80, uniques: 50 },
    series,
    allTime: { views: 1000, uniques: 700, firstDay: '2026-08-01' },
  },
  site: {
    pages: [{ path: '/writing/<b>x</b>/', views: 60, uniques: 40 }],
    docs: [{ path: '/resume.pdf', views: 2, uniques: 2 }],
  },
  course: {
    page: { views: 40, uniques: 30 },
    doc: { views: 1, uniques: 1 },
    prev: { views: 30, uniques: 20 },
    series: sectionSeries('course'),
    allTime: { views: 400, uniques: 280, firstDay: '2026-08-20' },
    pages: [
      { path: `${C}#/module/3`, views: 20, uniques: 12 },
      { path: C, views: 15, uniques: 15 },
    ],
    referrers: [{ name: 'linkedin.com', views: 10, uniques: 9 }],
    docs: [{ path: `${C}needs-analysis/learner-persona.pdf`, views: 1, uniques: 1 }],
    parts: PARTS.map((p, i) => ({ ...p, views: 20 - i, uniques: 13 - i })),
    modules: MODULES.map((m, i) => ({
      module: i + 1,
      name: m.name,
      cells: Array.from({ length: m.sections }, (_, s) => Math.max(0, 40 - 10 * i - s * 3)),
    })),
  },
  both: 5,
  engaged: 35,
  sources: [
    { name: '', views: 60, uniques: 45, engaged: 20 },
    { name: 'news.ycombinator.com', views: 20, uniques: 15, engaged: 3 },
    { name: 'linkedin.com', views: 10, uniques: 10, engaged: 12 },
  ],
  countries: [
    { name: 'SG', views: 60, uniques: 40, engaged: 25 },
    { name: 'US', views: 40, uniques: 30, engaged: 10 },
  ],
  browsers: [{ name: 'Chrome', views: 60, uniques: 40, engaged: 25 }],
  crawl: { views: 0, uniques: 0 },
  zoneLabel: 'Singapore (UTC+08:00)',
  offsetSec: 8 * 3600,
  visitors: [],
  capped: false,
};

// 2026-09-07 21:04 in Singapore
const NOW = Date.parse('2026-09-07T13:04:00Z') / 1000;
const newsletter = { active: 1234, unconfirmed: 2, joined: 9, left: 3, prev: { joined: 6, left: 3 }, since: Date.parse('2026-08-31T16:00:00Z') / 1000 };
const render = (d, range = '7', tz = 'local', n = newsletter) =>
  renderDashboard(d, range, 'ritchot.me', '2026-09-07', tz, 'Singapore (UTC+08:00)', NOW, n);

/** The CSP is style-src 'self' and script-src 'self': nothing inline, ever. */
const assertCspClean = (html) => {
  assert.doesNotMatch(html, /<style[\s>]/i);
  assert.doesNotMatch(html, /<[^>]*\sstyle=/i);
  assert.doesNotMatch(html, /<script(?! src="\/(?:theme|contents)\.js")/);
  assert.doesNotMatch(html, /<[^>]*\son[a-z]+=/i);
  assert.doesNotMatch(html, /<[^>]*href="javascript:/i);
};

/** One section of the page, by id. */
const part = (html, id) => {
  const from = html.indexOf(`<section id="${id}"`);
  return html.slice(from, html.indexOf('</section>', from));
};

const count = (html, re) => (html.match(re) ?? []).length;

test('niceMax steps through 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10', () => {
  assert.equal(niceMax(249), 250);
  assert.equal(niceMax(251), 300);
  assert.equal(niceMax(30), 30);
  assert.equal(niceMax(31), 40);
  assert.equal(niceMax(110), 120);
  assert.equal(niceMax(1), 1);
  assert.equal(niceMax(0), 1);
});

test('barChart draws one visitors bar per point with a hover title, and labels itself', () => {
  const opts = { id: 'site-chart', title: 'Main website: visitors per day', desc: 'Peak 18 visitors on Sep 3.' };
  const svg = barChart(sectionSeries('views'), 'day', opts);
  assert.equal(count(svg, /<g><title>/g), 3);
  assert.match(svg, /Thu, Sep 3, 2026: 18 visitors, 30 views/);
  assert.doesNotMatch(svg, /class="v"/);
  assert.equal(count(svg, /class="u"/g), 2);
  // the scale follows visitors, the bars drawn: a peak of 18 tops out at 20
  assert.match(svg, /<div class="y" aria-hidden="true"><span>20<\/span><span>10<\/span><span>0<\/span><\/div>/);
  assert.match(svg, /preserveAspectRatio="none"/);
  assert.match(svg, /role="img" aria-labelledby="site-chart-title" aria-describedby="site-chart-desc"/);
  assert.match(svg, /<title id="site-chart-title">Main website: visitors per day<\/title><desc id="site-chart-desc">Peak 18 visitors on Sep 3\.<\/desc>/);
  assert.doesNotMatch(svg, /<text/);
  // one x slot per bar; with three days every bar is labeled
  assert.match(svg, /<div class="x" aria-hidden="true"><span>Sep 1<\/span><span class="alt">Sep 2<\/span><span>Sep 3<\/span><\/div>/);
  assert.equal(count(barChart([], 'day', opts), /<g>/g), 0);
  assert.match(barChart(sectionSeries('views'), 'day', { ...opts, tone: 'ai' }), /<div class="chart ai">/);
});

test('barChart: the running bucket is shaded', () => {
  const svg = barChart(sectionSeries('views'), 'day', { id: 'a', title: 't', desc: 'd', partial: true });
  assert.match(svg, /<g><title>Thu, Sep 3, 2026: 18 visitors, 30 views<\/title><rect class="u partial"/);
  assert.equal(count(svg, /partial/g), 1);
});

test('barChart: the half line is labeled only with a whole number', () => {
  const pts = (v) => [{ label: '2026-09-01', views: v, uniques: v }];
  assert.match(barChart(pts(15), 'day', { id: 'a', title: 't', desc: 'd' }), /<span>15<\/span><span><\/span><span>0<\/span>/);
  assert.match(barChart(pts(0), 'day', { id: 'b', title: 't', desc: 'd' }), /<span>1<\/span><span><\/span><span>0<\/span>/);
  assert.match(barChart(pts(16), 'day', { id: 'c', title: 't', desc: 'd' }), /<span>20<\/span><span>10<\/span><span>0<\/span>/);
  // the half line itself stays
  assert.equal(count(barChart(pts(15), 'day', { id: 'd', title: 't', desc: 'd' }), /class="grid"/g), 3);
});

test('barChart: two monthly bars stay narrow', () => {
  const months = [
    { label: '2026-11', views: 5, uniques: 4 },
    { label: '2026-12', views: 7, uniques: 6 },
  ];
  const widths = [...barChart(months, 'month', { id: 'a', title: 't', desc: 'd' }).matchAll(/width="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(widths, [57, 57]);
});

test('barChart x labels: every 7th of 30 days counted back from the last, every 14th of 90', () => {
  const pts = (n) => Array.from({ length: n }, (_, i) => ({ label: `2026-09-${String((i % 28) + 1).padStart(2, '0')}`, views: 1, uniques: 1 }));
  const labeled = (svg) => [...svg.matchAll(/<span(?: class="alt")?>([^<]+)<\/span>/g)].length;
  const thirty = barChart(pts(30), 'day', { id: 'a', title: 't', desc: 'd' });
  assert.equal(count(thirty.split('<div class="x"')[1], /<span/g), 30);
  assert.equal(labeled(thirty.split('<div class="x"')[1]), 5);
  const ninety = barChart(pts(90), 'day', { id: 'b', title: 't', desc: 'd' }).split('<div class="x"')[1];
  assert.equal(labeled(ninety), 7);
  assert.equal(count(ninety, /class="alt"/g), 3);
  // only labels 14 days apart carry the step their wider-phone rule needs
  assert.ok(ninety.startsWith(' data-step="14"'));
  assert.ok(thirty.split('<div class="x"')[1].startsWith(' aria-hidden'));
});

test('perDayTable lists newest first with full dates, in the columns given', () => {
  const html = perDayTable(series, 'day', [
    ['Visitors', (p) => p.uniques],
    ['Views', (p) => p.views],
  ]);
  assert.match(html, /<details class="per-day"><summary class="label">Per day<\/summary>/);
  assert.match(html, /<th>Day<\/th><th class="n">Visitors<\/th><th class="n">Views<\/th>/);
  assert.match(html, /<tbody><tr><th scope="row" class="name">Thu, Sep 3, 2026<\/th><td class="n">20<\/td><td class="n">30<\/td>/);
});

test('renderDashboard escapes content and never emits inline style or script', () => {
  const html = render(dashboard);
  assert.doesNotMatch(html, /<b>x<\/b>/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assertCspClean(html);
  assert.match(html, /href="\/\?r=7&tz=utc"[^>]*>UTC</);
  assert.match(html, /aria-current="true">Singapore \(UTC\+08:00\)</);
  // the theme control sits in the footer after the copyright; the mark sits
  // in the home link, hidden from assistive technology
  assert.match(
    html,
    /<p class="rights">© Michael Ritchot<\/p><button class="theme-toggle" type="button" aria-label="Theme: Auto\. Activate for Light\.">Theme <span class="theme-state">Auto<\/span><\/button><\/div><\/div><\/footer>/,
  );
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/favicon.svg">\n<link rel="apple-touch-icon" href="\/apple-touch-icon.png">/);
  assert.match(html, /<a class="home" href="https:\/\/[^"]+\/"><svg class="mark" viewBox="19 -652 1229 652" width="65" height="34" aria-hidden="true"><path fill="currentColor" d="M19 0L/);
  assert.doesNotMatch(html, /<header>[\s\S]*theme-toggle[\s\S]*<\/header>/);
  assert.doesNotMatch(html, /<form/);
  assert.match(html, /<body>\n<a class="skip-link" href="#main">Skip to content<\/a>\n<header>/);
  assert.match(html, /<main id="main"/);
  assert.match(html, /<nav class="sections" aria-label="Range">/);
  assert.match(html, /aria-current="page">7 days/);
  assert.match(html, /<span class="name">Michael Ritchot<\/span><span class="role">AI Lead<\/span>/);
  assert.match(html, /\+40% <span class="nw">vs prior period<\/span>/);
  // seven days in the period, so 70 is 10 a day
  assert.match(
    html,
    /<p class="k label">Total visitors<\/p><p class="n">70<\/p><p class="d label"><span class="nw">10 per day<\/span>&nbsp;· \+40% <span class="nw">vs prior period<\/span><\/p>/,
  );
  // 35 of the 70 opened a page beyond the homepage
  assert.match(html, /<p class="k label">Read past the homepage<\/p><p class="n">35<\/p><p class="d label"><span class="nw">50% of visitors<\/span><\/p>/);
  // downloads repeat no unique count equal to the count
  assert.match(html, /<p class="k label">Downloads<\/p><p class="n">1<\/p><p class="d label"><\/p>/);
  assert.match(html, /someone who reads on three days counts three times/);
  assert.match(html, /<em>Direct or unknown<\/em>/);
  assert.doesNotMatch(html, /Left out/);
  assert.doesNotMatch(html, /[Ff]eed/);
  assert.match(html, /<h3 class="label">Downloads<\/h3>/);
  assert.match(html, /after the reader scrolls, taps, types, or moves the pointer/);
  assert.match(html, /As of Sep 7, 21:04/);
  assert.match(html, /7 days, Sep 1 to Sep 7/);
  assert.match(html, /© Michael Ritchot/);
  assert.doesNotMatch(html, /scholaval/i);
});

test('sections: ids in reading order, seven contents links in the rail and inline', () => {
  const html = render(dashboard);
  const ids = [...html.matchAll(/<section id="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['overview', 'from', 'read', 'visitors', 'course', 'more', 'counting']);
  // the pages table links the course too
  for (const id of ids) assert.equal(count(html, new RegExp(`<li><a href="#${id}">`, 'g')), 2, id);
  assert.match(html, /<ol class="spine">/);
  assert.match(html, /<script src="\/contents\.js" defer><\/script>/);
  assert.match(html, /<summary class="label">Contents<\/summary>/);
  assert.match(html, /<h2 id="course-h">AI literacy course<\/h2><p class="note label"><span>\/courses\/ai-literacy\/<\/span><\/p>/);
  // the last three sections fold behind a line that sums them up
  for (const [id, summary] of [['course', '30 visitors, 40 views'], ['more', '1 browser, 3 downloads'], ['counting', 'How these figures are counted']]) {
    assert.ok(part(html, id).includes(`<details class="more"><summary class="label">${summary}</summary>`), id);
  }
  assert.match(html, /<dt>All time, since Aug 1<\/dt><dd><span>700 total visitors<\/span><span>1,000 views<\/span><\/dd>/);
  assert.match(html, /<dt>Also read the main website that day<\/dt><dd>5 of 30 visitor-days<\/dd>/);
  assert.match(html, /<dt>Counting since<\/dt><dd>Aug 20<\/dd>/);
});

test('where readers are: countries and sources, the most who read on first', () => {
  const from = part(render(dashboard), 'from');
  const rows = [...from.matchAll(/class="name">(.*?)<\/th><td class="n">(\d+)<\/td><td class="n">(\d+)<\/td>/g)].map((m) => m.slice(1));
  assert.deepEqual(rows, [
    ['Singapore', '25', '40'],
    ['United States', '10', '30'],
    ['<em>Direct or unknown</em>', '20', '45'],
    ['linkedin.<wbr>com', '12', '10'],
    ['news.<wbr>ycombinator.<wbr>com', '3', '15'],
  ]);
  assert.doesNotMatch(from, /opened any page/);
});

test('what they read: the main website\'s pages with the course as one row', () => {
  const pages = [
    { path: '/', views: 50, uniques: 50 },
    { path: '/resume/', views: 9, uniques: 9 },
  ];
  const names = (d) => [...part(render(d), 'read').matchAll(/class="name">(.*?)<\/th>/g)].map((m) => m[1]);
  const d = { ...dashboard, site: { ...dashboard.site, pages } };
  assert.deepEqual(names(d), [
    '<a href="https://ritchot.me/">Homepage</a>',
    '<a href="#course">AI literacy course</a>',
    '<a href="https://ritchot.me/resume/">/<wbr>resume/<wbr></a>',
  ]);
  // no row for a course nobody opened
  assert.equal(names({ ...d, course: { ...d.course, page: { views: 0, uniques: 0 } } }).length, 2);
});

test('charts carry unique title and desc ids, and a per-day table beneath', () => {
  const html = render(dashboard);
  for (const id of ['overview-chart', 'course-chart']) {
    assert.equal(count(html, new RegExp(`id="${id}-title"`, 'g')), 1, id);
    assert.equal(count(html, new RegExp(`id="${id}-desc"`, 'g')), 1, id);
  }
  assert.match(
    html,
    /<desc id="overview-chart-desc">Visitors per day, Sep 1 to Sep 7\. Peak 20 visitors on Sep 3\. The last bar is today\.<\/desc>/,
  );
  assert.match(html, /<desc id="course-chart-desc">AI literacy course: visitors per day, Sep 1 to Sep 7\. Peak 7 visitors on Sep 3\./);
  assert.equal(count(html, /<details class="per-day">/g), 2);
  // every chart outlines its running bucket and names it in its legend
  assert.equal(count(html, /class="u partial"/g), 2);
  assert.equal(count(html, /today<\/span><\/p>/g), 2);
  // the whole site in indigo, the course in ink, chart and legend alike
  const course = part(html, 'course');
  assert.match(part(html, 'overview'), /<div class="chart ai">.*<i class="sw u ai"><\/i>visitors<\/span> <span class="key"><i class="sw out ai"><\/i>today/);
  assert.match(course, /<div class="chart">.*<i class="sw u"><\/i>visitors<\/span> <span class="key"><i class="sw out ink"><\/i>today/);
  assert.doesNotMatch(html, /to date/);
  // figures and trend share one block, as in the overview
  assert.match(html, /<div class="blk span"><div class="body"><div class="figs">.*?<figure class="trend"><figcaption><h3 class="label">Visitors per day<\/h3>/);
});

test('course: parts in course order in two groups, module heat table, readable route labels', () => {
  const html = render(dashboard);
  assert.match(html, /<th scope="rowgroup" colspan="4">Course<\/th>/);
  assert.match(html, /<th scope="rowgroup" colspan="4">For decision-makers<\/th>/);
  assert.ok(html.indexOf('>Landing page<') < html.indexOf('>Module 1 · Context<'));
  assert.ok(html.indexOf('>Refresher<') < html.indexOf('>The needs analysis<'));
  assert.doesNotMatch(html, />Other</);
  assert.match(html, /<table class="heat">/);
  assert.match(
    html,
    /<th scope="row"><span class="mword">Module <\/span><span class="mabbr" aria-hidden="true">M<\/span>3<span class="mname"> · Mechanism<\/span><\/th>/,
  );
  // a visible "Section" over the number row
  assert.match(html, /<th scope="col" rowspan="2" class="corner"><span class="mword">Module<\/span><\/th><th colspan="11" class="secs">Section<\/th><\/tr><tr><th scope="col" class="n">1<\/th>/);
  assert.match(html, /<td class="n h4">40<\/td>/);
  assert.match(html, /<td class="n h0">0<\/td>/);
  // module 1 has 8 sections in an 11-column table; 19 of its first 40 is under half
  assert.match(html, /<td class="n h2">19<\/td><td class="none"><\/td><td class="none"><\/td><td class="none"><\/td><\/tr>/);
  // each row shades by its own first section: module 4 starts at 10, its full step
  assert.match(html, /M<\/span>4<span class="mname"> · Application<\/span><\/th><td class="n h4">10<\/td><td class="n h3">7<\/td><td class="n h2">4<\/td><td class="n h1">1<\/td>/);
  assert.match(html, /shaded by share of the module's first section/);
  assert.match(html, /<summary class="label">All 2 routes<\/summary>/);
  assert.match(html, /<a href="https:\/\/ritchot\.me\/courses\/ai-literacy\/#\/module\/3">Module 3 · Mechanism<\/a>/);
  // labels break after each slash
  assert.match(html, />needs-analysis\/<wbr>learner-persona\.pdf<\/a>/);
});

test('heatStep: a quarter of the first section to a shade, or of the largest cell when nobody started there', () => {
  const steps = (cells) => cells.map((v) => heatStep(v, cells));
  assert.deepEqual(steps([100, 120, 75, 74, 50, 49, 25, 24, 0]), [4, 4, 4, 3, 3, 2, 2, 1, 0]);
  assert.deepEqual(steps([0, 8, 5]), [0, 4, 3]);
});

test('every stored field is escaped, in attribute context as well as text', () => {
  // path, referrer, browser and country come from requests the visitor controls
  const html = render({
    ...dashboard,
    site: {
      ...dashboard.site,
      pages: [{ path: '/a\'b&c"<d>/', views: 1, uniques: 1 }],
      docs: [{ path: '/docs/<s>.pdf', views: 1, uniques: 1 }],
    },
    course: {
      ...dashboard.course,
      pages: [{ path: `${C}#/<i>r</i>`, views: 1, uniques: 1 }],
      referrers: [{ name: '<u>ref</u>', views: 1, uniques: 1 }],
      docs: [{ path: `${C}<q>.pdf`, views: 1, uniques: 1 }],
    },
    sources: [{ name: 'a"><b>evil</b>', views: 1, uniques: 1, engaged: 1 }],
    browsers: [{ name: '<img src=x onerror=alert(1)>', views: 1, uniques: 1 }],
    countries: [{ name: '<x>', views: 1, uniques: 1 }],
    visitors: [
      {
        first: 1789000000,
        country: '<y>',
        referrer: '<w>',
        steps: [{ ts: 1789000000, kind: 'page', path: `${C}#/<v>` }],
      },
    ],
  });
  for (const raw of ['<b>evil</b>', '<img src', '<x>', '<s>', '<d>', '<i>r</i>', '<u>', '<q>', '<y>', '<w>', '<v>']) {
    assert.ok(!html.includes(raw), `raw ${raw} reached the page`);
  }
  assert.match(html, /href="https:\/\/ritchot\.me\/a&#39;b&amp;c&quot;&lt;d&gt;\/"/);
  assert.match(html, /a&quot;&gt;&lt;b&gt;evil&lt;\/<wbr>b&gt;/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;x&gt;/);
  assert.match(html, /&lt;s&gt;\.pdf/);
  assert.match(html, /#\/&lt;i&gt;r&lt;\/i&gt;/);
  assert.match(html, />&lt;q&gt;\.pdf<\/a>/);
  assertCspClean(html);
});

test('control, line separator and bidi characters in stored names show as "?" on the dashboard', () => {
  // U+202E reverses the text after it; a line feed and U+2028 break a line
  const rlo = '\u202e';
  const html = render({
    ...dashboard,
    site: {
      ...dashboard.site,
      pages: [{ path: `/a${rlo}b/`, views: 1, uniques: 1 }],
      docs: [{ path: '/d\u2028e.pdf', views: 1, uniques: 1 }],
    },
    sources: [{ name: `moc.elgoog${rlo}x`, views: 1, uniques: 1, engaged: 1 }],
    browsers: [{ name: 'Chrome\u0007', views: 1, uniques: 1 }],
    countries: [{ name: 'S\nG', views: 1, uniques: 1 }],
    visitors: [
      {
        first: 1789000000,
        country: 'SG',
        referrer: `r${rlo}f`,
        steps: [
          { ts: 1789000000, kind: 'page', path: `/e${rlo}n/` },
          { ts: 1789000060, kind: 'page', path: '/two/' },
        ],
      },
    ],
  });
  for (const bad of [rlo, '\u2028', '\u0007', 'S\nG']) assert.ok(!html.includes(bad), JSON.stringify(bad));
  assert.match(html, /href="https:\/\/ritchot\.me\/a\?b\/"/);
  assert.match(html, /\/<wbr>a\?b\/<wbr>/);
  assert.match(html, /moc\.<wbr>elgoog\?x/);
  assert.match(html, /d\?e\.pdf/);
  assert.match(html, />Chrome\?</);
  assert.match(html, /<span class="v-ref">r\?f<\/span>/);
  assert.match(html, />\/<wbr>e\?n\/<wbr><\/a>, <a /);
});

test('the dashboard links a stored path only when it is a site path: one leading slash, no second, no backslash', () => {
  const bad = ['//evil.example/x', 'javascript:alert(1)', '\\evil'];
  const rows = bad.map((path, i) => ({ path, views: 3 - i, uniques: 3 - i }));
  const html = render({ ...dashboard, site: { ...dashboard.site, pages: rows, docs: rows } });
  assert.doesNotMatch(html, /href="[^"]*(evil|javascript|\\)/);
  // the name shows without a link in the pages and downloads tables
  assert.equal(count(html, /<th scope="row" class="name">\/<wbr>\/<wbr>evil\.example\/<wbr>x<\/th>/g), 2);
  assert.equal(count(html, /<th scope="row" class="name">javascript:alert\(1\)<\/th>/g), 2);
  assert.equal(count(html, /<th scope="row" class="name">\\evil<\/th>/g), 2);
  assertCspClean(html);
  // a visitor's row and its steps show the name alone
  const list = visitorList(
    [
      { first: 2, country: 'SG', referrer: null, steps: [{ ts: 2, kind: 'page', path: 'javascript:alert(1)' }] },
      {
        first: 1,
        country: 'SG',
        referrer: null,
        steps: [
          { ts: 1, kind: 'page', path: '//evil.example/x' },
          { ts: 3, kind: 'doc', path: '\\evil' },
          ...[4, 5, 6].map((ts) => ({ ts, kind: 'page', path: 'javascript:alert(1)' })),
        ],
      },
    ],
    'ritchot.me',
    0,
    false,
  );
  assert.doesNotMatch(list, /href=/);
  assert.match(list, /<p class="v-body">javascript:alert\(1\)<\/p>/);
  assert.match(list, /<li><time>00:00<\/time> \/<wbr>\/<wbr>evil\.example\/<wbr>x<\/li>/);
  assert.match(list, /<li><time>00:00<\/time> downloaded \\evil<\/li>/);
  // a site path still links
  assert.match(render(dashboard), /<th scope="row" class="name"><a href="https:\/\/ritchot\.me\/resume\.pdf">/);
});

test('an empty section keeps its figures and flat chart; its tables say so', () => {
  const empty = {
    page: { views: 0, uniques: 0 },
    doc: { views: 0, uniques: 0 },
    prev: { views: 0, uniques: 0 },
    series: series.map(({ label }) => ({ label, views: 0, uniques: 0 })),
    pages: [],
    referrers: [],
    docs: [],
    allTime: { views: 0, uniques: 0, firstDay: null },
  };
  const html = render({
    ...dashboard,
    course: { ...empty, parts: PARTS.map((p) => ({ ...p, views: 0, uniques: 0 })), modules: dashboard.course.modules.map((m) => ({ ...m, cells: m.cells.map(() => 0) })) },
  });
  const course = part(html, 'course');
  // parts, module sections, referrers; the folded route list is left out
  assert.equal(count(course, /Nothing in this range\./g), 3);
  assert.doesNotMatch(course, /routes<\/summary>/);
  assert.match(course, /<p class="n">0<\/p>/);
  assert.match(course, /<svg class="bars"/);
  assert.match(course, /<dd>No views yet<\/dd>/);
  assert.doesNotMatch(course, /<table class="heat">/);
  // a flat chart labels no half line, since half of 1 is not a count
  assert.match(course, /<div class="y" aria-hidden="true"><span>1<\/span><span><\/span><span>0<\/span><\/div>/);
  assertCspClean(html);
});

test('a section that began inside the period averages over its own days', () => {
  const html = render({
    ...dashboard,
    course: { ...dashboard.course, allTime: { ...dashboard.course.allTime, firstDay: '2026-09-05' } },
  });
  const course = part(html, 'course');
  // 30 visitor-days over Sep 5 to Sep 7, not over the period's seven days
  assert.match(course, /<span class="nw">10 per day<\/span>/);
  assert.match(part(html, 'overview'), /<span class="nw">10 per day<\/span>/);
});

test('the course downloads figure names the unique count only when it differs', () => {
  const html = render({ ...dashboard, course: { ...dashboard.course, doc: { views: 5, uniques: 3 } } });
  assert.match(html, /<p class="k label">Downloads<\/p><p class="n">5<\/p><p class="d label"><span class="nw">3 unique<\/span><\/p>/);
});

test('a long source list folds at most 200 rows, then counts the rest', () => {
  const sources = Array.from({ length: 215 }, (_, i) => ({ name: `r${i}.example`, views: 1, uniques: 1, engaged: 1 }));
  const site = part(render({ ...dashboard, sources }), 'from');
  assert.match(site, /<summary class="label">All 215 sources<\/summary>/);
  // hosts break after each dot
  assert.ok(site.includes('>r209.<wbr>example<'));
  assert.ok(!site.includes('>r210.<wbr>example<'));
  assert.match(site, /<p class="over label">and 5 more<\/p>/);
});

test('ranked tables head each row with its name and hide the bar column', () => {
  const html = render(dashboard);
  assert.match(html, /<th scope="col">Referrer<\/th><th scope="col" class="n">Visitors<\/th><th scope="col" class="n">Views<\/th><td class="bar" aria-hidden="true"><\/td>/);
  assert.match(html, /<tr><th scope="row" class="name"><em>Direct or unknown<\/em><\/th>/);
  assert.doesNotMatch(html, /<th class="bar">/);
  assert.doesNotMatch(html, /<td class="name">/);
});

test('all time: month buckets, no prior-period delta, open-ended span', () => {
  const months = [
    { label: '2026-08', views: 5, uniques: 4 },
    { label: '2026-09', views: 7, uniques: 6 },
  ];
  const html = render(
    {
      ...dashboard,
      period: { since: null, until: null },
      unit: 'month',
      total: { ...dashboard.total, prev: null, series: months, allTime: { views: 12, uniques: 10, firstDay: null } },
      course: { ...dashboard.course, prev: null, series: months },
    },
    'all',
    'utc',
    { ...newsletter, prev: null },
  );
  assert.doesNotMatch(html, /vs prior period/);
  assert.match(html, /aria-current="page">All time/);
  assert.match(html, /<p class="range label">All time<\/p>/);
  assert.match(html, /<summary class="label">Per month<\/summary>/);
  assert.match(html, /September 2026/);
  assert.match(html, /Visitors per month, Aug 2026 to Sep 2026\./);
  // the all-time note repeats the range, so it is left out
  assert.doesNotMatch(html, /<dt>All time/);
});

test('Counting: the local-day note names the chart unit and needs a zone offset', () => {
  assert.match(render(dashboard), /counts on both, so the per-day figures can add up/);
  assert.doesNotMatch(render({ ...dashboard, offsetSec: 0 }), /two local days/);
  const months = [
    { label: '2026-08', views: 5, uniques: 4 },
    { label: '2026-09', views: 7, uniques: 6 },
  ];
  const all = render(
    {
      ...dashboard,
      period: { since: null, until: null },
      unit: 'month',
      total: { ...dashboard.total, prev: null, series: months },
      course: { ...dashboard.course, prev: null, series: months },
    },
    'all',
  );
  assert.match(all, /counts on both, so the per-month figures can add up/);
});

test('24 hours: hour buckets, prior-period delta, hour labels', () => {
  const hours = [
    { label: '2026-09-06T14', views: 2, uniques: 2 },
    { label: '2026-09-07T13', views: 5, uniques: 3 },
  ];
  const html = render(
    {
      ...dashboard,
      period: { since: '2026-09-06', until: '2026-09-08', start: 1788998400, end: 1789084800 },
      unit: 'hour',
      total: { ...dashboard.total, series: hours },
    },
    '24h',
  );
  assert.match(html, /aria-current="page">24 hours/);
  assert.match(html, /<p class="k label">Visitors<\/p>/);
  assert.match(html, /this hour<\/span>/);
  assert.doesNotMatch(html, /counts three times/);
  assert.match(html, /href="\/\?r=24h&tz=local"/);
  assert.match(html, /Last 24 hours, by hour/);
  assert.match(html, /<span>Hours in<\/span>/);
  assert.match(html, /<summary class="label">Per hour<\/summary><table><thead><tr><th>Hour<\/th>/);
  assert.match(html, /Mon, Sep 7, 13:00: 3 visitors, 5 views/);
  // every 6th hour is labeled, counted back from the latest
  assert.match(html, /<div class="x" aria-hidden="true"><span><\/span><span>13:00<\/span><\/div>/);
  assert.match(html, /\+40% <span class="nw">vs prior period<\/span>/);
  assertCspClean(html);
});

test('the crawler rule: the note counts what it left out and links to the rule under Counting', () => {
  const html = render({ ...dashboard, crawl: { views: 1183, uniques: 15 } });
  assert.match(html, /<dt>Left out<\/dt><dd><a href="#counting">1,183 crawler page views<\/a><\/dd>/);
  assert.match(html, /<p>A visitor-day with three page views within 3 seconds is considered a crawler, and its views and downloads are left out\.<\/p>/);
  assert.doesNotMatch(html, /In this range the rule left out/);
  assertCspClean(html);
});

test('the trail cap: the head says when the period reached it, and nothing else changes', () => {
  const sentence = 'Figures count only the newest 50,000 views and downloads in this period.';
  const capped = render({ ...dashboard, capped: true });
  assert.ok(capped.includes(`<div class="blk span head"><h1>Stats</h1><p class="note label"><span>As of Sep 7, 21:04</span><span>${sentence}</span></p></div>`));
  assert.equal(capped.split(sentence).length, 2);
  assertCspClean(capped);
  const uncapped = render(dashboard);
  assert.ok(!uncapped.includes('Figures count'));
  assert.equal(capped.replace(`<span>${sentence}</span>`, ''), uncapped);
});

test('visitorList: one ledger row per visitor-day, pages in order, every field escaped', () => {
  const step = (n, path, kind = 'page') => ({ ts: 1791700000 + n * 60, kind, path });
  // the first has five steps, so it opens to them; the second lists its two
  const html = visitorList(
    [
      {
        first: 1791700000,
        country: 'SG',
        referrer: 'news.ycombinator.com',
        steps: [step(0, '/writing/a/'), step(2, '/docs/<x>.pdf', 'doc'), step(5, `${C}#/module/1`), step(6, '/about/'), step(7, '/resume/')],
      },
      { first: 1791690000, country: null, referrer: null, steps: [step(0, '/'), step(1, '/resume.pdf', 'doc')] },
    ],
    'ritchot.me',
    8 * 3600,
    true,
  );
  assert.equal(count(html, /<li class="vrow span">/g), 1);
  assert.equal(count(html, /<li class="vrow one span">/g), 1);
  assert.equal(count(html, /<details class="visitor">/g), 1);
  // the time renders once per row
  assert.equal(count(html, /<time datetime=/g), 2);
  assert.match(html, /<p class="v-rail label"><time datetime="2026-10-11T06:26Z">Oct 11, 14:26<\/time><\/p>/);
  // four of the five in the summary, unlinked; all five below it, linked
  assert.match(
    html,
    /<summary><span class="entry">\/<wbr>writing\/<wbr>a\/<wbr>, downloaded \/<wbr>docs\/<wbr>&lt;x&gt;\.pdf, Module 1 · Context, \/<wbr>about\/<wbr><\/span> <span class="count label">and 1 more<\/span>/,
  );
  assert.equal(count(html, /<li><time>/g), 5);
  assert.match(html, /<li><time>14:28<\/time> downloaded <a href="https:\/\/ritchot\.me\/docs\/&lt;x&gt;\.pdf">/);
  assert.match(html, /<a href="https:\/\/ritchot\.me\/courses\/ai-literacy\/#\/module\/1">Module 1 · Context<\/a>/);
  assert.match(html, /<p class="v-note label">Singapore<span class="v-sep"> · <\/span><span class="v-ref">news\.ycombinator\.com<\/span><\/p>/);
  assert.match(
    html,
    /<p class="v-body"><a href="https:\/\/ritchot\.me\/">Homepage<\/a>, downloaded <a href="https:\/\/ritchot\.me\/resume\.pdf">\/<wbr>resume\.pdf<\/a><\/p><p class="v-note label">Unknown<span class="v-sep"> · <\/span><span class="v-ref">Direct or unknown<\/span><\/p><\/li>/,
  );
  assert.doesNotMatch(html, /class="more"/);
  assert.match(visitorList([], 'ritchot.me', 0, false), /Nothing in this range\./);
});

test('visitorList: a visitor-day opens to at most 200 steps, then counts the rest', () => {
  const day = (n) => ({ first: 1791700000, country: 'SG', referrer: null, steps: Array.from({ length: n }, (_, i) => ({ ts: 1791700000 + i, kind: 'page', path: `/p${i}/` })) });
  const html = visitorList([day(215)], 'ritchot.me', 0, false);
  assert.match(html, /<span class="count label">and 211 more<\/span>/);
  assert.equal(count(html, /<li><time>/g), 200);
  assert.ok(html.includes('<a href="https://ritchot.me/p199/">'));
  assert.match(html, /<\/ol><p class="over label">and 15 more<\/p><\/details>/);
  assert.doesNotMatch(visitorList([day(200)], 'ritchot.me', 0, false), /class="over/);
});

test('visitorList: the first 8 show, the rest of the latest 100 fold', () => {
  const v = (i) => ({ first: 1791700000 - i * 60, country: 'SG', referrer: null, steps: [{ ts: 1791700000 - i * 60, kind: 'page', path: `${C}#/pre-assessment` }] });
  const html = visitorList(Array.from({ length: 100 }, (_, i) => v(i)), 'ritchot.me', 0, false);
  const [shown, folded] = html.split('<details class="more">');
  assert.equal(count(shown, /<li class="vrow one span">/g), 8);
  assert.match(folded, /^<summary class="label">92 more<\/summary><ol class="rows regrid" start="9">/);
  assert.equal(count(folded, /<li class="vrow one span">/g), 92);
  // one day: times alone
  assert.match(shown, /<time datetime="2026-10-11T06:26Z">06:26<\/time>/);
  assert.match(shown, /<p class="v-body"><a href="https:\/\/ritchot\.me\/courses\/ai-literacy\/#\/pre-assessment">Pre-assessment<\/a><\/p>/);
  assertCspClean(renderDashboard({ ...dashboard, visitors: [v(0)] }, '7', 'ritchot.me', '2026-09-07', 'local', 'Singapore (UTC+08:00)', NOW));
});

test('the overview shows the newsletter under the visitors, before the chart', () => {
  const html = part(render(dashboard), 'overview');
  assert.match(html, /Newsletter subscribers<\/p><p class="n">1,234<\/p><p class="d label">active now&nbsp;· <span class="nw">2 unconfirmed<\/span>/);
  assert.match(html, /New subscribers<\/p><p class="n">9<\/p><p class="d label">\+50% /);
  assert.match(html, /Subscribers lost<\/p><p class="n">3<\/p><p class="d label">0% /);
  assert.ok(html.indexOf('>Views<') < html.indexOf('Newsletter subscribers'));
  assert.ok(html.indexOf('Subscribers lost') < html.indexOf('class="trend"'));
  assert.match(part(render(dashboard), 'counting'), /New and lost subscribers count from Sep 1\./);
});

test('the newsletter figures drop what does not apply', () => {
  const all = part(render(dashboard, 'all', 'local', { ...newsletter, unconfirmed: 0, prev: null, since: null }), 'overview');
  assert.match(all, /<p class="d label">active now<\/p>/);
  assert.match(all, /New subscribers<\/p><p class="n">9<\/p><p class="d label"><\/p>/);
  assert.doesNotMatch(part(render(dashboard, '7', 'local', { ...newsletter, since: null }), 'counting'), /count from/);
});

test('without an answer from Buttondown the overview says so and keeps the visitors', () => {
  const html = part(render(dashboard, '7', 'local', null), 'overview');
  assert.match(html, /Newsletter subscribers<\/p><p class="n">–<\/p><p class="d label">no answer from Buttondown<\/p>/);
  assert.doesNotMatch(html, /New subscribers|Subscribers lost/);
  assert.match(html, /Total visitors/);
});
