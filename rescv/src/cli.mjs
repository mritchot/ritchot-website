#!/usr/bin/env node
/** Command line entry point.
 *
 *   rescv --type resume --in <markdown> --out <pdf>
 *   rescv --type letter --in <markdown> --out <pdf> [--date "27 July 2026"] [--contact <resume markdown>]
 *
 * Both paths are read and written wherever they are pointed; this tool holds
 * no content of its own and has no opinion about where documents live.
 */
import '../../scripts/lib/ensure-node22.mjs';
import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseResume } from './parse-resume.mjs';
import { renderResume } from './template-resume.mjs';
import { parseLetter } from './parse-letter.mjs';
import { renderLetter } from './template-letter.mjs';
import { renderFitted, PAGE, LETTER_SIZES, RESUME_SIZES } from './pdf.mjs';
import { countRelative } from './links.mjs';
import { contactFromMarkdown } from './contact.mjs';

const LIMITS = { resume: 2, letter: 1 };
const usage =
  'usage: rescv --type <resume|letter> --in <markdown> --out <pdf> ' +
  '[--date <date>] [--contact <resume markdown>]';
const FLAGS = new Set(['type', 'in', 'out', 'date', 'contact']);

/** Each flag takes the argument after it. Anything else, such as a mistyped
 *  flag, --flag=value, or the rest of an unquoted value, would be ignored and
 *  the PDF would print without it. */
export function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].slice(2);
    if (!argv[i].startsWith('--') || !FLAGS.has(key)) {
      throw new Error(`unknown argument "${argv[i]}". ${usage}`);
    }
    const next = argv[i + 1];
    out[key] = next !== undefined && !next.startsWith('--') ? (i += 1, next || true) : true;
  }
  return out;
}

const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;

/** Links the header set aside because they are not contact details. */
function reportExtra(extra) {
  for (const label of new Set(extra.map((l) => l.label))) {
    console.warn(
      `note: "${label}" is not a contact detail and was kept out of the header. ` +
        `Project links belong with the work they document — the resume's featured-project ` +
        `links line, or the body of the letter that discusses it.`,
    );
  }
}

/** Text in the contact line that is neither an item nor a separator. */
function reportDropped(dropped) {
  for (const text of new Set(dropped)) {
    console.warn(
      `note: "${text}" in the contact line was left out of the header, which prints a bold ` +
        `location and links only. Put it inside the bold location, or remove it.`,
    );
  }
}

/** Bold text of the letter's own contact line that --contact replaces. */
function reportReplaced(items) {
  for (const { label } of items) {
    console.warn(
      `note: "${label}" in the contact line was left out of the header, which --contact takes ` +
        `from the resume. A subject goes in a paragraph of its own below that line.`,
    );
  }
}

function warnRelative(html) {
  const n = countRelative(html);
  if (n) {
    console.warn(
      `note: ${n} link${n === 1 ? ' is not a full URL' : 's are not full URLs'} and ` +
        `will be dead in the PDF. Write ${n === 1 ? 'it as a full URL' : 'them as full URLs'}.`,
    );
  }
}

async function main() {
  const { type, in: input, out, date, contact } = args(process.argv.slice(2));

  if (!type || !input || !out) throw new Error(usage);
  // a flag followed by another flag parses to boolean true; catch it here
  // rather than as a cryptic crash after the full render
  for (const [flag, value] of Object.entries({ type, in: input, out, date, contact })) {
    if (value === true) throw new Error(`--${flag} is missing its value. ${usage}`);
  }
  if (!Object.hasOwn(LIMITS, type)) throw new Error(`unknown --type "${type}". ${usage}`);

  const md = await readFile(input, 'utf8');

  if (type === 'resume') {
    const doc = parseResume(md);
    if (!doc.name) throw new Error(`${input}: no "# Name" heading found — is this a resume?`);
    reportExtra(doc.contactExtra);
    reportDropped(doc.contactDropped);

    warnRelative(renderResume(doc));

    const { pages, bytes, size, gap, balanced } = await renderFitted({
      build: (rootSize) => renderResume(doc, { rootSize }),
      sizes: RESUME_SIZES,
      out,
      maxPages: LIMITS.resume,
      title: `${doc.name} — Resume`,
      author: doc.name,
      page: PAGE.resume,
    });
    const foot = pages > 1 ? `, ${(gap * 100).toFixed(0)}% trailing gap` : '';
    console.log(`${out} — ${pages} page${pages === 1 ? '' : 's'} at ${size}pt, ${kb(bytes)}${foot}`);
    if (!balanced) {
      console.warn(
        `note: no size in the ladder fills the foot of every page — ${(gap * 100).toFixed(0)}% of a ` +
          `page sits empty mid-document at ${size}pt. A role entry is too tall for the space left ` +
          `and pushed whole. Trim that entry, or accept the gap.`,
      );
    }
    return;
  }

  const doc = parseLetter(md, { date });

  // a letter can take its header from the resume it ships with, so the pair
  // carries the same contact line without depending on both files agreeing
  if (contact) {
    const { items, extra, dropped } = contactFromMarkdown(await readFile(contact, 'utf8'));
    // the letter's own line is replaced, so what it held beside contact details
    // is reported too, unless the new one prints it
    reportReplaced(doc.contact.filter((c) => !c.url && !items.some((i) => i.label === c.label)));
    doc.contact = items;
    doc.contactExtra = [...doc.contactExtra.filter((l) => !items.some((i) => i.url === l.url)), ...extra];
    doc.contactDropped = [...doc.contactDropped.filter((text) => !items.some((i) => i.label === text)), ...dropped];
  }

  reportExtra(doc.contactExtra);
  reportDropped(doc.contactDropped);
  warnRelative(renderLetter(doc));

  const { pages, bytes, size } = await renderFitted({
    build: (rootSize) => renderLetter(doc, { rootSize }),
    sizes: LETTER_SIZES,
    out,
    maxPages: LIMITS.letter,
    title: `${doc.name} — Cover Letter`,
    author: doc.name,
    page: PAGE.letter,
  });
  console.log(`${out} — ${pages} page at ${size}pt, ${kb(bytes)}`);
}

// run only when invoked as the entry point, so tests can import args()
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  main().catch((err) => {
    console.error(`rescv: ${err.message}`);
    process.exit(1);
  });
}
