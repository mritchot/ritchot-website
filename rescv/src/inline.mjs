/** Inline markdown → HTML, shared by both parsers.
 *
 * marked passes inline HTML through as markup. These documents carry no
 * markup the templates did not write, so an inline HTML token is escaped and
 * prints as the text it was typed as. After a <pre>, <code>, <kbd> or
 * <script> tag, marked marks the following text as already escaped and
 * prints it raw, so text there is escaped too. Emphasis, links and code
 * render as marked renders them, except that a link whose target fails
 * allowedHref prints its text with no anchor.
 */
import { Marked } from 'marked';
import { esc } from './esc.mjs';
import { allowedHref, decodeRefs } from './links.mjs';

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
  },
});

/** @param {string} s @returns {string} */
export const inline = (s) => md.parseInline(s.trim());
