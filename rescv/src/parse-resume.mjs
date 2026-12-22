/** Resume markdown → document object.
 *
 * The expected shape is the one the master resume and every tailored
 * derivative already use:
 *
 *   # Name
 *   **Location** | [label](url) | [label](url) ...
 *   ## Summary            → one paragraph
 *   ## Core Competencies  → one pipe-separated line
 *   ## Featured Project — Title
 *                         → bullets, optionally followed by a links-only line
 *   ## Experience         → ### Title / **Org** | Period | Location / bullets
 *   ## Education          → ### Degree / **School** | Location | Year / notes
 *   ## Certifications ...  → **Group** / - **Name** — Issuer • Year
 *
 * Note the meta lines differ by section: experience runs org, period,
 * location; education runs school, location, year. That asymmetry is in the
 * source documents, not an oversight here.
 *
 * Links are optional, and a URL is carried through to the PDF as a clickable
 * annotation. An organization, a school, a credential, or a group may be
 * written as [**Name**](url), and a ### heading as [Title](url). The headings
 * and the last two fields of a meta line print as typed, so other markdown in
 * them is refused.
 */
import { marked } from 'marked';
import { parseContact, parseName } from './contact.mjs';
import { trimHref } from './links.mjs';
import { hasMarkdown, inline, LEFTOVER } from './inline.mjs';

const SECTIONS = [
  [/^summary/i, 'summary'],
  [/^core competencies/i, 'competencies'],
  [/^featured project/i, 'featured'],
  [/^experience/i, 'experience'],
  [/^education/i, 'education'],
  [/^certification/i, 'certifications'],
];

const strip = (s) => s.replace(/^\*\*|\*\*$/g, '').trim();

/** A name that prints bold, as HTML, or '' when only a part of it is bold in
 *  the source: strip() then leaves a marker behind, and it would print. */
function boldName(s) {
  const html = inline(strip(s));
  return LEFTOVER.test(html.replace(/<[^>]*>/g, '')) ? '' : html;
}

/** Splits a pipe-delimited meta line, ignoring pipes inside link targets. */
const BAR = /\|(?![^(]*\))/;
const fields = (s) => s.split(BAR).map((p) => p.trim());

/** The line under each entry's heading. */
const META = { experience: '**Org** | Period | Location', education: '**School** | Location | Year' };

/** The three fields of a meta line, the first as HTML. A fourth would vanish
 *  from the PDF, and a missing one would leave a bare separator there. A closing
 *  pipe adds none. */
function metaFields(t, section, name) {
  const malformed = (why) => new Error(`malformed meta line in the "${name}" ${section} entry — ${why}\n  ${t.text}`);
  const parts = fields(t.text.replace(/\|\s*$/, ''));
  if (parts.length !== 3 || parts.includes('')) {
    throw malformed(
      `it takes three fields, ${META[section]}, with text in each. A fourth would be dropped ` +
        `from the PDF silently.`,
    );
  }
  const [first, second, third] = parts;
  const html = boldName(first);
  if (!html || hasMarkdown(t.text, `${second} ${third}`, t.text.search(BAR))) {
    throw malformed(
      `its markdown would print as raw characters. The line is ${META[section]}, with bold ` +
        `around all of the first field and plain text in the other two.`,
    );
  }
  return [html, second, third];
}

/** Where a block sits and what that place carries, for the refusal below. */
const PLACES = {
  header: 'the header, which carries the # Name heading and the contact line',
  summary: 'the Summary section, which carries one paragraph',
  competencies: 'the Core Competencies section, which carries one pipe-separated line',
  featured: 'the Featured Project section, which carries bullets and an optional links line',
  experience: 'the Experience section, which carries ### Title entries, each with one meta line and bullets',
  education: 'the Education section, which carries ### Degree entries, each with one meta line and notes',
  certifications: 'the Certifications section, which carries bold group lines and credential bullets',
};

/** A block no branch takes would vanish from the PDF with a zero exit, the
 *  same silent loss parseLetter refuses; this names it instead, with `fix`
 *  when one applies. */
