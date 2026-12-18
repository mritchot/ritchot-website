/** Cover letter document object → HTML.
 *
 * The header is built by the same shared helper the resume uses, so the two
 * documents carry an identical contact line. Type size is a parameter rather
 * than a constant: the renderer prints the letter at a range of sizes and
 * keeps the largest one that still holds a single page.
 */
import { fontFaceCss, css } from './assets.mjs';
import { icon } from './icons.mjs';
import { contactHtml } from './contact.mjs';
import { absolutize, siteBase } from './links.mjs';
import { esc } from './esc.mjs';

/**
 * @param {object} doc parsed letter
 * @param {{rootSize?: number}} [opts] root size in points; the stylesheet default applies when omitted
 * @returns {string} a complete HTML document
 */
export function renderLetter(doc, { rootSize } = {}) {
  const subject = doc.subject ? `<p class="subject">${doc.subject}</p>` : '';
  const body = doc.body.map((p) => `<p>${p}</p>`).join('\n');
  const override = rootSize ? `\nhtml { font-size: ${rootSize}pt; }` : '';

  // root-relative links in the body resolve against the author's site, the
  // same rewrite the resume gets — a PDF has no origin of its own
  const article = absolutize(
    `<article class="letter">
<header class="head">
<h1 class="name">${esc(doc.name)}</h1>
<p class="contact">${contactHtml(doc.contact, icon)}</p>
</header>
<p class="date">${esc(doc.date)}</p>
${subject}
<div class="body">
${body}
</div>
<p class="signoff">${doc.signoff.join('<br>')}</p>
</article>`,
    siteBase(doc.contact),
  );

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(doc.name)} — Cover Letter</title>
<style>
${fontFaceCss()}
${css('tokens', 'base', 'letter')}${override}
</style>
</head>
<body>
${article}
</body>
</html>`;
}
