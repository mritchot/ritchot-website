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

/** The create-email request body. `status` is always set, so the API's own default
 * can never send the email. */
export function draftPayload({ title, url, description, html }) {
  if (!html.trim()) throw new Error(`The feed entry has no content: ${url}`);
  if ([title, description, html].some((s) => /\{[{%#]/.test(s))) {
    throw new Error('The post contains template syntax ({{, {% or {#) that Buttondown would run.');
  }
  return {
    subject: title,
    description,
    canonical_url: url,
    archival_mode: 'disabled',
    status: 'draft',
    body:
      '<!-- buttondown-editor-mode: fancy -->' +
      `<p><a href="${url}">Read this on ritchot.me</a></p>` +
      html,
  };
}

/** True when a post already has an email, so a second run makes no duplicate. */
export function hasEmailFor(emails, url) {
  return emails.some((e) => e.canonical_url === url && e.status !== 'deleted');
}
