#!/usr/bin/env node
/** Smoke test. Renders both fixtures end to end and checks the results, and
 *  pins the pure parsing contracts — including every refusal path that exists
 *  because silent loss in a submission document is the worst failure mode.
 *  Uses invented content only, so it runs anywhere without private files. */
import '../../scripts/lib/ensure-node22.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { parseResume } from '../src/parse-resume.mjs';
import { renderResume } from '../src/template-resume.mjs';
import { parseLetter, formatDate } from '../src/parse-letter.mjs';
import { renderLetter } from '../src/template-letter.mjs';
import { renderFitted, PAGE, LETTER_SIZES, RESUME_SIZES } from '../src/pdf.mjs';
import { countMarkerAnnotations } from '../../scripts/lib/page-balance.mjs';
import { contactFromMarkdown } from '../src/contact.mjs';
import { absolutize, allowedHref, countRelative, siteBase } from '../src/links.mjs';
import { args } from '../src/cli.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;

function check(label, ok, detail = '') {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
}

/** Asserts fn throws and the message matches. */
function throws(label, fn, re) {
  try {
    fn();
    check(label, false, 'did not throw');
  } catch (err) {
    check(label, re.test(err.message), err.message.split('\n')[0]);
  }
}

/** The last page, from 1, that carries a link to url, or 0. Chromium leaves a
 *  sliver of a link it pushed to the next page, so the first page can be wrong. */
const linkPage = (pdf, url) =>
  1 +
  pdf
    .getPages()
    .findLastIndex((page) => page.node.Annots()?.asArray().some((ref) => pdf.context.lookup(ref).toString().includes(url)));
const loadPdf = async (name) => PDFDocument.load(await readFile(join(root, 'out', name)), { updateMetadata: false });

// --- resume parsing ---------------------------------------------------------

const resume = parseResume(await readFile(join(root, 'fixtures/resume-sample.md'), 'utf8'));
check('resume: name parsed', resume.name === 'Jordan Avery');
check('resume: five contact items', resume.contact.length === 5, `${resume.contact.length}`);
check('resume: personal site labeled Website', resume.contact.at(-1).label === 'Website');
check('resume: featured links parsed', resume.featured.links.length === 2);
check('resume: certification groups parsed', resume.certifications.length === 2);
check('resume: experience entries parsed', resume.experience.length === 2);

const contactDoc = (line) => `# N\n\n${line}\n`;
const certDoc = (lines) => `${contactDoc('**L** | [e](mailto:e@x.y)')}\n## Certifications\n\n${lines}\n`;

throws(
  'resume: second credential on one line refused',
  () => parseResume(certDoc('- **A** — Issuer A • 2024 — **B** — Issuer B • 2025')),
  /one " — " separator/,
);
throws(
  'resume: issuer-grouped credential list refused',
  () => parseResume(certDoc('- **A** — Issuer • 2024 • 2025')),
  /one " • " separator/,
);
throws(
  'resume: em dash inside a credential name refused',
  () => parseResume(certDoc('- **A — level two** — Issuer • 2024')),
  /one " — " separator/,
);
check(
  'resume: adjacent list tokens append instead of overwriting',
  parseResume(certDoc('- **A** — X • 2020\n* **B** — Y • 2021')).certifications[0].items.length === 2,
);
throws(
  'resume: unknown section heading refused',
  () => parseResume(`${contactDoc('**L** | [e](mailto:e@x.y)')}\n## Awards\n\ntext\n`),
  /unknown section "## Awards"/,
);
throws(
  'resume: stray second paragraph in an entry refused',
  () =>
    parseResume(
      `${contactDoc('**L** | [e](mailto:e@x.y)')}\n## Experience\n\n### Role\n\n**Org** | 2020 | City\n\nStray prose.\n`,
    ),
  /unexpected extra paragraph/,
);
throws(
  'resume: second Core Competencies paragraph refused',
  () =>
    parseResume(
      `${contactDoc('**L** | [e](mailto:e@x.y)')}\n## Core Competencies\n\nA | B | C\n\nLanguages: English, French\n`,
    ),
  /extra paragraph under Core Competencies/,
);
throws(
  'resume: second Summary paragraph refused',
  () =>
    parseResume(`${contactDoc('**L** | [e](mailto:e@x.y)')}\n## Summary\n\nFirst paragraph.\n\nSecond paragraph.\n`),
  /extra paragraph under Summary/,
);

