/** Inline markdown → HTML, shared by both parsers.
 *
 * marked passes inline HTML through as markup. These documents carry no
 * markup the templates did not write, so an inline HTML token is escaped and
 * prints as the text it was typed as. After a <pre>, <code>, <kbd> or
 * <script> tag, marked marks the following text as already escaped and
 * prints it raw, so text there is escaped too. Emphasis, links and code
 * render as marked renders them, except that a link whose target fails
 * allowedHref prints its text with no anchor, and a target loses the
 * whitespace at its ends. An image is refused: the renderer prints none.
 */
import { Marked } from 'marked';
import { esc } from './esc.mjs';
import { allowedHref, decodeRefs, trimHref } from './links.mjs';

/** The images the current parse met. inline() refuses them once marked
 *  returns, because marked adds a bug-report line to any error thrown inside
 *  it. */
let images = [];

const md = new Marked({
  renderer: {
    html: ({ text }) => esc(text),
    // false hands the link to marked's own renderer
    link({ href, tokens }) {
      return allowedHref(decodeRefs(href)) ? false : this.parser.parseInline(tokens);
    },
  },
  walkTokens: (token) => {
    if (token.type === 'text') token.escaped = false;
    if (token.type === 'image') images.push(token.raw);
    if (token.type === 'link') token.href = trimHref(token.href);
  },
});

/** @param {string} s @returns {string} */
export function inline(s) {
  images = [];
  const html = md.parseInline(s.trim());
  if (images.length) {
    throw new Error(
      `unsupported image — the PDF carries no images. Remove it, or write what it shows as text.` +
        `\n  ${images[0].slice(0, 80)}`,
    );
  }
  return html;
}
