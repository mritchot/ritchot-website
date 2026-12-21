import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregate, bucketOf, COURSE_PREFIX, coursePart, courseLabel, isCourse, MODULES, pathLabel, PARTS } from '../src/sections.ts';
import { days, groupVisitors } from '../src/util.ts';

const C = COURSE_PREFIX;
const row = (day, visitor, ts, path, extra = {}) => ({
  day,
  visitor,
  ts,
  kind: 'page',
  path,
  referrer: null,
  browser: 'Chrome',
  country: 'SG',
  ...extra,
});
const at = (iso) => Date.parse(iso) / 1000;
const dayLabels = (from, until) => () => days(from, until);

test('the course is every path under the prefix, which ends in a slash', () => {
  assert.equal(C, '/courses/ai-literacy/');
  assert.ok(isCourse(C));
  assert.ok(isCourse(`${C}#/module/1`));
  assert.ok(isCourse(`${C}needs-analysis/learner-persona.pdf`));
  assert.ok(!isCourse('/courses/ai-literacy'));
  assert.ok(!isCourse('/courses/ai-literacy-old/'));
  assert.ok(!isCourse('/projects/ai-literacy-platform/'));
  assert.ok(!isCourse('/COURSES/AI-LITERACY/'));
});

test('courseLabel names every kind of course route and passes the rest through', () => {
  const cases = [
    ['', 'Landing page'],
    ['#/module/3', 'Module 3 · Mechanism'],
    ['#/module/3/section/4', 'Module 3, section 4'],
    ['#/module/7', 'Module 7'],
    ['#/pre-assessment', 'Pre-assessment'],
    ['#/thank-you', 'Completion page'],
    ['#/needs-analysis', 'Needs analysis'],
    ['#/needs-analysis/learner-persona', 'Needs analysis: learner persona'],
    ['#/build/raci', 'Build: RACI'],
    ['#/evaluation/level-1-reaction', 'Evaluation: level 1 reaction'],
    ['#/constructor', '#/constructor'],
    ['needs-analysis/learner-persona.pdf', 'needs-analysis/learner-persona.pdf'],
    ['#/<b>x</b>', '#/<b>x</b>'],
  ];
  for (const [r, label] of cases) assert.equal(courseLabel(`${C}${r}`), label, r);
  assert.equal(pathLabel(`${C}#/dashboard`), 'Dashboard');
  assert.equal(pathLabel('/writing/'), '/writing/');
});

test('coursePart puts each route in its part, in course order', () => {
  assert.equal(coursePart(C), 'landing');
  assert.equal(coursePart(`${C}#/module/2`), 'module/2');
  assert.equal(coursePart(`${C}#/module/2/section/8`), 'module/2');
  assert.equal(coursePart(`${C}#/module/9/section/1`), 'other');
  // a section past the module's count belongs to no module
  assert.equal(coursePart(`${C}#/module/2/section/9`), 'other');
  assert.equal(coursePart(`${C}#/module/2/section/0`), 'other');
  assert.equal(coursePart(`${C}#/module/0`), 'other');
  assert.equal(coursePart(`${C}#/refresher`), 'refresher');
  assert.equal(coursePart(`${C}#/evaluation/level-4-results`), 'evaluation');
  assert.equal(coursePart(`${C}#/build`), 'build');
  assert.equal(coursePart(`${C}#/somewhere`), 'other');
  assert.deepEqual(
    PARTS.map((p) => p.key),
    ['landing', 'pre-assessment', 'module/1', 'module/2', 'module/3', 'module/4', 'post-assessment', 'thank-you', 'dashboard', 'refresher', 'needs-analysis', 'evaluation', 'build'],
  );
  assert.deepEqual(MODULES.map((m) => m.sections), [8, 8, 11, 10]);
});

