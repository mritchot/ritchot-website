/** Link handling for documents that outlive their origin.
 *
 * A PDF has no base URL, so a root-relative href like /docs/degree.pdf is dead
 * the moment the file leaves the machine that made it. Every such link is
 * rewritten against the author's own site, which the document already names in
 * its contact line — nothing is hard-coded here.
 */

/** @param {Array<{icon: string, url: string|null}>} contact @returns {string|null} */
export function siteBase(contact) {
  const site = contact.find((c) => c.icon === 'globe' && c.url);
  if (!site) return null;
  try {
    return new URL(site.url).origin;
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
