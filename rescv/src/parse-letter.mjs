/** Cover letter markdown → document object.
 *
 * The expected shape is the convention the application folders already use:
 *
 *   # Name
 *   **Location** | [email](mailto:…) | [LinkedIn](url) | [GitHub](url) | [site](url)
 *   ---
 *   **Re: Role, Organization**
 *   Dear …,
 *   … body paragraphs …
 *   Sincerely,
 *   Name
 *
 * The date is not in the source. It is supplied at render time, so the same
 * markdown reprints with a current date rather than a stale one.
 */
import { marked } from 'marked';
import { parseContact } from './contact.mjs';
import { inline } from './inline.mjs';

/** Matches how the existing letters are dated: "10 June 2026". */
export function formatDate(d = new Date()) {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * @param {string} md
 * @param {{date?: string}} [opts]
 * @returns {object}
 */
export function parseLetter(md, { date } = {}) {
  const doc = {
    name: '',
    contact: [],
    contactExtra: [],
    contactDropped: [],
    date: date || formatDate(),
    subject: '',
    body: [],
    signoff: [],
  };

  const tokens = marked.lexer(md).filter((t) => t.type !== 'space');
  const paragraphs = [];

  for (const t of tokens) {
    if (t.type === 'hr') continue;
    if (t.type === 'heading' && t.depth === 1) {
      doc.name = t.text.trim();
      continue;
    }
    if (t.type === 'paragraph') {
      paragraphs.push(t);
      continue;
    }
    // anything else would vanish from the PDF with a zero exit; refuse instead
    throw new Error(
      `unsupported ${t.type} block in the letter — it would be dropped from the PDF ` +
        `silently. A letter carries paragraphs only.\n  ${(t.raw ?? '').trim().slice(0, 80)}`,
    );
  }

  if (!doc.name) throw new Error('no "# Name" heading found — is this a cover letter?');
  if (!paragraphs.length) throw new Error('no body found');

  // the contact line is the first paragraph, parsed exactly as the resume's is
  const { items, extra, dropped } = parseContact(paragraphs.shift());
  doc.contact = items;
  doc.contactExtra = extra;
  doc.contactDropped = dropped;

  // an opening line that is bold edge to edge — with no interior close — is
  // the subject; a paragraph merely starting and ending bold is body prose
  const first = paragraphs[0];
  if (first && /^\*\*(?:(?!\*\*).)+\*\*$/s.test(first.text.trim())) {
    doc.subject = inline(first.text.trim().replace(/^\*\*|\*\*$/g, ''));
    paragraphs.shift();
  }

  if (!paragraphs.length) throw new Error('no body found — only header lines are present');

  // the closing paragraph carries its line breaks; the rest are prose
  const last = paragraphs.pop();
  doc.body = paragraphs.map((p) => inline(p.text));
  doc.signoff = last.text.split('\n').map((line) => inline(line));

  return doc;
}

