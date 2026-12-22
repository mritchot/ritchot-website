/** Contact line parsing, shared by the resume and the cover letter.
 *
 * Both documents carry the same header, so both parse it the same way: a bold
 * location plus links in one of four recognized roles — email, LinkedIn,
 * GitHub, and the author's own site.
 *
 * Anything else in that line is not a contact detail. A program or portfolio
 * URL belongs with the work it documents: in the resume's featured-project
 * links line, or in the body of the letter that discusses it. Those are
 * returned separately so the caller can report them, and so is any text
 * between the items other than a separator; nothing is dropped silently. An
 * image is refused, as it is in the rest of the document.
 *
 * Labels for the recognized roles are normalized to the ones the website uses,
 * so the personal site reads "Website" however the markdown happens to write
 * it. The email renders as the address itself, as on the site.
 */

import { marked } from 'marked';
import { esc, escAttr } from './esc.mjs';
import { hasMarkdown } from './inline.mjs';
import { allowedHref, trimHref } from './links.mjs';

/**
 * The name, from the level-one heading that opens both documents. A second one
 * would replace it in the header, the page title, and the PDF's author.
 *
 * @param {object} heading a marked heading token
 * @param {string} name the name found so far
 * @returns {string}
 */
export function parseName(heading, name) {
  const text = heading.text.trim();
  if (name) {
    throw new Error(
      `a second level-one heading, "# ${text}" — it would replace the name "${name}" in the PDF ` +
        `silently. Keep one # Name heading, at the top.`,
    );
  }
  if (hasMarkdown(text)) {
    throw new Error(
      `malformed heading "# ${text}" — its markdown would print as raw characters. ` +
        `Write it as # Name, in plain text.`,
    );
  }
  return text;
}

/** What may stand between two contact items. */
const SEPARATORS = /[\s|·•]+/gu;

/**
 * Lifts the contact line out of any document that carries one — the first
 * paragraph, in both document types. Lets a letter take its header from the
 * resume it ships with, so the pair matches by construction rather than by
 * remembering to keep two files in step.
 *
 * @param {string} md
 * @returns {{items: Array<object>, extra: Array<object>, dropped: Array<string>}}
 */
export function contactFromMarkdown(md) {
  const paragraph = marked.lexer(md).find((t) => t.type === 'paragraph');
  if (!paragraph) throw new Error('no contact line found');
  return parseContact(paragraph);
}

/**
 * @param {object} paragraph a marked paragraph token
 * @returns {{items: Array<object>, extra: Array<object>, dropped: Array<string>}}
 */
export function parseContact(paragraph) {
  const items = [];
  const extra = [];
  const dropped = [];

  const links = new Map(
    paragraph.tokens.filter((t) => t.type === 'link').map((t) => [t, trimHref(t.href)]),
  );
  const mailto = [...links.values()].find((href) => href.startsWith('mailto:'));
  const emailDomain = mailto?.split('@')[1]?.toLowerCase() ?? null;

  for (const tok of paragraph.tokens) {
    if (tok.type === 'strong') {
      items.push({ icon: 'pin', label: tok.text, url: null });
      continue;
    }
    if (tok.type === 'image') {
      throw new Error(
        `unsupported image in the contact line — the PDF carries no images. Remove it.` +
          `\n  ${tok.raw.slice(0, 80)}`,
      );
    }
    if (tok.type !== 'link') {
      const text = (tok.raw ?? '').replace(SEPARATORS, ' ').trim();
      if (text) dropped.push(text);
      continue;
    }

    const href = links.get(tok);
    const role = roleFor(href, emailDomain);
    if (role) items.push({ icon: role.icon, label: role.label ?? tok.text, url: href });
    else extra.push({ label: tok.text, url: href });
  }

  return { items, extra, dropped };
}

/**
 * The personal site is identified by matching the link host against the email
 * domain, so no domain is hard-coded. A subdomain is a different site.
 */
function roleFor(href, emailDomain) {
  // the email renders as the address itself, as on the site, whatever the
  // markdown wrote as the link text
  if (href.startsWith('mailto:')) return { icon: 'envelope', label: href.slice('mailto:'.length) };

  let host;
  try {
    host = new URL(href).hostname.toLowerCase();
  } catch {
    return null;
  }

  if (/(^|\.)linkedin\.com$/.test(host)) return { icon: 'linkedin', label: 'LinkedIn' };
  if (/(^|\.)github\.com$/.test(host)) return { icon: 'github', label: 'GitHub' };
  if (emailDomain && (host === emailDomain || host === `www.${emailDomain}`)) {
    return { icon: 'globe', label: 'Website' };
  }
  return null;
}

/** Renders the shared header contact line. */
export function contactHtml(items, icon) {
  return items
    .map(
      (c) =>
        `<span class="item">${icon(c.icon)}` +
        `${c.url && allowedHref(c.url) ? `<a href="${escAttr(c.url)}">${esc(c.label)}</a>` : esc(c.label)}</span>`,
    )
    .join('<span aria-hidden="true">·</span>');
}
