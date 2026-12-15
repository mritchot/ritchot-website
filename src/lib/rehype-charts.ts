/**
 * Rehype plugin: render a post's chart as page markup instead of a PNG.
 *
 * The markdown keeps an ordinary image (`/images/writing/<name>.png`), so the
 * draft and any reader without the site's CSS still see the picture. When
 * `src/data/charts/<name>.json` exists, the image is swapped at build time
 * for a figure of HTML labels and figures around one SVG plot. Every colour
 * comes from the theme tokens through classes (the CSP forbids style
 * attributes), so the chart follows light and dark mode with no JS. The
 * image's alt text becomes the figure's accessible name, and the PNG's path
 * and alt ride along as data attributes for feedHtml, which puts the image
 * back for feed readers.
 *
 * Chart shape: a dumbbell per row, an open ring at `from` joined to a filled
 * dot at `to`. The ring is wider than the dot, so a row whose two values
 * nearly meet still shows both marks. Axis lines are labelled below the plot
 * and dashed reference lines above it; `referenceKey` names them in the
 * legend. The SVG has no viewBox: positions are percentages, so circles and
 * text keep their shape at any width. One column beside the plot gives each
 * row's `to` value; the highlighted row also labels its `from` value at the
 * ring, and every row carries both values in a hover title.
 *
 * The figure also carries a narrow form that CSS swaps in on phones: one
 * ranked bar per row for the `to` value alone, with each reference average
 * as an outlined row in the ranking.
 *
 * Runs after rehypeShy so the chart text carries no soft hyphens.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Element, ElementContent, Properties, Root, RootContent } from 'hast';

type Parent = Root | Element;

interface ChartRow {
  label: string;
  from: number;
  to: number;
  highlight?: boolean;
}

interface ChartLine {
  value: number;
  label: string;
}

interface ChartSpec {
  title: string;
  subtitle: string;
  narrowSubtitle: string;
  domain: [number, number];
  series: { from: string; to: string };
  axis: ChartLine[];
  rows: ChartRow[];
  referenceKey: string;
  references: ChartLine[];
}

const SRC = /^\/images\/writing\/([a-z0-9-]+)\.png$/;

const isElement = (n: ElementContent | RootContent): n is Element => n.type === 'element';
const isWhitespace = (n: ElementContent | RootContent): boolean =>
  n.type === 'text' && n.value.trim() === '';

const h = (tagName: string, properties: Properties, children: ElementContent[] = []): Element => ({
  type: 'element',
  tagName,
  properties,
  children,
});
const text = (value: string): ElementContent => ({ type: 'text', value });

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** Throws on a malformed spec: a broken chart should fail the build. */
function validate(raw: unknown, file: string): ChartSpec {
  const fail = (why: string): never => {
    throw new Error(`rehype-charts: ${file}: ${why}`);
  };
  if (typeof raw !== 'object' || raw === null) return fail('not an object');
  const s = raw as Record<string, unknown>;
  if (!isStr(s.title) || !isStr(s.subtitle) || !isStr(s.narrowSubtitle)) {
    fail('title, subtitle and narrowSubtitle are required');
  }
  const d = s.domain;
  if (!Array.isArray(d) || d.length !== 2 || !isNum(d[0]) || !isNum(d[1]) || d[0] >= d[1]) {
    fail('domain must be [min, max]');
  }
  const series = s.series as Record<string, unknown> | undefined;
  if (!series || !isStr(series.from) || !isStr(series.to)) fail('series.from and series.to are required');
  if (!Array.isArray(s.rows) || s.rows.length === 0) fail('rows must be a non-empty array');
  const [lo, hi] = d as [number, number];
  const inDomain = (v: number) => v >= lo && v <= hi;
  for (const r of s.rows as Record<string, unknown>[]) {
    if (!isStr(r.label) || !isNum(r.from) || !isNum(r.to)) fail('each row needs label, from, to');
    if (!inDomain(r.from as number) || !inDomain(r.to as number)) fail(`row "${String(r.label)}" falls outside the domain`);
  }
  const lines = (key: 'axis' | 'references'): ChartLine[] => {
    const list = s[key] ?? [];
    if (!Array.isArray(list)) return fail(`${key} must be an array`);
    for (const l of list as Record<string, unknown>[]) {
      if (!isNum(l.value) || !isStr(l.label)) fail(`each ${key} entry needs value and label`);
      if (!inDomain(l.value as number)) fail(`${key} "${String(l.label)}" falls outside the domain`);
    }
    return list as ChartLine[];
  };
  const axis = lines('axis');
  const references = lines('references');
  if (references.length > 0 && !isStr(s.referenceKey)) fail('references need a referenceKey');
  return { ...(s as unknown as ChartSpec), axis, references };
}