test('bucketOf matches date(ts + offset) and strftime in SQL', () => {
  const ts = at('2026-12-14T16:30:00Z');
  assert.equal(bucketOf(ts, 'day', 0), '2026-12-14');
  assert.equal(bucketOf(ts, 'day', 8 * 3600), '2026-12-15');
  assert.equal(bucketOf(ts, 'hour', 8 * 3600), '2026-12-15T00');
  assert.equal(bucketOf(ts, 'month', 0), '2026-12');
});

test('aggregate: uniques are distinct day-visitor pairs, per section and overall', () => {
  const rows = [
    row('2026-12-14', 'a', at('2026-12-14T01:00:00Z'), '/'),
    row('2026-12-14', 'a', at('2026-12-14T01:05:00Z'), '/writing/'),
    row('2026-12-14', 'a', at('2026-12-14T01:10:00Z'), `${C}#/module/1`),
    row('2026-12-15', 'a', at('2026-12-15T01:00:00Z'), '/'),
    row('2026-12-14', 'b', at('2026-12-14T02:00:00Z'), `${C}`, { country: null, referrer: 'linkedin.com' }),
  ];
  const a = aggregate(rows, 'day', 0, dayLabels('2026-12-14', '2026-12-16'));
  assert.deepEqual(a.total.page, { views: 5, uniques: 3 });
  assert.deepEqual(a.site.page, { views: 3, uniques: 2 });
  assert.deepEqual(a.course.page, { views: 2, uniques: 2 });
  // one visitor-day read both sections, so section visitors add up to more than the total
  assert.equal(a.both, 1);
  assert.deepEqual(a.total.series, [
    { label: '2026-12-14', views: 4, uniques: 2, main: 2, course: 2 },
    { label: '2026-12-15', views: 1, uniques: 1, main: 1, course: 0 },
  ]);
  assert.deepEqual(a.site.pages[0], { path: '/', views: 2, uniques: 2 });
  assert.deepEqual(a.course.referrers, [
    { name: '', views: 1, uniques: 1 },
    { name: 'linkedin.com', views: 1, uniques: 1 },
  ]);
  assert.deepEqual(a.countries, [
    { name: 'SG', views: 4, uniques: 2, engaged: 1, main: 2, course: 1 },
    { name: '', views: 1, uniques: 1, engaged: 1, main: 0, course: 1 },
  ]);
  // the second day's visit saw the homepage alone
  assert.equal(a.engaged, 2);
  // each visitor-day has one source on the site, whichever section it entered
  assert.deepEqual(a.sources, [
    { name: '', views: 4, uniques: 2, engaged: 1 },
    { name: 'linkedin.com', views: 1, uniques: 1, engaged: 1 },
  ]);
  assert.equal(a.firstDay, '2026-12-14');
  assert.equal(a.course.firstDay, '2026-12-14');
});

test('aggregate: buckets follow the display zone near midnight', () => {
  const late = at('2026-12-14T23:30:00Z');
  const rows = [row('2026-12-14', 'a', late, '/')];
  assert.equal(aggregate(rows, 'day', 0, dayLabels('2026-12-14', '2026-12-16')).total.series[0].views, 1);
  const sg = aggregate(rows, 'day', 8 * 3600, dayLabels('2026-12-14', '2026-12-16'));
  assert.deepEqual(sg.total.series.map((p) => p.views), [0, 1]);
  assert.equal(sg.firstDay, '2026-12-15');
  // uniques still key on the stored UTC day
  assert.equal(sg.total.page.uniques, 1);
});