function unsupported(t, section, fix = '') {
  const kind = t.type === 'heading' ? `${'#'.repeat(t.depth)} heading` : t.type;
  return new Error(
    `unsupported ${kind} block in ${PLACES[section ?? 'header']} — it would be dropped ` +
      `from the PDF silently.${fix ? ` ${fix}` : ''}\n  ${(t.raw ?? '').trim().slice(0, 80)}`,
  );
}

/** The block that keeps a list item from printing as written, if any: a bullet
 *  prints as one run of text, so a nested bullet or a second paragraph would
 *  run into the text above it. An item on one line prints as typed, also when
 *  markdown reads it as another block: ">90% passed" is a quote. */
function extraBlock(item) {
  // marked takes a checkbox out of the item's text, and in a list with blank
  // lines between the bullets it puts the token inside the paragraph
  if (item.task) return { type: 'checkbox' };
  // blank lines after an item leave a space token in it
  const blocks = item.tokens.filter((x) => x.type !== 'space');
  const extra = blocks.find((x) => x.type !== 'text' && x.type !== 'paragraph') ?? blocks[1];
  const oneLine = blocks.length === 1 && !item.raw.trim().includes('\n');
  const nested = extra?.type === 'list' && !extra.ordered;
  return oneLine && !nested ? undefined : extra;
}

/** The character references a links line uses as separators, by name and by
 *  code point: middot, bull, ndash, mdash, nbsp and amp. marked decodes most
 *  numeric references before the check below sees them. */
const SEPARATOR_NAMES = new Set(['middot', 'bull', 'ndash', 'mdash', 'nbsp', 'amp']);
const SEPARATOR_CODES = new Set([0xb7, 0x2022, 0x2013, 0x2014, 0xa0, 0x26]);
const REFERENCE = /&(?:#(\d+)|#[xX]([\da-fA-F]+)|(\w+));/g;
const separatorRef = (ref, dec, hex, name) =>
  (name === undefined
    ? SEPARATOR_CODES.has(dec === undefined ? parseInt(hex, 16) : Number(dec))
    : SEPARATOR_NAMES.has(name))
    ? ''
    : ref;

/** The links line keeps only its links, so anything between them must be a
 *  separator: text of punctuation, symbols, spaces and the references above,
 *  or a line break. Any other reference keeps its letters or digits and fails. */
const linksOnly = (tokens) =>
  tokens.every(
    (x) =>
      x.type === 'link' ||
      x.type === 'br' ||
      ((x.type === 'text' || x.type === 'escape') &&
        /^[\s\p{P}\p{S}]*$/u.test(x.text.replace(REFERENCE, separatorRef))),
  );

/** Unwraps a fragment written entirely as one markdown link. */
function unlink(fragment) {
  const m = fragment.match(/^\[(.+)\]\(([^)]+)\)$/s);
  return m ? { text: m[1], url: m[2] } : { text: fragment, url: null };
}

