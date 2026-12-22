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
import { Lexer, Marked } from 'marked';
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

/** Markdown that marked leaves as text: bold without a partner, and a link
 *  whose target it does not accept. */
export const LEFTOVER = /\*\*|\]\(/;
/** A character reference. A capital needs two characters after it, because S&OP;
 *  and Q&As; are text. */
const REFERENCE = /&(?:#|[a-z]|[A-Z]\w)\w+;/;

/**
 * Whether text that prints as typed, not through inline(), holds markdown,
 * which would print as raw characters. An asterisk inside a word, as in
 * M*A*S*H, or after a grade, as in A*A*, is text, although marked reads a pair
 * of them as emphasis. A pair around the end of a word, as in Dev*Ops*, counts
 * as markdown.
 *
 * @param {string} source the markdown that holds the text
 * @param {string} [printed] the part of it that prints
 * @param {number} [from] where that part starts
 * @returns {boolean}
 */
export function hasMarkdown(source, printed = source, from = 0) {
  if (LEFTOVER.test(printed) || REFERENCE.test(printed)) return true;
  let at = 0;
  return Lexer.lexInline(source).some((t) => {
    const start = at;
    at += t.raw.length;
    if (at <= from || t.type === 'text' || t.raw.trim() === (t.text ?? '').trim()) return false;
    const inWord =
      t.type === 'em' &&
      /[\p{L}\p{N}]$/u.test(source.slice(0, start)) &&
      (/^[\p{L}\p{N}]/u.test(source.slice(at)) || /(?<![\p{L}\p{N}])[\p{Lu}\p{N}]$/u.test(t.text));
    // what stands between the two asterisks still counts
    return !inWord || hasMarkdown(t.text, '', from - start - 1);
  });
}
