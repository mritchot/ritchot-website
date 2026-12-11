/**
 * Rehype plugin: mark numeric table columns. A column whose body cells all
 * read as figures ($83, +17%, -29%, 1,280) gets class `num` on every cell,
 * header included, so the stylesheet can right-align it. Markdown tables
 * carry no alignment unless the author writes `---:`; this keeps figures
 * lined up without asking for that in the source.
 */
import type { Element, ElementContent, Root, RootContent } from 'hast';

type Parent = Root | Element;

const NUMERIC = /^[-+−]?\$?\d[\d,]*(\.\d+)?%?$/;

const isElement = (n: ElementContent | RootContent): n is Element => n.type === 'element';

const textOf = (n: ElementContent): string =>
  n.type === 'text' ? n.value : isElement(n) ? n.children.map(textOf).join('') : '';

const rowsIn = (table: Element, section: 'thead' | 'tbody'): Element[] =>
  table.children
    .filter((c): c is Element => isElement(c) && c.tagName === section)
    .flatMap((s) => s.children.filter((r): r is Element => isElement(r) && r.tagName === 'tr'));

const cellsOf = (row: Element): Element[] =>
  row.children.filter((c): c is Element => isElement(c) && (c.tagName === 'td' || c.tagName === 'th'));

function addClass(el: Element, name: string): void {
  const current = el.properties.className;
  const list = Array.isArray(current) ? current.map(String) : [];
  if (!list.includes(name)) el.properties.className = [...list, name];
}

function markNumeric(table: Element): void {
  const body = rowsIn(table, 'tbody').map(cellsOf);
  if (body.length === 0) return;
  const width = Math.max(...body.map((r) => r.length));
  for (let col = 0; col < width; col++) {
    const values = body.map((r) => r[col]).filter((c): c is Element => c !== undefined);
    const numeric =
      values.length === body.length &&
      values.every((c) => NUMERIC.test(c.children.map(textOf).join('').trim()));
    if (!numeric) continue;
    for (const row of [...rowsIn(table, 'thead').map(cellsOf), ...body]) {
      const cell = row[col];
      if (cell) addClass(cell, 'num');
    }
  }
}

export default function rehypeTables() {
  return (tree: Root): void => {
    const walk = (node: Parent): void => {
      for (const child of node.children as RootContent[]) {
        if (!isElement(child)) continue;
        if (child.tagName === 'table') markNumeric(child);
        else walk(child);
      }
    };
    walk(tree);
  };
}