test('aggregate: downloads stay out of page figures, ranked by count', () => {
  const rows = [
    row('2026-12-14', 'a', 100, '/'),
    row('2026-12-14', 'a', 200, '/resume.pdf', { kind: 'doc' }),
    row('2026-12-14', 'b', 300, `${C}needs-analysis/learner-persona.pdf`, { kind: 'doc' }),
    row('2026-12-14', 'c', 400, `${C}needs-analysis/learner-persona.pdf`, { kind: 'doc' }),
    row('2026-12-14', 'd', 500, '/feed.xml', { kind: 'feed' }),
  ];
  const a = aggregate(rows, 'day', 0, () => ['1970-01-01']);
  assert.deepEqual(a.total.page, { views: 1, uniques: 1 });
  assert.deepEqual(a.total.doc, { views: 3, uniques: 3 });
  assert.deepEqual(a.site.doc, { views: 1, uniques: 1 });
  assert.deepEqual(a.course.docs, [{ path: `${C}needs-analysis/learner-persona.pdf`, views: 2, uniques: 2 }]);
  assert.deepEqual(a.site.pages.map((p) => p.path), ['/']);
  assert.equal(a.countries[0].views, 1);
});

test('aggregate: unsorted rows give the same figures and a sorted trail', () => {
  const rows = [
    row('2026-12-14', 'a', 300, '/about/'),
    row('2026-12-14', 'b', 100, '/'),
    row('2026-12-14', 'a', 200, '/'),
    row('2026-12-14', 'c', 400, '/writing/'),
  ];
  const a = aggregate(rows, 'day', 0, () => ['1970-01-01']);
  const b = aggregate([...rows].reverse(), 'day', 0, () => ['1970-01-01']);
  assert.deepEqual(a.site.pages, b.site.pages);
  assert.deepEqual(a.sorted.map((r) => r.ts), [100, 200, 300, 400]);
  assert.deepEqual(b.sorted.map((r) => r.ts), [100, 200, 300, 400]);
  assert.deepEqual(groupVisitors(b.sorted, 10)[1].steps.map((s) => s.path), ['/', '/about/']);
  // equal counts rank by path, so the order never depends on the input order
  assert.deepEqual(a.site.pages.map((p) => p.path), ['/', '/about/', '/writing/']);
});

test('aggregate: course parts in course order, module sections per visitor-day', () => {
  const rows = [
    row('2026-12-14', 'a', 1, `${C}#/module/1`),
    row('2026-12-14', 'a', 2, `${C}#/module/1/section/1`),
    row('2026-12-14', 'a', 3, `${C}#/module/1/section/1`),
    row('2026-12-15', 'a', 4, `${C}#/module/1/section/2`),
    row('2026-12-14', 'b', 5, `${C}#/module/1/section/1`),
    row('2026-12-14', 'b', 6, `${C}#/module/2/section/12`),
    row('2026-12-14', 'b', 7, `${C}#/needs-analysis/action-map`),
  ];
  const a = aggregate(rows, 'day', 0, () => ['1970-01-01']);
  const part = (k) => a.course.parts.find((p) => p.key === k);
  assert.deepEqual([part('module/1').views, part('module/1').uniques], [5, 3]);
  assert.equal(part('needs-analysis').uniques, 1);
  assert.equal(part('refresher').views, 0);
  assert.deepEqual(a.course.modules[0].cells, [2, 1, 0, 0, 0, 0, 0, 0]);
  // a section past the known count widens nothing: it counts under Other
  assert.deepEqual(a.course.modules.map((m) => m.cells.length), [8, 8, 11, 10]);
  assert.equal(part('module/2').views, 0);
  assert.deepEqual(a.course.parts.at(-1), { key: 'other', label: 'Other', group: 'other', views: 1, uniques: 1 });
  // a forged route up to section 99 still leaves the table at 11 columns
  const forged = aggregate([row('2026-12-14', 'd', 1, `${C}#/module/1/section/99`)], 'day', 0, () => []);
  assert.equal(Math.max(...forged.course.modules.map((m) => m.cells.length)), 11);
  const other = aggregate([row('2026-12-14', 'c', 1, `${C}#/somewhere`)], 'day', 0, () => []);
  assert.deepEqual(other.course.parts.at(-1), { key: 'other', label: 'Other', group: 'other', views: 1, uniques: 1 });
});

