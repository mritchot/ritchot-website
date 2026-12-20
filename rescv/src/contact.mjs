/** Contact line parsing, shared by the resume and the cover letter.
 *
 * Both documents carry the same header, so both parse it the same way: a bold
 * location plus links in one of four recognized roles — email, LinkedIn,
 * GitHub, and the author's own site.
 *
 * Anything else in that line is not a contact detail. A program or portfolio
 * URL belongs with the work it documents: in the resume's featured-project
 * links line, or in the body of the letter that discusses it. Those are
 * returned separately so the caller can report them; nothing is dropped
 * silently.
 *
 * Labels for the recognized roles are normalized to the ones the website uses,
 * so the personal site reads "Website" however the markdown happens to write
 * it. The email renders as the address itself, as on the site.
 */

import { marked } from 'marked';
import { esc, escAttr } from './esc.mjs';
import { allowedHref } from './links.mjs';

/**
 * Lifts the contact line out of any document that carries one — the first
 * paragraph, in both document types. Lets a letter take its header from the
 * resume it ships with, so the pair matches by construction rather than by
 * remembering to keep two files in step.
 *
 * @param {string} md
 * @returns {{items: Array<object>, extra: Array<object>}}
 */
export function contactFromMarkdown(md) {
  const paragraph = marked.lexer(md).find((t) => t.type === 'paragraph');
  if (!paragraph) throw new Error('no contact line found');
  return parseContact(paragraph);
}

/**
 * @param {object} paragraph a marked paragraph token
 * @returns {{items: Array<object>, extra: Array<object>}}
 */
export function parseContact(paragraph) {
  const items = [];
  const extra = [];

  const mailto = paragraph.tokens.find((t) => t.type === 'link' && t.href.startsWith('mailto:'));
  const emailDomain = mailto?.href.split('@')[1]?.toLowerCase() ?? null;

  for (const tok of paragraph.tokens) {
    if (tok.type === 'strong') {
      items.push({ icon: 'pin', label: tok.text, url: null });
      continue;
    }
    if (tok.type !== 'link') continue;

    const role = roleFor(tok.href, emailDomain);
    if (role) items.push({ icon: role.icon, label: role.label ?? tok.text, url: tok.href });
    else extra.push({ label: tok.text, url: tok.href });
  }

  return { items, extra };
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