const cache = new Map<string, ChartSpec | null>();

function specFor(name: string, dir: string): ChartSpec | null {
  const file = join(dir, `${name}.json`);
  let spec = cache.get(file);
  if (spec === undefined) {
    spec = existsSync(file) ? validate(JSON.parse(readFileSync(file, 'utf8')), file) : null;
    cache.set(file, spec);
  }
  return spec;
}

/** Share of a whole as an SVG percentage, rounded to 0.001. */
const share = (part: number, whole: number): string => `${+((part / whole) * 100).toFixed(3)}%`;

/** +17.1%, -7.6%, 0.0% */
export const pct = (v: number): string => `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(1)}%`;

/** The two marks of a dumbbell, shared by the plot and the legend. */
const ring = (cx: string, cy: string, hl: string[] = []): Element =>
  h('circle', { className: ['chart-from', ...hl], cx, cy, r: '7' });
const dot = (cx: string, cy: string, hl: string[] = []): Element =>
  h('circle', { className: ['chart-to', ...hl], cx, cy, r: '5' });

function plot(spec: ChartSpec): Element {
  const [lo, hi] = spec.domain;
  const x = (v: number) => share(v - lo, hi - lo);
  const rule = (className: string[], v: number) =>
    h('line', { className, x1: x(v), x2: x(v), y1: '0', y2: '100%' });
  const label = (className: string, v: number, y: string, dy: string, value: string) =>
    h('text', { className: [className], x: x(v), y, dy }, [text(value)]);
  const marks: ElementContent[] = [];

  for (const a of spec.axis) {
    marks.push(
      rule(a.value === 0 ? ['chart-grid', 'chart-zero'] : ['chart-grid'], a.value),
      label('chart-axis', a.value, '100%', '1.35em', a.label),
    );
  }
  for (const r of spec.references) {
    marks.push(
      rule(['chart-ref'], r.value),
      label('chart-reflabel', r.value, '0', '-1.75em', r.label),
      label('chart-reflabel', r.value, '0', '-0.5em', `avg. ${r.value.toFixed(1)}%`),
    );
  }
  const n = spec.rows.length;
  spec.rows.forEach((r, i) => {
    const y = share(i + 0.5, n);
    const hl = r.highlight ? ['is-highlight'] : [];
    // the ring's value, on the side away from the dot
    const out = r.from >= r.to;
    marks.push(
      h('g', { className: ['chart-row'] }, [
        h('title', {}, [text(`${r.label}: ${spec.series.from} ${pct(r.from)}, ${spec.series.to} ${pct(r.to)}`)]),
        h('rect', { className: ['chart-hit'], x: '0', y: share(i, n), width: '100%', height: share(1, n) }),
        h('line', { className: ['chart-link', ...hl], x1: x(r.from), x2: x(r.to), y1: y, y2: y }),
        ring(x(r.from), y, hl),
        dot(x(r.to), y, hl),
        ...(r.highlight
          ? [h('text', { className: ['chart-direct'], x: x(r.from), y, dx: out ? '12' : '-12', dy: '0.35em', textAnchor: out ? 'start' : 'end' }, [text(pct(r.from))])]
          : []),
      ]),
    );
  });

  return h('div', { className: ['chart-plot'] }, [h('svg', { ariaHidden: 'true', focusable: 'false' }, marks)]);
}

function column(className: string, head: string, cells: { value: string; highlight?: boolean }[]): Element {
  return h('div', { className: ['chart-col', ...className.split(' ')] }, [
    h('span', { className: ['chart-colhead'] }, head ? [text(head)] : []),
    ...cells.map((c) => h('span', { className: c.highlight ? ['is-highlight'] : [] }, c.value ? [text(c.value)] : [])),
  ]);
}

function legend(spec: ChartSpec): Element {
  const item = (mark: Element, label: string) =>
    h('span', { className: ['chart-key'] }, [
      h('svg', { className: ['chart-swatch'], ariaHidden: 'true', focusable: 'false' }, [mark]),
      text(label),
    ]);
  return h('div', { className: ['chart-legend'] }, [
    item(ring('50%', '50%'), spec.series.from),
    item(dot('50%', '50%'), spec.series.to),
    ...(spec.references.length > 0
      ? [item(h('line', { className: ['chart-ref'], x1: '50%', x2: '50%', y1: '0', y2: '100%' }), spec.referenceKey)]
      : []),
  ]);
}