test('aggregate: a course visitor-day counts under the referrer of its first route', () => {
  // the course sends the referrer with the first route only
  const rows = [
    row('2026-12-14', 'a', 30, `${C}#/module/1`),
    row('2026-12-14', 'a', 10, C, { referrer: 'linkedin.com' }),
    row('2026-12-14', 'a', 20, `${C}#/pre-assessment`),
    row('2026-12-14', 'b', 40, C),
    row('2026-12-14', 'b', 50, `${C}#/pre-assessment`),
  ];
  const a = aggregate(rows, 'day', 0, () => ['1970-01-01']);
  assert.deepEqual(a.course.referrers, [
    { name: 'linkedin.com', views: 3, uniques: 1 },
    { name: '', views: 2, uniques: 1 },
  ]);
  const one = aggregate(rows.slice(0, 3), 'day', 0, () => ['1970-01-01']);
  assert.deepEqual(one.course.referrers, [{ name: 'linkedin.com', views: 3, uniques: 1 }]);
});

test('aggregate: a main-site visitor-day counts under the referrer of its first page', () => {
  // a click within the site is stored with no referrer
  const rows = [
    row('2026-12-14', 'c', 30, '/about/'),
    row('2026-12-14', 'c', 10, '/', { referrer: 'news.ycombinator.com' }),
    row('2026-12-14', 'c', 20, '/writing/'),
    // the same hash on another UTC day is another visitor-day
    row('2026-12-15', 'c', 90000, '/writing/'),
    row('2026-12-14', 'd', 40, '/'),
    row('2026-12-14', 'd', 50, '/writing/', { referrer: 'google.com' }),
    // a download never sets or takes a referrer
    row('2026-12-14', 'e', 5, '/resume.pdf', { kind: 'doc', referrer: 'bing.com' }),
    row('2026-12-14', 'e', 6, '/resume/', { referrer: 'linkedin.com' }),
  ];
  const a = aggregate(rows, 'day', 0, () => ['1970-01-01']);
  assert.deepEqual(a.site.referrers, [
    { name: '', views: 3, uniques: 2 },
    { name: 'news.ycombinator.com', views: 3, uniques: 1 },
    { name: 'linkedin.com', views: 1, uniques: 1 },
  ]);
  // totals and pages still count every row
  assert.deepEqual(a.site.page, { views: 7, uniques: 4 });
  assert.equal(a.site.pages.find((p) => p.path === '/writing/').views, 3);
  // the input order never changes the entry
  const b = aggregate([...rows].reverse(), 'day', 0, () => ['1970-01-01']);
  assert.deepEqual(b.site.referrers, a.site.referrers);
});

test('aggregate: each section takes its own entry referrer', () => {
  // a reader enters the main site from search, then opens the course, whose
  // first route reports LinkedIn; a click from the course back to the site
  // carries no referrer
  const rows = [
    row('2026-12-14', 'a', 10, '/projects/ai-literacy-platform/', { referrer: 'google.com' }),
    row('2026-12-14', 'a', 20, C, { referrer: 'linkedin.com' }),
    row('2026-12-14', 'a', 30, `${C}#/pre-assessment`),
    row('2026-12-14', 'a', 40, '/about/'),
    row('2026-12-14', 'b', 10, C, { referrer: 'x.com' }),
    row('2026-12-14', 'b', 20, '/'),
  ];
  const a = aggregate(rows, 'day', 0, () => ['1970-01-01']);
  assert.deepEqual(a.site.referrers, [
    { name: 'google.com', views: 2, uniques: 1 },
    { name: '', views: 1, uniques: 1 },
  ]);
  assert.deepEqual(a.course.referrers, [
    { name: 'linkedin.com', views: 2, uniques: 1 },
    { name: 'x.com', views: 1, uniques: 1 },
  ]);
});

