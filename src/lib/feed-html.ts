/** Feed-content HTML transforms. Astro-free on purpose: `npm test` runs this
 * module under plain Node, where writing.ts's astro:content import cannot
 * resolve. writing.ts re-exports feedHtml for the feed endpoints. */

/** Feed content is the build-rendered page HTML minus its page-only markup:
 * the inline sidenote copies rehype-sidenotes injects for the margin-note
 * layout (feed readers load no site CSS, so both copies of every footnote
 * would render, one spliced mid-sentence) and the baked soft hyphens.
 * Root-relative href/src values then resolve against the site origin, and
 * fragment-only anchors (e.g. footnote links like #user-content-fn-1) against
 * the page's own permalink — feed readers handle relative references
 * unreliably. Page HTML is untouched. */
export function feedHtml(html: string, site: URL | string, pageUrl: string): string {
  // The copies are build-generated (class first, then popover attributes),
  // and the corpus holds no raw <small>, so the non-greedy match cannot end
  // early.
  const stripped = chartsToImages(html)
    .replace(/<small class="sidenote"[^>]*>[\s\S]*?<\/small>/g, '')
    .replaceAll('\u00ad', '');
  return absolutizeHtml(stripped, site, pageUrl);
}

/** rehype-charts figures are styled entirely by site CSS, which feed readers
 * never load; each goes back to the PNG it replaced, keeping any caption.
 * The attribute values are already HTML-escaped by the page serializer, so
 * they are reused verbatim. The serializer leaves `>` raw inside a value, so
 * the opening tag is matched over whole quoted values. A chart figure holds
 * no nested <figure>. */
function chartsToImages(html: string): string {
  return html.replace(
    /(<figure class="chart"(?:[^>"]|"[^"]*")*>)([\s\S]*?)<\/figure>/g,
    (figure: string, open: string, inner: string) => {
      const src = attr(open, 'data-fallback-src');
      const alt = attr(open, 'data-fallback-alt');
      if (src === undefined || alt === undefined) return figure;
      const caption = /<figcaption>[\s\S]*?<\/figcaption>/.exec(inner)?.[0] ?? '';
      return `<figure><img src="${src}" alt="${alt}">${caption}</figure>`;
    },
  );
}

/** A double-quoted attribute's value in an opening tag, as the page
 * serializer writes it. Attributes are read in order, so text inside one
 * value is never taken for another's name. */
function attr(tag: string, name: string): string | undefined {
  for (const m of tag.matchAll(/\s([\w-]+)="([^"]*)"/g)) if (m[1] === name) return m[2];
  return undefined;
}

/** XML-escapes text for element and attribute context. One unescaped `&`
 * invalidates a whole Atom document, and readers drop it wholesale. */
export function escapeXml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function absolutizeHtml(html: string, site: URL | string, pageUrl?: string): string {
  const origin = String(site).replace(/\/+$/, '');
  let out = html.replace(/(href|src)="\/(?!\/)/g, `$1="${origin}/`);
  if (pageUrl) out = out.replace(/(href|src)="(#[^"]*)"/g, `$1="${pageUrl}$2"`);
  return out;
}
