/** Escaping for raw interpolations only. The parsers' inline() output is
 * already escaped: marked escapes text and code, and inline() escapes the
 * inline HTML that marked's parseInline passes through as markup. These cover
 * the fields the templates interpolate verbatim (names, dates, meta fields,
 * labels, hrefs), where a literal `<` would otherwise swallow the text after
 * it as a tag. */

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
