/** Link handling for documents that outlive their origin.
 *
 * A PDF has no base URL, so a root-relative href like /docs/degree.pdf is dead
 * the moment the file leaves the machine that made it. Every such link is
 * rewritten against the author's own site, which the document already names in
 * its contact line — nothing is hard-coded here.
 */

/** The schemes a link may carry into the document. */
const SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);
const EDGES = /^[\s\p{Cc}]+|[\s\p{Cc}]+$/gu;
const SCHEME = /^[a-z][a-z\d+.-]*:/i;

/**
 * Whether a link target may become an href. An absolute URL needs one of
 * SCHEMES; a relative or scheme-less target passes, as it always has. The
 * scheme is read from the parsed URL after whitespace and control characters
 * leave both ends, so case, a tab inside the scheme or a leading space change
 * nothing. A target with a scheme whose remainder does not parse is judged on
 * that scheme.
 *
 * @param {string} url
 * @returns {boolean}
 */
export function allowedHref(url) {
  const target = String(url).replace(EDGES, '');
  let scheme;
  try {
    scheme = new URL(target).protocol;
  } catch {
    // the parser drops tabs and line breaks before it reads a scheme
    scheme = SCHEME.exec(target.replace(/[\t\n\r]/g, ''))?.[0].toLowerCase();
  }
  return scheme === undefined || SCHEMES.has(scheme);
}

/** The named references that decode to characters a scheme can hold or the
 *  URL parser drops; `fjlig` is the one that decodes to letters. Every other
 *  named reference decodes to a character that ends a scheme, as the `&` left
 *  in its place does. */
const NAMED = new Map([
  ['Tab', '\t'],
  ['NewLine', '\n'],
  ['colon', ':'],
  ['period', '.'],
  ['plus', '+'],
  ['fjlig', 'fj'],
]);

/**
 * marked writes an href's character references into the HTML as they are, so
 * the reader decodes `javascript&colon;` to `javascript:`. This decodes them
 * as far as the scheme check needs: numeric references in full, any above
 * ASCII as U+FFFD, and the named references in NAMED.
 *
 * @param {string} href
 * @returns {string}
 */
export function decodeRefs(href) {
  return href.replace(/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|(\w+));/g, (ref, dec, hex, name) => {
    if (name !== undefined) return NAMED.get(name) ?? ref;
    const code = dec !== undefined ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code < 0x80 ? String.fromCharCode(code) : '\uFFFD';
  });
}

/** The schemes a site link needs before its origin can resolve other links. */
const BASES = new Set(['http:', 'https:']);

/**
 * The origin root-relative links resolve against: the site link's, when that
 * link is http or https. Any other site link gives no base, so root-relative
 * links stay relative and the CLI reports them.
 *
 * @param {Array<{icon: string, url: string|null}>} contact
 * @returns {string|null}
 */
export function siteBase(contact) {
  const site = contact.find((c) => c.icon === 'globe' && c.url);
  if (!site) return null;
  try {
    const url = new URL(site.url);
    return BASES.has(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} html
 * @param {string|null} base
 * @returns {string} the same HTML with root-relative hrefs made absolute
 */
export function absolutize(html, base) {
  if (!base) return html;
  return html.replace(/href="(\/[^"]*)"/g, (_, path) => `href="${new URL(path, base).href}"`);
}

/** @returns {number} how many root-relative hrefs the HTML still carries */
export function countRelative(html) {
  return (html.match(/href="\/[^"]*"/g) ?? []).length;
}