test('aggregate: a same-second page comes before a download', () => {
  // D1 returns download rows before page rows from the (kind, ts) index
  const rows = [
    row('2026-12-14', 'a', 100, '/resume.pdf', { kind: 'doc', country: 'US', browser: 'Firefox' }),
    row('2026-12-14', 'a', 100, '/resume/', { referrer: 'linkedin.com' }),
  ];
  for (const input of [rows, [...rows].reverse()]) {
    const a = aggregate(input, 'day', 0, () => ['1970-01-01']);
    assert.deepEqual(a.sorted.map((r) => r.kind), ['page', 'doc']);
    const [v] = groupVisitors(a.sorted, 10);
    assert.deepEqual([v.referrer, v.country, v.browser], ['linkedin.com', 'SG', 'Chrome']);
    assert.deepEqual(v.steps.map((s) => s.path), ['/resume/', '/resume.pdf']);
  }
});

test('aggregate: of two same-second pages, the one with a referrer is the entry', () => {
  // two course routes land in the same second; only the first report carries the referrer
  const rows = [row('2026-12-14', 'a', 100, `${C}#/module/1`), row('2026-12-14', 'a', 100, C, { referrer: 'linkedin.com' })];
  for (const input of [rows, [...rows].reverse()]) {
    const a = aggregate(input, 'day', 0, () => ['1970-01-01']);
    assert.deepEqual(a.course.referrers, [{ name: 'linkedin.com', views: 2, uniques: 1 }]);
    assert.equal(groupVisitors(a.sorted, 10)[0].referrer, 'linkedin.com');
  }
});

test('aggregate: a visitor-day that starts before the window keeps its entry referrer', () => {
  // local days in Singapore open at 16:00 UTC, in the middle of a UTC visitor-day
  const lo = at('2026-12-08T16:00:00Z');
  const seeds = [
    row('2026-12-08', 'a', lo - 240, C, { referrer: 'linkedin.com' }),
    row('2026-12-08', 'a', lo - 120, `${C}#/module/1`),
    row('2026-12-08', 'b', lo - 3600, '/writing/'),
    row('2026-12-08', 'b', lo - 7200, '/', { referrer: 'google.com' }),
    // a page in the other section sets nothing in this one
    row('2026-12-08', 'c', lo - 60, '/', { referrer: 'x.com' }),
  ];
  const rows = [
    row('2026-12-08', 'a', lo + 120, `${C}#/module/1/section/1`),
    row('2026-12-08', 'b', lo + 60, '/about/'),
    row('2026-12-08', 'c', lo + 30, C),
    row('2026-12-09', 'd', at('2026-12-09T01:00:00Z'), '/', { referrer: 'bing.com' }),
  ];
  const labels = dayLabels('2026-12-09', '2026-12-10');
  const a = aggregate(rows, 'day', 8 * 3600, labels, [...seeds].reverse());
  assert.deepEqual(a.course.referrers, [
    { name: '', views: 1, uniques: 1 },
    { name: 'linkedin.com', views: 1, uniques: 1 },
  ]);
  assert.deepEqual(a.site.referrers, [
    { name: 'bing.com', views: 1, uniques: 1 },
    { name: 'google.com', views: 1, uniques: 1 },
  ]);
  // the seeds count nowhere
  const plain = aggregate(rows, 'day', 8 * 3600, labels);
  for (const k of ['site', 'course']) {
    assert.deepEqual(a[k].page, plain[k].page);
    assert.deepEqual(a[k].pages, plain[k].pages);
    assert.deepEqual(a[k].series, plain[k].series);
  }
  assert.deepEqual(a.total, plain.total);
  assert.equal(a.both, plain.both);
  assert.deepEqual(a.countries, plain.countries);
  assert.deepEqual(a.sorted, plain.sorted);
  assert.deepEqual(a.course.parts, plain.course.parts);
  // without the seeds, a and b would count under Direct
  assert.deepEqual(plain.site.referrers, [
    { name: '', views: 1, uniques: 1 },
    { name: 'bing.com', views: 1, uniques: 1 },
  ]);
});
