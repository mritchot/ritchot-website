/** Resume document object → HTML.
 *
 * The markup deliberately reproduces the ritchot.me resume page element for
 * element, including the aria-labelledby hooks the print stylesheet uses for
 * its break-inside rules. Changing an element or class here silently breaks
 * the ported stylesheet — keep the two in step.
 */
import { fontFaceCss, css } from './assets.mjs';
import { icon } from './icons.mjs';
import { absolutize, allowedHref, siteBase } from './links.mjs';
import { contactHtml } from './contact.mjs';
import { esc, escAttr } from './esc.mjs';

const SEP = '<span aria-hidden="true">·</span>';

const link = (url, body, cls) =>
  url && allowedHref(url) ? `<a${cls ? ` class="${cls}"` : ''} href="${escAttr(url)}">${body}</a>` : body;

function head(doc) {
  return `<header class="head">
<h1 class="name">${esc(doc.name)}</h1>
<p class="contact">${contactHtml(doc.contact, icon)}</p>
</header>`;
}

function section(id, heading, body) {
  return `<section aria-labelledby="rs-${id}">
<h2 id="rs-${id}">${heading}</h2>
${body}
</section>`;
}

const bullets = (list) =>
  list.length ? `<ul class="bullets">${list.map((b) => `<li>${b}</li>`).join('')}</ul>` : '';

function featured(f) {
  const heading = `Featured project<span class="fdash" aria-hidden="true"> — </span><span class="ftitle">${esc(f.title)}</span>`;
  const links = f.links.length
    ? `<p class="featured-links">${f.links
        .map((l) => (allowedHref(l.url) ? `<a href="${escAttr(l.url)}">${esc(l.label)} ↗</a>` : `<span>${esc(l.label)}</span>`))
        .join('')}</p>`
    : '';
  return section('featured', heading, `${bullets(f.bullets)}${links}`);
}

// the first slot is parseInline output and already escaped; the others are raw
const meta = (a, b, c) =>
  `<p class="meta"><strong>${a}</strong>${SEP}<span>${esc(b)}</span>${SEP}<span class="period">${esc(c)}</span></p>`;

function experience(list) {
  const body = list
    .map(
      (j) => `<div class="entry">
<h3>${link(j.url, esc(j.title), 'doc')}</h3>
${meta(j.org, j.location, j.period)}
${bullets(j.bullets)}
</div>`,
    )
    .join('');
  return section('experience', 'Experience', body);
}

function education(list) {
  const body = list
    .map(
      (e) => `<div class="entry">
<h3>${link(e.url, esc(e.degree), 'doc')}</h3>
${meta(e.school, e.location, e.year)}
${bullets(e.notes)}
</div>`,
    )
    .join('');
  return section('education', 'Education', body);
}

function certifications(groups) {
  const body = groups
    .map((g) => {
      const items = g.items
        .map(
          (c) => `<li><span class="cname">${c.name}</span>` +
            `<span class="csep" aria-hidden="true"> — </span><span class="cissuer">${c.issuer}</span>` +
            `<span class="csep" aria-hidden="true"> · </span><span class="cyear">${esc(c.year)}</span></li>`,
        )
        .join('');
      const title = g.group ? `<h3>${g.group}</h3>` : '';
      return `<div class="certgroup">${title}<ul class="certs">${items}</ul></div>`;
    })
    .join('');
  return section('certifications', 'Certifications', body);
}

/**
 * Type size is a parameter rather than a constant, matching the letter: the
 * renderer prints the resume at a range of sizes and keeps the largest that
 * still holds the page limit. Omitting it leaves the stylesheet default, which
 * is the size the website prints at.
 *
 * @param {object} doc parsed resume
 * @param {{rootSize?: number}} [opts] root size in points
 * @returns {string} a complete HTML document
 */
export function renderResume(doc, { rootSize } = {}) {
  const body = [
    head(doc),
    doc.summary ? section('summary', 'Summary', `<p class="summary">${doc.summary}</p>`) : '',
    doc.competencies.length
      ? section(
          'competencies',
          'Core competencies',
          `<ul class="competencies">${doc.competencies.map((c) => `<li>${c}</li>`).join('')}</ul>`,
        )
      : '',
    doc.featured ? featured(doc.featured) : '',
    doc.experience.length ? experience(doc.experience) : '',
    doc.education.length ? education(doc.education) : '',
    doc.certifications.length ? certifications(doc.certifications) : '',
  ].join('\n');

  const article = absolutize(`<article class="resume">\n${body}\n</article>`, siteBase(doc.contact));
  const override = rootSize ? `\nhtml { font-size: ${rootSize}pt; }` : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(doc.name)} — Resume</title>
<style>
${fontFaceCss()}
${css('tokens', 'base', 'resume')}${override}
</style>
</head>
<body>
${article}
</body>
</html>`;
}
