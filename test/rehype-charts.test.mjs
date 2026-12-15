import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toHtml } from 'hast-util-to-html';
import rehypeCharts, { pct } from '../src/lib/rehype-charts.ts';
import rehypeTables from '../src/lib/rehype-tables.ts';

const el = (tagName, properties = {}, children = []) => ({ type: 'element', tagName, properties, children });
const txt = (value) => ({ type: 'text', value });
const img = (name, alt = 'A chart') => el('img', { src: `/images/writing/${name}.png`, alt });

const dir = mkdtempSync(join(tmpdir(), 'charts-'));
writeFileSync(
  join(dir, 'gains.json'),
  JSON.stringify({
    title: 'Gains',
    subtitle: 'Open and close',
    narrowSubtitle: 'Close',
    domain: [-10, 100],
    series: { from: 'Open', to: 'Close' },
    axis: [{ value: 0, label: 'IPO price' }],
    rows: [
      { label: 'A (2020)', from: 60, to: 50 },
      { label: 'B (2021)', from: -2, to: -5, highlight: true },
    ],
    referenceKey: 'Average',
    references: [{ value: 45, label: '1980–2025' }],
  }),
);

const run = (tree) => {
  rehypeCharts({ dir })(tree);
  return toHtml(tree);
};

test('pct: signed, one decimal', () => {
  assert.equal(pct(17.1), '+17.1%');
  assert.equal(pct(-7.6), '-7.6%');
  assert.equal(pct(0), '0.0%');
});

test('an image-only paragraph with a spec becomes a chart figure carrying its fallback', () => {
  const html = run({ type: 'root', children: [el('p', {}, [img('gains', 'Bar "chart"')])] });
  assert.match(html, /^<figure class="chart" role="img" aria-label="Bar &#x22;chart&#x22;"/);
  assert.ok(html.includes('data-fallback-src="/images/writing/gains.png"'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('class="chart-grid chart-zero" x1="9.091%"'));
  assert.ok(html.includes('class="chart-ref" x1="50%"') && html.includes('avg. 45.0%'));
  // the link joins the ring at `from` to the dot at `to`, centred on its row
  assert.ok(html.includes('class="chart-link is-highlight" x1="7.273%" x2="4.545%" y1="75%" y2="75%"'));
  assert.ok(html.includes('class="chart-from is-highlight" cx="7.273%" cy="75%"'));
  assert.ok(html.includes('class="chart-to is-highlight" cx="4.545%" cy="75%"'));
  // one value column (to); the highlighted ring labels its own value, and
  // every row's title carries both
  assert.ok(!html.includes('chart-values-from'));
  assert.ok(html.includes('<title>A (2020): Open +60.0%, Close +50.0%</title>'));
  assert.ok(html.includes('class="chart-direct" x="7.273%" y="75%" dx="12" dy="0.35em" text-anchor="start">-2.0%'));
  assert.ok(html.includes('<span class="is-highlight">-5.0%</span>'));
});

test('a highlighted row that rose labels its ring on the left, away from the dot', () => {
  writeFileSync(
    join(dir, 'rises.json'),
    JSON.stringify({
      title: 'Rises',
      subtitle: 'Open and close',
      narrowSubtitle: 'Close',
      domain: [0, 40],
      series: { from: 'Open', to: 'Close' },
      rows: [{ label: 'C (2022)', from: 10, to: 20, highlight: true }],
    }),
  );
  const html = run({ type: 'root', children: [el('p', {}, [img('rises')])] });
  assert.ok(html.includes('class="chart-from is-highlight" cx="25%" cy="50%"'));
  assert.ok(html.includes('class="chart-to is-highlight" cx="50%" cy="50%"'));
  assert.ok(html.includes('class="chart-direct" x="25%" y="50%" dx="-12" dy="0.35em" text-anchor="end">+10.0%'));
});

test('the narrow form ranks rows and averages together by their closing value', () => {
  const html = run({ type: 'root', children: [el('p', {}, [img('gains')])] });
  const ranks = [...html.matchAll(/class="chart-rank[^"]*"><span>([^<]*)/g)].map((m) => m[1]);
  assert.deepEqual(ranks, ['A (2020)', '1980–2025 average', 'B (2021)']);
  // domain runs -5 to 50: the negative bar ends at zero
  assert.ok(html.includes('class="chart-bar" x="0%" y="25%" width="9.091%"'));
});

test('a captioned figure keeps its caption', () => {
  const html = run({
    type: 'root',
    children: [el('figure', {}, [img('gains'), el('figcaption', {}, [txt('Source: X')])])],
  });
  assert.ok(html.startsWith('<figure class="chart"'));
  assert.ok(html.includes('<figcaption>Source: X</figcaption></figure>'));
});

test('images without a spec, or not alone in their paragraph, are untouched', () => {
  const none = { type: 'root', children: [el('p', {}, [img('photo')])] };
  assert.equal(run(none), '<p><img src="/images/writing/photo.png" alt="A chart"></p>');
  const inline = { type: 'root', children: [el('p', {}, [txt('See '), img('gains')])] };
  assert.ok(!run(inline).includes('chart-'));
});

test('a spec with a value outside its domain fails the build', () => {
  writeFileSync(
    join(dir, 'bad.json'),
    JSON.stringify({ title: 't', subtitle: 's', narrowSubtitle: 'n', domain: [0, 10], series: { from: 'f', to: 't' }, rows: [{ label: 'x', from: 1, to: 11 }] }),
  );
  assert.throws(() => run({ type: 'root', children: [el('p', {}, [img('bad')])] }), /outside the domain/);
});

test('rehype-tables marks a column numeric only when every body cell is a figure', () => {
  const row = (tag, cells) => el('tr', {}, cells.map((c) => el(tag, {}, [txt(c)])));
  const table = el('table', {}, [
    el('thead', {}, [row('th', ['IPO', 'Price', 'Gain', 'Below?'])]),
    el('tbody', {}, [row('td', ['Google, 2004', '$85', '+18%', 'No']), row('td', ['Facebook', '$38', '-29%', 'Yes, day 2'])]),
  ]);
  const tree = { type: 'root', children: [table] };
  rehypeTables()(tree);
  const html = toHtml(tree);
  assert.equal(html.match(/class="num"/g).length, 6);
  assert.ok(html.includes('<th role="columnheader">IPO</th>'));
  assert.ok(html.includes('<th role="columnheader">Below?</th>'));
});

test('rehype-tables labels body cells with their header and sets table roles', () => {
  const row = (tag, cells) => el('tr', {}, cells.map((c) => el(tag, {}, [txt(c)])));
  const tree = {
    type: 'root',
    children: [
      el('table', {}, [
        el('thead', {}, [row('th', ['IPO', 'Day-one gain'])]),
        el('tbody', {}, [row('td', ['Google, 2004', '+18%'])]),
      ]),
    ],
  };
  rehypeTables()(tree);
  const html = toHtml(tree);
  assert.ok(html.startsWith('<table role="table"><thead role="rowgroup"><tr role="row">'));
  assert.ok(html.includes('<td data-label="IPO" role="cell">Google, 2004</td>'));
  assert.ok(html.includes('<td class="num" data-label="Day-one gain" role="cell">+18%</td>'));
});
