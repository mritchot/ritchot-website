/** Stylesheet and webfont loading.
 *
 * Fonts are base64-inlined into the generated HTML rather than linked. The
 * renderer feeds Chromium a document string with no origin, so there is no
 * base URL for relative font paths to resolve against and no server to fetch
 * them from. Inlining removes the whole class of problem, and the four latin
 * subsets total under 100 KB. The files are the site's own, in public/fonts/.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const FACES = [
  { family: 'Source Serif 4', file: 'source-serif-4-latin-var.woff2', weight: '400 700', style: 'normal' },
  { family: 'Source Serif 4', file: 'source-serif-4-latin-var-italic.woff2', weight: '400 700', style: 'italic' },
  { family: 'IBM Plex Mono', file: 'ibm-plex-mono-latin-400.woff2', weight: '400', style: 'normal' },
  { family: 'IBM Plex Mono', file: 'ibm-plex-mono-latin-500.woff2', weight: '500', style: 'normal' },
];

// per-process caches: the fitting ladder rebuilds the document up to a dozen
// times per run, and these inputs cannot change mid-run
let fontCss = null;
const cssCache = new Map();

/** @returns {string} @font-face rules with the woff2 payloads inlined. */
export function fontFaceCss() {
  fontCss ??= FACES.map(({ family, file, weight, style }) => {
    const b64 = readFileSync(join(root, '..', 'public/fonts', file)).toString('base64');
    return `@font-face {
  font-family: '${family}';
  src: url(data:font/woff2;base64,${b64}) format('woff2');
  font-weight: ${weight};
  font-style: ${style};
  font-display: block;
}`;
  }).join('\n');
  return fontCss;
}

/**
 * Concatenate stylesheets from assets/css in the order given.
 * @param {...string} names basenames without the .css extension
 * @returns {string}
 */
export function css(...names) {
  return names
    .map((n) => {
      if (!cssCache.has(n)) cssCache.set(n, readFileSync(join(root, 'assets/css', `${n}.css`), 'utf8'));
      return cssCache.get(n);
    })
    .join('\n');
}
