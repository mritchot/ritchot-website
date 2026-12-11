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
 * Chart shape: one horizontal bar and one tick per row, optional vertical
 * reference lines, a zero line when the domain crosses zero.
 *
 * Runs after rehypeShy so the chart text carries no soft hyphens.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Element, ElementContent, Properties, Root, RootContent } from 'hast';

type Parent = Root | Element;

interface ChartRow {
  label: string;
  bar: number;
  tick: number;
  highlight?: boolean;
}

interface ChartSpec {
  title: string;
  subtitle: string;
  domain: [number, number];
  series: { bar: string; tick: string };
  rows: ChartRow[];
  references: { value: number; label: string }[];
}

const SRC = /^\/images\/writing\/([a-z0-9-]+)\.png$/;
const ROW = 10; // viewBox units per row
const REF_STYLES = 2; // .chart-ref-1, .chart-ref-2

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
  if (!isStr(s.title) || !isStr(s.subtitle)) fail('title and subtitle are required');
  const d = s.domain;
  if (!Array.isArray(d) || d.length !== 2 || !isNum(d[0]) || !isNum(d[1]) || d[0] >= d[1]) {
    fail('domain must be [min, max]');
  }
  const series = s.series as Record<string, unknown> | undefined;
  if (!series || !isStr(series.bar) || !isStr(series.tick)) fail('series.bar and series.tick are required');
  if (!Array.isArray(s.rows) || s.rows.length === 0) fail('rows must be a non-empty array');
  const [lo, hi] = d as [number, number];
  const inDomain = (v: number) => v >= lo && v <= hi;
  for (const r of s.rows as Record<string, unknown>[]) {
    if (!isStr(r.label) || !isNum(r.bar) || !isNum(r.tick)) fail('each row needs label, bar, tick');
    if (!inDomain(r.bar as number) || !inDomain(r.tick as number)) fail(`row "${String(r.label)}" falls outside the domain`);
  }
  const refs = s.references ?? [];
  if (!Array.isArray(refs)) fail('references must be an array');
  for (const r of refs as Record<string, unknown>[]) {
    if (!isNum(r.value) || !isStr(r.label)) fail('each reference needs value and label');
  }
  return { ...(s as unknown as ChartSpec), references: refs as ChartSpec['references'] };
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

/** SVG coordinate as an attribute string, rounded to 0.001. */
const n = (v: number): string => String(+v.toFixed(3));

/** +17.1%, -7.6%, 0.0% */
export const pct = (v: number): string => `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(1)}%`;

function plot(spec: ChartSpec): Element {
  const [lo, hi] = spec.domain;
  const x = (v: number) => n(v - lo);
  const height = spec.rows.length * ROW;
  const marks: ElementContent[] = [];

  if (lo < 0 && hi > 0) {
    marks.push(h('line', { className: ['chart-zero'], x1: x(0), x2: x(0), y1: '0', y2: n(height) }));
  }
  spec.references.forEach((r, i) => {
    marks.push(
      h('line', {
        className: ['chart-ref', `chart-ref-${(i % REF_STYLES) + 1}`],
        x1: x(r.value),
        x2: x(r.value),
        y1: '0',
        y2: n(height),
      }),
    );
  });
  spec.rows.forEach((r, i) => {
    const y = i * ROW;
    const from = Math.min(0, r.bar) - lo;
    const to = Math.max(0, r.bar) - lo;
    const hl = r.highlight ? ['is-highlight'] : [];
    marks.push(
      h('rect', { className: ['chart-bar', ...hl], x: n(from), y: n(y + 2.5), width: n(to - from), height: '5' }),
      h('line', { className: ['chart-tick'], x1: x(r.tick), x2: x(r.tick), y1: n(y + 1), y2: n(y + 9) }),
    );
  });

  return h('div', { className: ['chart-plot'] }, [
    h(
      'svg',
      {
        viewBox: `0 0 ${x(hi)} ${height}`,
        preserveAspectRatio: 'none',
        ariaHidden: 'true',
        focusable: 'false',
      },
      marks,
    ),
  ]);
}

function column(className: string, head: string, cells: { value: string; highlight?: boolean }[]): Element {
  return h('div', { className: ['chart-col', className] }, [
    h('span', { className: ['chart-colhead'] }, head ? [text(head)] : []),
    ...cells.map((c) => h('span', { className: c.highlight ? ['is-highlight'] : [] }, [text(c.value)])),
  ]);
}

/** A small SVG key mark. Swatch geometry is fixed; colour comes from the class. */
function swatch(mark: Element): Element {
  return h('svg', { className: ['chart-swatch'], viewBox: '0 0 16 10', ariaHidden: 'true', focusable: 'false' }, [mark]);
}

function legend(spec: ChartSpec): Element {
  const item = (mark: Element, label: string) =>
    h('span', { className: ['chart-key'] }, [swatch(mark), text(label)]);
  return h('div', { className: ['chart-legend'] }, [
    item(h('rect', { className: ['chart-bar'], x: '0', y: '2.5', width: '16', height: '5' }), spec.series.bar),
    item(h('line', { className: ['chart-tick'], x1: '8', x2: '8', y1: '0', y2: '10' }), spec.series.tick),
    ...spec.references.map((r, i) =>
      item(
        h('line', { className: ['chart-ref', `chart-ref-${(i % REF_STYLES) + 1}`], x1: '8', x2: '8', y1: '0', y2: '10' }),
        r.label,
      ),
    ),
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
      h('div', { className: ['chart-subtitle'] }, [text(spec.subtitle)]),
      h('div', { className: ['chart-body'] }, [
        column('chart-labels', '', rows.map((r) => ({ value: r.label, highlight: r.highlight }))),
        h('div', { className: ['chart-plotcol'] }, [h('span', { className: ['chart-colhead'] }), plot(spec)]),
        column('chart-values', spec.series.tick, rows.map((r) => ({ value: pct(r.tick), highlight: r.highlight }))),
        column('chart-values', spec.series.bar, rows.map((r) => ({ value: pct(r.bar), highlight: r.highlight }))),
      ]),
      legend(spec),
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