const head = contactDoc('**L** | [e](mailto:e@x.y)');
throws(
  'resume: a block no section takes is refused, not dropped',
  () => parseResume(`${head}\n## Summary\n\nText.\n\n> a quote\n`),
  /unsupported blockquote block in the Summary section/,
);
throws(
  'resume: a ### heading outside Experience and Education refused',
  () => parseResume(`${head}\n## Certifications\n\n### Group\n\n- **A** — X • 2020\n`),
  /unsupported ### heading block in the Certifications section/,
);
throws(
  'resume: an Experience paragraph before any ### entry refused',
  () => parseResume(`${head}\n## Experience\n\n**Org** | 2020 | City\n`),
  /unsupported paragraph block in the Experience section/,
);
throws(
  'resume: a second paragraph before the first section refused',
  () => parseResume(`${head}\nStray prose.\n\n## Summary\n\nText.\n`),
  /unsupported paragraph block in the header/,
);

throws(
  'resume: a second level-one heading refused',
  () => parseResume(`${head}\n## Summary\n\nText.\n\n# Awards\n`),
  /^a second level-one heading, "# Awards" .* replace the name "N" .* Keep one # Name heading/,
);
const entryDoc = (section, meta) => `${head}\n## ${section}\n\n### Name\n\n${meta}\n\n- a bullet\n`;
for (const meta of ['**Org** | 2020 – 2022 | City | Part-time', '**Org** | 2020', '**Org** | 2020 |', '**Org** | | City', '**Org**']) {
  throws(
    `resume: Experience meta line ${JSON.stringify(meta)} refused`,
    () => parseResume(entryDoc('Experience', meta)),
    /^malformed meta line in the "Name" experience entry .* three fields, \*\*Org\*\* \| Period \| Location,/,
  );
}
check(
  'resume: a closing pipe on a meta line adds no field',
  parseResume(entryDoc('Experience', '**Org** | 2020 | City |')).experience[0].location === 'City',
);
throws(
  'resume: a fourth field on an Education meta line refused',
  () => parseResume(entryDoc('Education', '**School** | City | 2020 | Honors')),
  /^malformed meta line in the "Name" education entry .* three fields, \*\*School\*\* \| Location \| Year,/,
);
throws(
  'resume: an Experience entry with no meta line refused',
  () => parseResume(entryDoc('Experience', '')),
  /^no meta line in the "Name" experience entry .* one \*\*Org\*\* \| Period \| Location line/,
);
throws(
  'resume: an Education entry with no meta line refused, also ahead of a complete one',
  () => parseResume(`${head}\n## Education\n\n### Name\n\n### Other\n\n**School** | City | 2020\n`),
  /^no meta line in the "Name" education entry .* one \*\*School\*\* \| Location \| Year line/,
);

