/**
 * Rehype plugin: mirror GFM footnotes as inline sidenote elements. From 80.75em
 * the copies float in the note column and the endnotes hide. Below that width a
 * copy is a popover, which islands/piece opens as a bottom sheet; without
 * JavaScript or popover support the reference jumps to the endnote. The small
 * duplication is build-time HTML only.
 */
import type { Element, ElementContent, Root, RootContent } from 'hast';

type Parent = Root | Element;

const isElement = (n: { type: string }): n is Element => n.type === 'element';

/** Deep-copy `nodes` without any backref anchors. GFM nests the arrow inside
 * the definition's last paragraph, so a top-level filter alone would ship it
 * in the sidenote copy of any multi-paragraph footnote. The originals stay
 * untouched — the endnote section keeps its arrows. */
function dropBackrefs(nodes: ElementContent[]): ElementContent[] {
  return nodes
    .filter((c) => !(isElement(c) && c.properties?.dataFootnoteBackref !== undefined))
    .map((c) => (isElement(c) ? { ...c, children: dropBackrefs(c.children) } : c));
}

/** Content for the inline copy. A single-paragraph definition unwraps to its
 * inline children. A multi-block definition keeps its paragraphs, but as
 * block-styled <span>s: the copy sits inside the paragraph that carries the
 * reference, and rehype-raw (which Astro runs after this plugin) closes that
 * paragraph at any nested <p>, stranding the prose after the reference. Any
 * other block, such as a list, would close it too, so it fails the build. Raw
 * HTML inside a paragraph is not parsed yet, so a list in it is not caught. */
function footnoteInline(li: Element): ElementContent[] {
  const kept = dropBackrefs(li.children);
  for (const c of kept) {
    if (c.type === 'text' || (isElement(c) && c.tagName === 'p')) continue;
    const label = String(li.properties.id).replace('user-content-fn-', '');
    throw new Error(`rehype-sidenotes: footnote "${label}" must hold paragraphs only, not a list, code, or another block`);
  }
  const blocks = kept.filter(isElement);
  const first = blocks[0];
  if (first && first.tagName === 'p' && blocks.length === 1) {
    return first.children;
  }
  return kept.map((c) =>
    isElement(c) && c.tagName === 'p'
      ? { ...c, tagName: 'span', properties: { ...c.properties, className: ['sidenote-p'] } }
      : c,
  );
}

export default function rehypeSidenotes() {
  return (tree: Root): void => {
    // 1. Find the GFM footnotes section and collect definitions by id.
    const defs = new Map<string, ElementContent[]>();

    const findSection = (node: Parent): Element | null => {
      for (const child of node.children as RootContent[]) {
        if (!isElement(child)) continue;
        if (child.properties?.dataFootnotes !== undefined) return child;
        const found = findSection(child);
        if (found) return found;
      }
      return null;
    };

    const section = findSection(tree);
    if (!section) return;

    // the back link is an up arrow (U+2191), which the serif font has; it
    // lacks the return arrow (U+21A9), and iOS draws that one as emoji
    const fixBackrefs = (node: Parent): void => {
      for (const child of node.children as RootContent[]) {
        if (!isElement(child)) continue;
        if (child.properties?.dataFootnoteBackref !== undefined) {
          for (const c of child.children) {
            if (c.type === 'text' && c.value.includes('\u21A9')) {
              c.value = c.value.replaceAll('\u21A9\uFE0E', '\u2191').replaceAll('\u21A9', '\u2191');
            }
          }
        } else {
          fixBackrefs(child);
        }
      }
    };
    fixBackrefs(section);

    const collectLis = (node: Parent): void => {
      for (const child of node.children as RootContent[]) {
        if (!isElement(child)) continue;
        if (child.tagName === 'li' && typeof child.properties?.id === 'string') {
          defs.set(child.properties.id, footnoteInline(child));
        } else {
          collectLis(child);
        }
      }
    };
    collectLis(section);

    // 2. After each footnote reference, insert the inline sidenote copy.
    const insertions: Array<{ parent: Parent; index: number; node: Element }> = [];

    const walk = (node: Parent): void => {
      const children = node.children as RootContent[];
      children.forEach((child, index) => {
        if (!isElement(child)) return;

        const ref =
          child.tagName === 'sup'
            ? child.children.find(
                (c): c is Element =>
                  isElement(c) && c.properties?.dataFootnoteRef !== undefined,
              )
            : undefined;

        if (ref && typeof ref.properties?.href === 'string') {
          const id = ref.properties.href.slice(1);
          const content = defs.get(id);
          const number = ref.children
            .map((c) => (c.type === 'text' ? c.value : ''))
            .join('');
          if (content) {
            insertions.push({
              parent: node,
              index: index + 1,
              node: {
                type: 'element',
                tagName: 'small',
                // popover: the narrow-screen sheet (islands/piece opens it)
                properties: { className: ['sidenote'], popover: 'auto', tabIndex: -1, role: 'note' },
                children: [
                  {
                    type: 'element',
                    tagName: 'sup',
                    properties: {},
                    children: [{ type: 'text', value: number }],
                  },
                  { type: 'text', value: ' ' },
                  ...structuredClone(content),
                ],
              },
            });
          }
          return;
        }

        walk(child);
      });
    };
    walk(tree);

    // Apply insertions in reverse so earlier indices stay valid.
    for (const { parent, index, node } of insertions.reverse()) {
      (parent.children as RootContent[]).splice(index, 0, node);
    }
  };
}