/** @param {string} md @returns {object} */
export function parseResume(md) {
  const doc = {
    name: '',
    contact: [],
    contactExtra: [],
    contactDropped: [],
    summary: '',
    competencies: [],
    featured: null,
    experience: [],
    education: [],
    certifications: [],
  };

  let section = null;
  let entry = null;
  let group = null;
  let seenContact = false;
  const metaSeen = new WeakSet();
  const linksSeen = new WeakSet();
  const singleSeen = new Set();

  for (const t of marked.lexer(md)) {
    if (t.type === 'hr' || t.type === 'space') continue;

    if (t.type === 'heading' && t.depth === 1) {
      doc.name = parseName(t, doc.name);
      continue;
    }

    if (t.type === 'heading' && t.depth === 2) {
      const matched = SECTIONS.find(([re]) => re.test(t.text.trim()));
      // an unrecognized section would vanish from the PDF with a zero exit;
      // silent loss in a submission document is the worst available failure
      if (!matched) {
        throw new Error(
          `unknown section "## ${t.text.trim()}" — its content would be dropped from the PDF ` +
            `silently. Supported sections: Summary, Core Competencies, Featured Project, ` +
            `Experience, Education, Certifications.`,
        );
      }
      section = matched[1];
      entry = null;
      group = null;
      if (section === 'featured') {
        // the resume carries one; a second would replace the first
        if (doc.featured) {
          throw new Error(
            `a second "## ${t.text.trim()}" section — it would replace the first in the PDF ` +
              `silently. Keep one Featured Project section.`,
          );
        }
        // the PDF prints its own label, so text beside the title would vanish
        const [label, ...rest] = t.text.trim().split(/\s+[—–-]\s+/);
        const title = rest.join(' — ').trim();
        if (!title || !/^featured projects?$/i.test(label)) {
          throw new Error(
            `malformed heading "## ${t.text.trim()}" — only the title after a spaced dash prints, and ` +
              `other text would be dropped from the PDF silently. Write it as ## Featured Project — Title.`,
          );
        }
        if (hasMarkdown(t.text, title)) {
          throw new Error(
            `malformed heading "## ${t.text.trim()}" — its markdown would print as raw characters. ` +
              `Write it as ## Featured Project — Title, in plain text.`,
          );
        }
        doc.featured = { title, links: [], bullets: [] };
      }
      continue;
    }

    if (t.type === 'heading' && t.depth === 3) {
      const { text, url } = unlink(t.text.trim());
      if (section === 'experience') {
        entry = { title: text, url, org: '', location: '', period: '', bullets: [] };
        doc.experience.push(entry);
      } else if (section === 'education') {
        entry = { degree: text, url, school: '', location: '', year: '', notes: [] };
        doc.education.push(entry);
      } else {
        throw unsupported(t, section);
      }
      // one link may wrap the heading, and the text prints as typed with or without it
      const wrapped = url && t.tokens.length === 1 && t.tokens[0].type === 'link';
      if (hasMarkdown(wrapped ? text : t.text, text)) {
        throw new Error(
          `malformed heading "### ${t.text.trim()}" — its markdown would print as raw characters. ` +
            `Write plain text, or one link around plain text, with no parenthesis in the url: ### [Title](url).`,
        );
      }
      continue;
    }

    if (t.type === 'paragraph') {
      // the contact line is the first paragraph, before any section heading
      if (!section && !seenContact) {
        const { items, extra, dropped } = parseContact(t);
        doc.contact = items;
        doc.contactExtra = extra;
        doc.contactDropped = dropped;
        seenContact = true;
        continue;
      }
      if (section === 'summary' || section === 'competencies') {
        // one paragraph per section; a second would overwrite the first silently
        if (singleSeen.has(section)) {
          const shape =
            section === 'summary'
              ? 'Summary takes one paragraph'
              : 'Core Competencies takes one pipe-separated line';
          throw new Error(
            `unexpected extra paragraph under ${section === 'summary' ? 'Summary' : 'Core Competencies'} — ` +
              `${shape}, and a second would replace the first.\n  ${t.text}`,
          );
        }
        singleSeen.add(section);
        if (section === 'summary') doc.summary = inline(t.text);
        else doc.competencies = t.text.split('|').map((c) => inline(c));
      } else if (section === 'featured' && /\[.+\]\(.+\)/.test(t.text)) {
        // prose beside the links, or links inside emphasis, would vanish
        if (!linksOnly(t.tokens)) {
          throw unsupported(t, section, 'Put the links on a line of their own, with only separators such as " · " between them.');
        }
        // one links line per section; a second would replace the first
        if (linksSeen.has(doc.featured)) {
          throw unsupported(t, section, 'A second links line would replace the first. Put every link on one line.');
        }
        linksSeen.add(doc.featured);
        doc.featured.links = t.tokens
          .filter((x) => x.type === 'link')
          .map((x) => ({ label: x.text, url: trimHref(x.href) }));
      } else if (section === 'experience' && entry) {
        // one meta line per entry; a stray prose paragraph would overwrite it
        if (metaSeen.has(entry)) {
          throw new Error(
            `unexpected extra paragraph in the "${entry.title}" experience entry — one ` +
              `**Org** | Period | Location line follows the heading; detail goes in bullets.\n  ${t.text}`,
          );
        }
        metaSeen.add(entry);
        const [org, period, location] = metaFields(t, section, entry.title);
        Object.assign(entry, { org, period, location });
      } else if (section === 'education' && entry) {
        if (metaSeen.has(entry)) {
          throw new Error(
            `unexpected extra paragraph in the "${entry.degree}" education entry — one ` +
              `**School** | Location | Year line follows the heading; detail goes in notes.\n  ${t.text}`,
          );
        }
        metaSeen.add(entry);
        const [school, location, year] = metaFields(t, section, entry.degree);
        Object.assign(entry, { school, location, year });
      } else if (section === 'certifications') {
        const html = boldName(t.text);
        if (!html) {
          throw new Error(
            `malformed group line in the Certifications section — its markdown would print as raw ` +
              `characters. Write it as **Group**, with bold around all of it.\n  ${t.text}`,
          );
        }
        group = { group: html, items: [] };
        doc.certifications.push(group);
      } else {
        throw unsupported(t, section);
      }
      continue;
    }

    if (t.type === 'list') {
      // append, never assign: marked emits a second list token when the bullet
      // marker changes mid-list, and assignment would drop everything before it
      const items = t.items.map((i) => i.text.trim());
      if (section === 'featured') doc.featured.bullets.push(...items.map(inline));
      else if (section === 'experience' && entry) entry.bullets.push(...items.map(inline));
      else if (section === 'education' && entry) entry.notes.push(...items.map(inline));
      else if (section === 'certifications') {
        // a flat credential list with no bold group heading above it
        if (!group) {
          group = { group: null, items: [] };
          doc.certifications.push(group);
        }
        // one-arg call on purpose: `map` also passes index and array
        group.items.push(...items.map((i) => parseCert(i)));
      } else {
        throw unsupported(t, section);
      }
      for (const item of t.items) {
        const extra = extraBlock(item);
        if (extra) {
          throw new Error(
            `unsupported ${extra.type} block in a bullet of ` +
              `${entry ? `the "${entry.title ?? entry.degree}" ${section} entry` : PLACES[section]} — it would ` +
              `not print as written. A bullet takes one paragraph: write each point as a bullet of its own.` +
              `\n  ${item.raw.trim().slice(0, 80)}`,
          );
        }
      }
      continue;
    }

    throw unsupported(t, section);
  }

  // an entry with no meta line would print the line's separators alone
  for (const kind of ['experience', 'education']) {
    const bare = doc[kind].find((e) => !metaSeen.has(e));
    if (bare) {
      throw new Error(
        `no meta line in the "${bare.title ?? bare.degree}" ${kind} entry — one ${META[kind]} ` +
          `line follows the heading.`,
      );
    }
  }

  return doc;
}


