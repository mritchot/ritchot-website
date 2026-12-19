// Pure helpers for scripts/newsletter-draft.mjs: read one post out of the live
// RSS feed and shape it as a Buttondown draft.
const SITE = 'https://ritchot.me';

// &amp; goes last, so an escaped entity in the post (&amp;lt;) survives as &lt;.
function unescapeXml(s) {
  return s
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

function field(item, tag) {
  const open = `<${tag}>`;
  const start = item.indexOf(open);
  const end = item.indexOf(`</${tag}>`);
  return start === -1 || end === -1 ? '' : unescapeXml(item.slice(start + open.length, end));
}

/** The feed entry for a writing slug, or null when the feed does not have it. */
export function findPost(feedXml, slug) {
  const url = `${SITE}/writing/${slug}/`;
  const item = feedXml
    .split('<item>')
    .slice(1)
    .find((i) => field(i, 'link') === url);
  if (!item) return null;
  return {
    title: field(item, 'title'),
    url,
    description: field(item, 'description'),
    html: field(item, 'content:encoded'),
  };
}

const PREVIEW_WORDS = 200;
const TAG = /<(\/?)([a-z][a-z0-9]*)(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
const VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
]);
const FOOTNOTE_REF = /<sup><a\b[^>]*\bdata-footnote-ref\b[^>]*>.*?<\/a><\/sup>/g;

/** The post's opening: whole top-level blocks until there are 200 words, or until
 * the first section break. Footnote markers go, since their notes stay on the site. */
export function preview(html) {
  let depth = 0;
  let end = 0;
  let words = 0;
  for (const tag of html.matchAll(TAG)) {
    const [text, closing, name] = tag;
    if (depth === 0 && words > 0 && /^(h[1-6]|hr|section)$/i.test(name)) break;
    if (closing) depth -= 1;
    else if (!VOID.has(name.toLowerCase())) depth += 1;
    if (depth > 0) continue;
    const start = end;
    end = tag.index + text.length;
    if (!/^h[1-6]$/i.test(name)) {
      words += html.slice(start, end).replace(TAG, ' ').split(/\s+/).filter(Boolean).length;
    }
    if (words >= PREVIEW_WORDS) break;
  }
  return html.slice(0, end).replace(FOOTNOTE_REF, '');
}

/** The create-email request body. `status` is always set, so the API's own default
 * can never send the email. */
export function draftPayload({ title, url, description, html }) {
  if (!html.trim()) throw new Error(`The feed entry has no content: ${url}`);
  if ([title, description, html].some((s) => /\{[{%#]/.test(s))) {
    throw new Error('The post contains template syntax ({{, {% or {#) that Buttondown would run.');
  }
  const opening = preview(html);
  if (!opening.trim()) throw new Error(`The feed entry gives an empty preview: ${url}`);
  return {
    subject: title,
    description,
    canonical_url: url,
    archival_mode: 'disabled',
    status: 'draft',
    body:
      '<!-- buttondown-editor-mode: fancy -->' +
      opening +
      `<p><strong><a href="${url}">Continue reading on ritchot.me</a></strong></p>`,
  };
}

/** True when a post already has an email, so a second run makes no duplicate. */
export function hasEmailFor(emails, url) {
  return emails.some((e) => e.canonical_url === url && e.status !== 'deleted');
}