// the headings and the last two meta fields print as typed, so markdown there would show
const roleOf = (title) => parseResume(`${head}\n## Experience\n\n### ${title}\n\n**Org** | 2020 | City\n`).experience[0];
const metaOf = (meta) => parseResume(entryDoc('Experience', meta)).experience[0];
for (const title of [
  '**Role**',
  '[**Role**](https://example.org/r)',
  '[A](https://example.org/a) / [B](https://example.org/b)',
  '[Role](https://example.org/r_(x))',
  'Role \\& Lead',
  'A*B \\& C*D',
  'Role &amp; Lead',
  '&Eacute;cole Lead',
  'Dev*Ops* Lead',
]) {
  throws(`resume: heading ${JSON.stringify(title)} refused`, () => roleOf(title), /^malformed heading "### .* markdown would print as raw characters\. .* ### \[Title\]\(url\)\.$/);
}
throws('resume: markdown in the name refused', () => parseResume('# **N**\n'), /^malformed heading "# \*\*N\*\*" .* Write it as # Name,/);
throws(
  'resume: markdown in the Featured Project title refused',
  () => parseResume(`${head}\n## Featured Project — *P*\n`),
  /^malformed heading "## Featured Project — \*P\*" .* Write it as ## Featured Project — Title,/,
);
for (const meta of [
  '**Org** (Division) | 2020 | City',
  '**Org** | *2020* | City',
  '**Org** | 2020 | [City](https://example.org/c)',
  '**Org** | 2020 | City**',
  '*Org | 2020 | City*',
]) {
  throws(`resume: meta line ${JSON.stringify(meta)} refused`, () => metaOf(meta), /^malformed meta line in the "Name" experience entry .* bold around all of the first field/);
}
throws(
  'resume: a partly bold certification group refused',
  () => parseResume(certDoc('**Group** (2024)\n\n- **A** — X • 2024')),
  /^malformed group line in the Certifications section .* Write it as \*\*Group\*\*, with bold around all of it\./,
);
for (const text of ['M*A*S*H (M*A*S*H Unit)', 'A*A*, A*STAR, 5*', 'R&D; S&OP; Q&A', 'Dev [Contract] <Remote>', 'C* and D*']) {
  check(`resume: plain text ${JSON.stringify(text)} prints as typed`, roleOf(text).title === text && metaOf(`**Org** | 2020 | ${text}`).location === text);
}
check(
  'resume: a linked organization keeps its link',
  metaOf('[**Org**](https://example.org/o) | 2020 | City').org === '<a href="https://example.org/o"><strong>Org</strong></a>',
);

// a bullet prints as one run of text, so another block in it would run into that text
const bulletsOf = (list) => parseResume(`${entryDoc('Experience', '**Org** | 2020 | City')}${list}\n`).experience[0].bullets.slice(1);
for (const [kind, list] of [
  ['list', '- Main\n  - Sub one\n  - Sub two'],
  ['list', '- One\n\n- Main\n\n  1. Sub'],
  ['list', '- - Sub'],
  ['paragraph', '- Main\n\n  More'],
  ['code', '- Main\n\n      code'],
  ['checkbox', '- [x] Done'],
  ['checkbox', '- One\n\n- [ ] Open'],
]) {
  throws(
    `resume: a ${kind} block in the bullet ${JSON.stringify(list)} refused`,
    () => bulletsOf(list),
    new RegExp(`^unsupported ${kind} block in a bullet of the "Name" experience entry .* write each point as a bullet of its own\\.`),
  );
}
for (const [place, doc] of [
  ['the "Name" education entry', entryDoc('Education', '**School** | City | 2020')],
  ['the Featured Project section', `${head}\n## Featured Project — P\n\n- a bullet\n`],
  ['the Certifications section', `${head}\n## Certifications\n\n- **A** — X • 2020\n`],
]) {
  throws(`resume: a nested bullet in ${place} refused`, () => parseResume(`${doc}  - Sub\n`), new RegExp(`^unsupported list block in a bullet of ${place}`));
}
const spaced = bulletsOf('- One\n\n\n- Two\n  goes on\n\n- Three').join('|');
check('resume: blank lines between bullets and a wrapped line parse', spaced === 'One|Two\ngoes on|Three', JSON.stringify(spaced));
// markdown reads these as a quote, a heading, a list, and code
for (const text of ['>90% passed', '# of papers: 12', '2010. A start', '     Far in']) {
  const printed = bulletsOf(`- ${text}`)[0].replace('&gt;', '>');
  check(`resume: the bullet ${JSON.stringify(`- ${text}`)} prints as typed`, printed === text.trim(), printed);
}

const featuredLinks = (line) => parseResume(`${head}\n## Featured Project — P\n\n- a bullet\n\n${line}\n`).featured.links;
throws(
  'resume: Featured Project prose beside a link refused',
  () => featuredLinks('Live at [the site](https://example.org/p), with notes.'),
  /^unsupported paragraph block in the Featured Project section.* Put the links on a line of their own/,
);
throws(
  'resume: Featured Project links inside emphasis refused',
  () => featuredLinks('*[A](https://example.org/a) · [B](https://example.org/b)*'),
  /^unsupported paragraph block in the Featured Project section.* Put the links on a line of their own/,
);
for (const sep of [' · ', ' | ', ' \\| ', ' &middot; ', ', ', '  \n']) {
  const links = featuredLinks(`[A](https://example.org/a)${sep}[B](https://example.org/b)`);
  check(`resume: Featured Project links line with ${JSON.stringify(sep)} parses`, links.length === 2 && links[1].url === 'https://example.org/b');
}
throws(
  'resume: a second Featured Project links line refused',
  () => featuredLinks('[A](https://example.org/a) · [B](https://example.org/b)\n\n[C](https://example.org/c)'),
  /^unsupported paragraph block in the Featured Project section.* A second links line would replace the first\. Put every link on one line\./,
);
throws(
  'resume: a second Featured Project section refused',
  () => parseResume(`${head}\n## Featured Project — One\n\n- a\n\n## Featured Project — Two\n\n- b\n`),
  /^a second "## Featured Project — Two" section/,
);
for (const title of [': A Program', ': A Program — A Subtitle', ' —A Program', '']) {
  throws(
    `resume: ${JSON.stringify(`## Featured Project${title}`)} refused`,
    () => parseResume(`${head}\n## Featured Project${title}\n\n- a\n`),
    /^malformed heading "## Featured Project.*" .* Write it as ## Featured Project — Title\.$/,
  );
}
for (const dash of ['—', '–', '-']) {
  const { title } = parseResume(`${head}\n## Featured Project ${dash} A Program: A Subtitle\n\n- a\n`).featured;
  check(`resume: Featured Project title after ${JSON.stringify(dash)} parses`, title === 'A Program: A Subtitle', title);
}
// separator references: the six a links line uses, by name or by number
for (const ref of ['&bull;', '&ndash;', '&mdash;', '&nbsp;', '&amp;', '&#183;', '&#xB7;', '&#x2022;', '&#8212;', '&#38;', '&#000000000183;']) {
  const links = featuredLinks(`[A](https://example.org/a) ${ref} [B](https://example.org/b)`);
  check(`resume: Featured Project links line with ${ref} parses`, links.length === 2);
}
// prose written as a reference would vanish with the separators
for (const ref of ['&prose;', '&TODO;', '&MIDDOT;', '&#65;', '&#x;', '&#000000000065;']) {
  throws(
    `resume: Featured Project links line with ${ref} refused`,
    () => featuredLinks(`[A](https://example.org/a) ${ref} [B](https://example.org/b)`),
    /^unsupported paragraph block in the Featured Project section/,
  );
}

const piped = parseResume(
  `${contactDoc('**L** | [e](mailto:e@x.y)')}\n## Experience\n\n### Role\n\n**[Org](https://maps.example.org/a|b)** | Jan 2020 | City\n`,
).experience[0];
check('resume: pipe inside a link target survives the meta split', piped.location === 'City', piped.location);

check(
  'resume: literal angle bracket in a meta field survives to the HTML',
  renderResume(
    parseResume(
      `${contactDoc('**L** | [e](mailto:e@x.y)')}\n## Experience\n\n### Role\n\n**Org** | 2020 | Co <founder>\n`,
    ),
  ).includes('Co &lt;founder&gt;'),
);

const summaryOf = (text) => parseResume(`${contactDoc('**L** | [e](mailto:e@x.y)')}\n## Summary\n\n${text}\n`).summary;
check(
  'resume: inline HTML prints as text',
  summaryOf('x <img src="https://example.org/p.png"> y') === 'x &lt;img src="https://example.org/p.png"&gt; y',
  summaryOf('x <img src="https://example.org/p.png"> y'),
);
check(
  'resume: emphasis, links and code still render',
  summaryOf('*a* **b** [c](https://example.org/c) `d<e`') ===
    '<em>a</em> <strong>b</strong> <a href="https://example.org/c">c</a> <code>d&lt;e</code>',
  summaryOf('*a* **b** [c](https://example.org/c) `d<e`'),
);
// marked prints text after <pre>, <code>, <kbd> or <script> raw unless inline() escapes it
const rawBlock = 'a <kbd><b/x>c</b/x> <code>d<e</code>';
const rawBlockText = 'a &lt;kbd&gt;&lt;b/x&gt;c&lt;/b/x&gt; &lt;code&gt;d&lt;e&lt;/code&gt;';
check('resume: text after a raw-block tag prints as text', summaryOf(rawBlock) === rawBlockText, summaryOf(rawBlock));
// an image would print as a broken-image icon, or load from the disk or the network
const noImage = /^unsupported image — the PDF carries no images\. Remove it, or write what it shows as text\.\n {2}!\[/;
for (const image of ['![a](file:///etc/hosts)', '![a](https://example.org/p.png)', '![](data:image/png;base64,AA==)', '[![a](p.png)](https://example.org)']) {
  throws(`resume: image ${image} refused`, () => summaryOf(`x ${image} y`), noImage);
}
throws('letter: an image in the body refused', () => parseLetter(`${head}\nSee ![a](file:///p.png).\n\nBye,\nN\n`), noImage);
check(
  'resume: a certification year is escaped',
  renderResume(parseResume(certDoc('- **A** — X • 20<21'))).includes('<span class="cyear">20&lt;21</span>'),
);

// --- contact line -----------------------------------------------------------

const routed = parseResume(
  contactDoc(
    '**L** | [x@example.org](mailto:x@example.org) | [LinkedIn](https://www.linkedin.com/in/x) | ' +
      '[GitHub](https://github.com/x) | [site](https://www.example.org) | ' +
      '[My Project](https://project.example.org/) | [Other](https://notlinkedin.com/x)',
  ),
);
check('contact: www personal site still labeled Website', routed.contact.some((c) => c.label === 'Website'));
check(
  'contact: project subdomain routed out of the header',
  routed.contactExtra.some((l) => l.label === 'My Project'),
);
check(
  'contact: lookalike host routed out of the header',
  routed.contactExtra.some((l) => l.label === 'Other'),
);
check(
  'contact: email renders as the address itself',
  parseResume(contactDoc('**L** | [email](mailto:x@example.org)')).contact.find((c) => c.icon === 'envelope')
    ?.label === 'x@example.org',
);
check(
  'contact: contactFromMarkdown lifts the same five items',
  contactFromMarkdown(await readFile(join(root, 'fixtures/resume-sample.md'), 'utf8')).items.length === 5,
);
{
  const noted = parseResume(contactDoc('**L** (open to relocation) | [e](mailto:e@x.y) · +1 555 0100'));
  check(
    'contact: text between the items is returned for the caller to report',
    noted.contactDropped.join(' / ') === '(open to relocation) / +1 555 0100',
    noted.contactDropped.join(' / '),
  );
  check(
    'contact: separators alone report nothing',
    parseResume(contactDoc('**L** | [e](mailto:e@x.y) · [GitHub](https://github.com/x) • [LinkedIn](https://www.linkedin.com/in/x)'))
      .contactDropped.length === 0,
  );
  throws(
    'contact: an image is refused',
    () => parseResume(contactDoc('**L** | ![me](https://x.y/me.png) | [e](mailto:e@x.y)')),
    /unsupported image in the contact line/,
  );
  // a reader strips only ASCII whitespace before it resolves a target
  const edged = parseResume(contactDoc('**L** | [e](mailto:e@x.y) | [GitHub](<\u00a0https://github.com/x\u00a0>)'));
  check(
    'contact: a no-break space at either end of a target is trimmed and the role still recognized',
    edged.contact.find((c) => c.icon === 'github')?.url === 'https://github.com/x',
  );
  const body = renderLetter(parseLetter(`# N\n\n**L** | [e](mailto:e@x.y)\n\nDear X,\n\nSee [x](<\u00a0https://a.example/b>).\n\nBye,\nN\n`));
  check('links: a no-break space before a body link target is trimmed', body.includes('href="https://a.example/b"'), '');
  check('links: countRelative counts a bare file name', countRelative('<a href="cv.pdf">1</a><a href="mailto:e@x.y">2</a>') === 1);
  check(
    'links: countRelative counts a target that opens with a no-break space reference',
    countRelative('<a href="&nbsp;https://a.example/b">1</a><a href="https://a.example/?a=1&amp;b=2">2</a>') === 1,
  );
}

throws('contact: markdown without a paragraph refused', () => contactFromMarkdown('# Only a heading\n'), /no contact line/);

// --- links ------------------------------------------------------------------

check('links: absolutize without a base is identity', absolutize('<a href="/x">y</a>', null) === '<a href="/x">y</a>');
check(
  'links: root-relative href resolves against the base',
  absolutize('<a href="/docs/x.pdf">y</a>', 'https://example.org') === '<a href="https://example.org/docs/x.pdf">y</a>',
);
check('links: countRelative counts root-relative hrefs', countRelative('<a href="/a">1</a><a href="https://x/b">2</a>') === 1);
check('links: siteBase without a site link is null', siteBase([{ icon: 'envelope', url: 'mailto:x@y.z' }]) === null);
// a site link that is not http or https gives no base: root-relative links stay relative for the CLI to report
const leavesRelative = (render) => {
  try {
    return countRelative(render()) === 1;
  } catch {
    return false;
  }
};
for (const site of ['ftp://example.org', 'wss://example.org/', 'data://example.org/x', 'javascript://example.org/']) {
  const siteHead = contactDoc(`**L** | [e](mailto:e@example.org) | [site](${site})`);
  const items = parseResume(siteHead).contact;
  check(`links: a ${site} site link gives no base`, items.some((c) => c.icon === 'globe') && siteBase(items) === null);
  check(
    `links: a ${site} site link leaves /x relative in the resume`,
    leavesRelative(() => renderResume(parseResume(`${siteHead}\n## Summary\n\n[x](/x)\n`))),
  );
  check(
    `links: a ${site} site link leaves /x relative in the letter`,
    leavesRelative(() => renderLetter(parseLetter(`${siteHead}\nSee [x](/x).\n\nBye,\nN\n`))),
  );
}

// --- link schemes -----------------------------------------------------------

// no parentheses, so the ### heading's [text](url) form can carry each target;
// the URL parser trims only C0 controls and spaces, so EDGES alone refuses the
// no-break space (U+00A0) and the C1 control (U+0085) targets
const BLOCKED = [
  'javascript:x',
  'JaVaScRiPt:x',
  'java\tscript:x',
  ' javascript:x',
  '\u00a0javascript:x',
  '\u0085javascript:x',
  'data:text/html,x',
  'vbscript:x',
  'file:///etc/hosts',
];
const ALLOWED = ['http://example.org/a', 'https://example.org/a', 'mailto:x@example.org', 'tel:+6560000000'];
const shown = (target) =>
  JSON.stringify(target).replace(/[\u007f-\u00a0]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const anchors = (html) => (html.match(/<a\b/g) ?? []).length;
const linkLine = (target) => `[View it](<${target}>)`;
const featuredDoc = (line) => `${head}\n## Featured Project — P\n\n- a bullet\n\n${line}\n`;
const roleDoc = (target) => `${head}\n## Experience\n\n### [Role](${target})\n\n**Org** | 2020 | City\n`;
for (const target of BLOCKED) {
  check(`schemes: ${shown(target)} refused`, !allowedHref(target));
  check(`schemes: ${shown(target)} inline link prints its text`, summaryOf(`a [c](<${target}>) b`) === 'a c b', summaryOf(`a [c](<${target}>) b`));
  check(
    `schemes: ${shown(target)} featured link prints its text`,
    renderResume(parseResume(featuredDoc(linkLine(target)))).includes('<p class="featured-links"><span>View it</span></p>'),
  );
  const role = renderResume(parseResume(roleDoc(target)));
  check(`schemes: ${shown(target)} heading link prints its text`, role.includes('<h3>Role</h3>') && !role.includes('class="doc"'));
}
for (const target of ALLOWED) {
  check(`schemes: ${shown(target)} allowed`, allowedHref(target));
  check(`schemes: ${shown(target)} inline link keeps its anchor`, summaryOf(`[c](${target})`) === `<a href="${target}">c</a>`);
  check(
    `schemes: ${shown(target)} featured link keeps its anchor`,
    renderResume(parseResume(featuredDoc(linkLine(target)))).includes(`<a href="${target}">View it ↗</a>`),
  );
  check(`schemes: ${shown(target)} heading link keeps its anchor`, renderResume(parseResume(roleDoc(target))).includes(`<a class="doc" href="${target}">Role</a>`));
}
// relative and scheme-less targets render as they always have
for (const target of ['/docs/a.pdf', 'example.org/a', '#part', '//example.org/a', 'a?b=c:d']) {
  check(`schemes: relative ${shown(target)} kept`, allowedHref(target) && summaryOf(`[c](${target})`) === `<a href="${target}">c</a>`);
}
// marked writes an href's character references for the reader to decode
for (const target of ['javascript&colon;x', 'javascript&#58;x', 'javascript&#x3A;x', 'java&Tab;script:x', 'java&#9;script:x', '&fjlig;:x', 'f&fjlig;oo:x']) {
  check(`schemes: ${shown(target)} decodes to a refused target`, summaryOf(`[c](${target})`) === 'c', summaryOf(`[c](${target})`));
}
check('schemes: a reference after an allowed scheme stays as marked wrote it', summaryOf('[c](https://example.org/?a=1&amp;b=2)') === '<a href="https://example.org/?a=1&amp;b=2">c</a>');
check('schemes: an autolink with a refused scheme prints its text', summaryOf('<javascript:x>') === 'javascript:x', summaryOf('<javascript:x>'));
check('schemes: emphasis in a refused link survives', summaryOf('[*c*](javascript:x)') === '<em>c</em>');
// the contact line: a refused target with a recognized host prints its label
const contactLinks = renderResume(
  parseResume(
    contactDoc(
      '**L** | [e](mailto:e@example.org) | [LinkedIn](javascript://www.linkedin.com/%0Ax) | ' +
        '[GitHub](JaVaScRiPt://github.com/x) | [site](data://example.org/x)',
    ),
  ),
);
check(
  'schemes: contact links with refused schemes print their labels',
  anchors(contactLinks) === 1 && /<\/svg>LinkedIn<\/span>/.test(contactLinks) && /<\/svg>GitHub<\/span>/.test(contactLinks),
);
const letterLinks = parseLetter(`${head}\nSee [c](JaVaScRiPt:x) and [d](https://example.org/d).\n\nBye,\nN\n`).body[0];
check(
  'schemes: a letter body link with a refused scheme prints its text',
  letterLinks === 'See c and <a href="https://example.org/d">d</a>.',
  letterLinks,
);

// --- CLI argument handling --------------------------------------------------

check('cli: a flag missing its value parses to true', args(['--type', 'resume', '--in']).in === true);
check('cli: a flag swallowed by the next flag parses to true', args(['--date', '--contact', 'r.md']).date === true);
check('cli: an empty value parses to true', args(['--date', '', '--out', 'l.pdf']).date === true);
for (const argv of [['--contacts', 'r.md'], ['--date=5 May 2025'], ['-date', '5 May 2025'], ['--date', '5', 'May', '2025']]) {
  throws(`cli: ${argv.join(' ')} refused`, () => args(argv), /^unknown argument "(--contacts|--date=5 May 2025|-date|May)"\. usage: rescv --type/);
}
const usageRun = spawnSync(process.execPath, ['src/cli.mjs', '--type', 'resume', '--in', 'fixtures/resume-sample.md', '--out'], {
  cwd: root,
  encoding: 'utf8',
});
check(
  'cli: missing flag value dies fast with the usage line',
  usageRun.status === 1 && /--out is missing its value/.test(usageRun.stderr),
  usageRun.stderr.trim().split('\n')[0],
);

// --contact replaces the letter's contact line, and nothing else goes with it
const contactRun = async (name, first) => {
  await mkdir(join(root, 'out'), { recursive: true });
  await writeFile(join(root, `out/${name}.md`), `# N\n\n${first}\n\nA paragraph.\n\nBye,\nN\n`);
  const argv = ['--type', 'letter', '--in', `out/${name}.md`, '--out', `out/${name}.pdf`, '--contact', 'fixtures/resume-sample.md'];
  return spawnSync(process.execPath, ['src/cli.mjs', ...argv], { cwd: root, encoding: 'utf8' });
};
const own = '**Lisbon** | **A Subject** | [e](mailto:e@x.y) | [site](https://example.org) · Free in March';
const replaced = await contactRun('test-contact', `${own}\n\nDear X,`);
const replacedPdf = replaced.status === 0 ? await loadPdf('test-contact.pdf') : null;
check(
  'cli: --contact prints the resume contact line in place of the letter one',
  replacedPdf !== null && linkPage(replacedPdf, 'mailto:jordan@example.org') === 1 && linkPage(replacedPdf, 'mailto:e@x.y') === 0,
  replaced.stderr.trim().split('\n')[0],
);
const notes = [...replaced.stderr.matchAll(/^note: "(.*?)" /gm)].map((m) => m[1]).join(' / ');
check('cli: --contact reports text that only the line it replaces holds', notes === 'A Subject / Free in March', notes);
const plain = await contactRun('test-contact', 'Lisbon | [e](mailto:e@x.y)\n\nDear X,');
check(
  'cli: --contact reports no text that its own line prints',
  plain.status === 0 && !/^note:/m.test(plain.stderr),
  plain.stderr.trim().split('\n')[0],
);
const bare = await contactRun('test-no-contact', 'Dear X,');
check(
  'cli: --contact does not stand in for a missing contact line',
  bare.status === 1 && /first paragraph is not a contact line/.test(bare.stderr),
  bare.stderr.trim().split('\n').at(-1).trim(),
);

// --- letter parsing ---------------------------------------------------------

const letterMd = await readFile(join(root, 'fixtures/letter-sample.md'), 'utf8');
const letter = parseLetter(letterMd, { date: '27 July 2026' });
check('letter: header matches the resume header', letter.contact.length === resume.contact.length);
check('letter: subject parsed', /A Role Title/.test(letter.subject));
check('letter: body paragraphs parsed', letter.body.length === 4);
check('letter: signoff kept its line break', letter.signoff.length === 2);
check('letter: --date wins over the current date', letter.date === '27 July 2026', letter.date);
check('letter: default date formats like the archive', formatDate(new Date(2026, 5, 10)) === '10 June 2026');

throws(
  'letter: header-only document refused with the intended error',
  () => parseLetter('# N\n\n**L** | [e](mailto:e@x.y)\n'),
  /no body found/,
);
const letterDoc = (first) => `# N\n\n${first}\n\nDear X,\n\nA paragraph.\n\nBye,\nN\n`;
for (const first of [
  'Dear X,',
  '**Re: A Role**',
  '**Re: A Role** | [posting](https://www.linkedin.com/jobs/view/1)',
  '[**Re: A Role**](https://www.linkedin.com/jobs/view/1)',
  '[**Re**: A Role](mailto:x@x.y)',
  '**Application: A Role** | [posting](https://www.linkedin.com/jobs/view/1)',
  '[**Application: A Role**](https://www.linkedin.com/jobs/view/1) | [apply](mailto:x@x.y)',
  'Dear [Ms. X](mailto:x@x.y),',
  'I saw [the role](https://www.linkedin.com/jobs/view/1) last week.',
]) {
  throws(
    `letter: ${JSON.stringify(first)} in place of the contact line refused`,
    () => parseLetter(letterDoc(first)),
    /^the letter's first paragraph is not a contact line .* A letter opens with \*\*Location\*\* \|/,
  );
}
for (const first of [
  '[e](mailto:e@x.y)',
  '**L** | [LinkedIn](https://www.linkedin.com/in/x)',
  '**L** (open to relocation) | [e](mailto:e@x.y) · +1 555 0100',
  '**L** \\| [e](mailto:e@x.y)',
]) {
  check(`letter: contact line ${JSON.stringify(first)} accepted`, parseLetter(letterDoc(first)).body.length === 2);
}
throws(
  'letter: a second level-one heading refused',
  () => parseLetter(`${head}\nDear X,\n\n# Why me\n\nA paragraph.\n\nBye,\nN\n`),
  /^a second level-one heading, "# Why me" .* replace the name "N" .* Keep one # Name heading/,
);
throws(
  'letter: a list block is refused, not dropped',
  () => parseLetter('# N\n\n**L** | [e](mailto:e@x.y)\n\nDear X,\n\n- a bullet\n\nBye,\nN\n'),
  /unsupported list block/,
);
check(
  'letter: interior bold does not get mistaken for a subject',
  parseLetter('# N\n\n**L** | [e](mailto:e@x.y)\n\n**Attn:** I write about the **Senior Role**\n\nBye,\nN\n')
    .subject === '',
);
check(
  'letter: inline HTML in the body prints as text',
  parseLetter('# N\n\n**L** | [e](mailto:e@x.y)\n\nDear X, <b>hi</b> <!-- c -->\n\nBye,\nN\n').body[0] ===
    'Dear X, &lt;b&gt;hi&lt;/b&gt; &lt;!-- c --&gt;',
);
const letterBody = (text) => parseLetter(`# N\n\n**L** | [e](mailto:e@x.y)\n\n${text}\n\nBye,\nN\n`).body[0];
check('letter: text after a raw-block tag prints as text', letterBody(rawBlock) === rawBlockText, letterBody(rawBlock));
check(
  'letter: root-relative body links resolve against the site',
  renderLetter(
    parseLetter(
      '# N\n\n**L** | [x@example.org](mailto:x@example.org) | [site](https://example.org)\n\nSee [c](/docs/c.pdf).\n\nBye,\nN\n',
    ),
  ).includes('https://example.org/docs/c.pdf'),
);

// --- end-to-end renders -----------------------------------------------------

const rHtml = renderResume(resume);
check('resume: no root-relative links survive', !/href="\//.test(rHtml));
check('resume: type size is a parameter', /font-size: 9pt/.test(renderResume(resume, { rootSize: 9 })));
const r = await renderFitted({
  build: (rootSize) => renderResume(resume, { rootSize }),
  sizes: RESUME_SIZES,
  out: join(root, 'out/test-resume.pdf'),
  maxPages: 2,
  title: 'test',
  page: PAGE.resume,
});
check('resume: within two pages', r.pages <= 2, `${r.pages}`);
check('resume: fitted to a size in range', RESUME_SIZES.includes(r.size), `${r.size}pt`);
check('resume: short fixture takes the full size', r.size === RESUME_SIZES[0], `${r.size}pt`);

// a heading moves with the entry under it: 54 bullets leave room for the heading
// alone at the foot of page one
const tall = parseResume(
  `${head}\n## Experience\n\n### Role\n\n**Org** | 2020 | City\n\n${'- a bullet\n'.repeat(54)}\n` +
    `## Education\n\n### [Degree](https://example.org/degree)\n\n**School** | City | 2010\n\n${'- a note\n'.repeat(6)}`,
);
await renderFitted({
  build: (rootSize) =>
    renderResume(tall, { rootSize }).replace('Education</h2>', '<a href="https://example.org/heading">Education</a></h2>'),
  sizes: [RESUME_SIZES[0]],
  out: join(root, 'out/test-heading.pdf'),
  maxPages: 2,
  title: 'test',
  page: PAGE.resume,
});
const tallPdf = await loadPdf('test-heading.pdf');
const [headingPage, entryPage] = ['example.org/heading', 'example.org/degree'].map((url) => linkPage(tallPdf, url));
check(
  'resume: a section heading stays with its first entry',
  headingPage === 2 && entryPage === 2,
  `heading on page ${headingPage}, entry on page ${entryPage}`,
);

const l = await renderFitted({
  build: (rootSize) => renderLetter(letter, { rootSize }),
  sizes: LETTER_SIZES,
  out: join(root, 'out/test-letter.pdf'),
  maxPages: 1,
  title: 'test',
  page: PAGE.letter,
});
check('letter: exactly one page', l.pages === 1, `${l.pages}`);
check('letter: fitted to a size in range', LETTER_SIZES.includes(l.size), `${l.size}pt`);

// the render reaches no network: an http resource in the document is aborted
const hits = [];
const server = createServer((req, res) => {
  hits.push(req.url);
  res.writeHead(204).end();
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const img = `<img src="http://127.0.0.1:${server.address().port}/p.png" alt="">`;
try {
  await renderFitted({
    build: (rootSize) => renderLetter(letter, { rootSize }).replace('</article>', `${img}</article>`),
    sizes: [LETTER_SIZES[0]],
    out: join(root, 'out/test-offline.pdf'),
    maxPages: 1,
    title: 'test',
    page: PAGE.letter,
  });
} finally {
  server.close();
}
check('network: a render sends no http request', hits.length === 0, `${hits.length} request(s)`);

// the shipped artifacts must carry no measurement markers
for (const name of ['test-resume.pdf', 'test-letter.pdf']) {
  const pdf = await PDFDocument.load(await readFile(join(root, 'out', name)), { updateMetadata: false });
  check(`shipped: ${name} carries zero marker annotations`, countMarkerAnnotations(pdf) === 0);
}

// the refusal path: over the limit at every size writes nothing
const never = join(root, 'out/never.pdf');
let refused = false;
try {
  await renderFitted({
    build: (rootSize) => renderLetter(letter, { rootSize }),
    sizes: [13],
    out: never,
    maxPages: 0,
    title: 'test',
    page: PAGE.letter,
  });
} catch (err) {
  refused = /does not fit/.test(err.message);
}
check('refusal: an unfittable document throws', refused);
check('refusal: and writes nothing', !existsSync(never));

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