/** The phone form: rows and averages in one ranking, highest first. */
function narrow(spec: ChartSpec): Element {
  const bars = [
    ...spec.rows.map((r) => ({ label: r.label, value: r.to, cls: r.highlight ? ['is-highlight'] : [] })),
    ...spec.references.map((r) => ({ label: `${r.label} average`, value: r.value, cls: ['is-average'] })),
  ].sort((a, b) => b.value - a.value);
  const lo = Math.min(0, ...bars.map((b) => b.value));
  const span = Math.max(0, ...bars.map((b) => b.value)) - lo;
  const zero = share(-lo, span);
  return h('div', { className: ['chart-narrow'] }, [
    ...bars.map((b) =>
      h('div', { className: ['chart-rank', ...b.cls] }, [
        h('span', {}, [text(b.label)]),
        h('svg', { ariaHidden: 'true', focusable: 'false' }, [
          h('rect', {
            className: ['chart-bar'],
            x: share(Math.min(0, b.value) - lo, span),
            y: '25%',
            width: share(Math.abs(b.value), span),
            height: '50%',
          }),
          h('line', { className: ['chart-grid', 'chart-zero'], x1: zero, x2: zero, y1: '-2%', y2: '102%' }),
        ]),
        h('span', { className: ['chart-rankvalue'] }, [text(pct(b.value))]),
      ]),
    ),
    ...(spec.references.length > 0
      ? [
          h('div', { className: ['chart-legend'] }, [
            h('span', { className: ['chart-key', 'is-average'] }, [
              h('svg', { className: ['chart-swatch'], ariaHidden: 'true', focusable: 'false' }, [
                h('rect', { className: ['chart-bar'], x: '0', y: '20%', width: '100%', height: '60%' }),
              ]),
              text(spec.referenceKey),
            ]),
          ]),
        ]
      : []),
  ]);
}

export function chartFigure(spec: ChartSpec, img: Element, caption?: Element): Element {
  const src = String(img.properties.src);
  const alt = typeof img.properties.alt === 'string' ? img.properties.alt : '';
  const rows = spec.rows;
  return h(
    'figure',
    { className: ['chart'], role: 'img', ariaLabel: alt, dataFallbackSrc: src, dataFallbackAlt: alt },
    [
      h('div', { className: ['chart-title'] }, [text(spec.title)]),
      h('div', { className: ['chart-wide'] }, [
        h('div', { className: ['chart-subtitle'] }, [text(spec.subtitle)]),
        h('div', { className: ['chart-body'] }, [
          column('chart-band', '', rows.map((r) => ({ value: '', highlight: r.highlight }))),
          column('chart-labels', '', rows.map((r) => ({ value: r.label, highlight: r.highlight }))),
          h('div', { className: ['chart-plotcol'] }, [h('span', { className: ['chart-colhead'] }), plot(spec)]),
          column('chart-values chart-values-to', spec.series.to, rows.map((r) => ({ value: pct(r.to), highlight: r.highlight }))),
        ]),
        legend(spec),
      ]),
      h('div', { className: ['chart-subtitle', 'chart-narrow'] }, [text(spec.narrowSubtitle)]),
      narrow(spec),
      ...(caption ? [caption] : []),
    ],
  );
}

/** The chart image inside a node, if the node is an image-only paragraph or
 * a figure built by rehypeFigures; null otherwise. */
function chartImage(node: Element, dir: string): { img: Element; spec: ChartSpec; caption?: Element } | null {
  const kids = node.children.filter((c) => !isWhitespace(c));
  const img = kids[0];
  if (!img || !isElement(img) || img.tagName !== 'img') return null;
  const match = SRC.exec(String(img.properties.src ?? ''));
  if (!match) return null;
  if (node.tagName === 'p' && kids.length === 1) {
    const spec = specFor(match[1]!, dir);
    return spec ? { img, spec } : null;
  }
  const caption = kids[1];
  if (node.tagName === 'figure' && kids.length === 2 && isElement(caption!) && caption.tagName === 'figcaption') {
    const spec = specFor(match[1]!, dir);
    return spec ? { img, spec, caption } : null;
  }
  return null;
}

export default function rehypeCharts(options: { dir?: string } = {}) {
  const dir = options.dir ?? join(process.cwd(), 'src', 'data', 'charts');
  return (tree: Root): void => {
    const walk = (node: Parent): void => {
      const children = node.children as RootContent[];
      for (let i = 0; i < children.length; i++) {
        const child = children[i]!;
        if (!isElement(child)) continue;
        const found = chartImage(child, dir);
        if (found) children[i] = chartFigure(found.spec, found.img, found.caption);
        else walk(child);
      }
    };
    walk(tree);
  };
}
