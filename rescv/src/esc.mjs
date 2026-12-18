/** Escaping for raw interpolations only. Anything marked's parseInline
 * produced is already entity-escaped by marked; these cover the fields the
 * templates interpolate verbatim (names, dates, meta fields, labels, hrefs),
 * where a literal `<` would otherwise swallow the text after it as a tag. */

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