/** `**Name** — Issuer • Year`.
 *
 * The name fragment keeps whatever links it carries and may carry several, so
 * a credential issued in levels renders as one name followed by a link per
 * level, the way the site does it. Bold markers are dropped first: the source
 * documents bold credential names, the site does not.
 *
 * One credential per line is a hard contract. Silent loss in a submission
 * document is the worst available failure mode, so a malformed line stops the
 * render and names itself rather than shipping without its tail.
 */
function parseCert(raw) {
  const segments = raw.split(/\s+—\s+/);
  if (segments.length !== 2) {
    throw new Error(
      `Malformed certification line: expected one " — " separator, found ${segments.length - 1}.\n` +
        `  ${raw}\n` +
        '  Format is `**Name** — Issuer • Year`, one credential per line. An em dash\n' +
        '  inside a credential name trips this too; use a colon instead.',
    );
  }
  const [namePart, rest] = segments;

  const parts = rest.split(/\s+[•·]\s+/);
  if (parts.length !== 2) {
    throw new Error(
      `Malformed certification line: expected one " • " separator after the issuer, found ${parts.length - 1}.\n` +
        `  ${raw}\n` +
        '  Format is `**Name** — Issuer • Year`, one credential per line. Grouping\n' +
        '  several credentials under one issuer is not supported; trim elsewhere.',
    );
  }
  const [issuer, year] = parts;

  return {
    name: inline(namePart.replace(/\*\*/g, '')),
    issuer: inline(issuer),
    year: year.trim(),
  };
}
