/** HTML → PDF.
 *
 * Chromium is handed the document via setContent, so there is no origin and
 * no server: every asset the page needs is already inlined by assets.mjs.
 * page.pdf() puts Chromium into print emulation on its own, which is what
 * activates the print typography.
 *
 * Every gate runs against the in-memory buffer: nothing reaches disk unless
 * the document holds its page limit, carries no measurement markers, and the
 * environment renders bold at true bold weight.
 */
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  GEOMETRY,
  RESUME_SIZES,
  MAX_TRAILING_GAP,
  fittingPick,
  injectMarkers,
  trailingGaps,
  countMarkerAnnotations,
  probeBoldWidths,
  WEIGHT_PROBE_MIN,
} from '../../scripts/lib/page-balance.mjs';

// the resume ladder and page geometry live in the shared measurement module;
// re-exported so existing importers keep one import site
export { RESUME_SIZES };

/** Both documents print on the shared geometry, so a resume and its cover
 *  letter sit on the same grid when they are sent together. The letter
 *  compensates for the wide text column with a larger type size, chosen per
 *  document by the fitting pass below. */
export const PAGE = { resume: GEOMETRY, letter: GEOMETRY };

/** Root sizes tried for a letter, largest first. */
export const LETTER_SIZES = [13, 12.5, 12, 11.5, 11, 10.5, 10, 9.5];

/** Refuses environments that render bold at regular weight. A broken font
 * stack drops the variable weight axis with no error and no textual trace;
 * geometry is the only witness. */
async function assertBoldRenders(page) {
  const { regular, bold } = await page.evaluate(probeBoldWidths);
  if (!(bold > regular * WEIGHT_PROBE_MIN)) {
    throw new Error(
      `bold renders at regular weight here (700 measures ${bold.toFixed(1)} against ` +
        `${regular.toFixed(1)} at 400) — this environment drops the variable weight axis, ` +
        `and every bold character would print regular with no other symptom. Nothing ` +
        `written. Generate from an environment whose Chromium keeps the axis.`,
    );
  }
}

/**
 * Prints a document at each candidate size, largest first, and keeps the
 * largest that both fits the page limit and leaves no hole at the foot of a
 * non-final page. One browser and one page serve every attempt.
 *
 * Two rules, and they do not rank equally. Fitting `maxPages` is a gate:
 * nothing outside it is ever written. Balance is a preference: if no size
 * satisfies it, the largest fitting size is used and the caller is told the
 * document is unbalanced — balance never blocks a write.
 *
 * Each candidate is printed with marker links injected so the foot of every
 * page can be measured; the winner is then re-printed clean, because those
 * markers would otherwise ship as annotations in the artifact. The clean
 * reprint is the buffer that ships, so it is held to the same gates before
 * anything is written.
 *
 * @param {object} opts
 * @param {(size: number) => string} opts.build returns the HTML for a size
 * @param {number[]} opts.sizes candidate root sizes, largest first
 * @param {string} opts.out
 * @param {number} opts.maxPages
 * @param {string} opts.title
 * @param {object} [opts.page]
 * @param {string} [opts.author]
 * @param {number} [opts.balance] max trailing gap on a non-final page
 * @returns {Promise<{pages: number, bytes: number, size: number, gap: number, balanced: boolean}>}
 */
export async function renderFitted({
  build,
  sizes,
  out,
  maxPages,
  title,
  page: pageOpts = GEOMETRY,
  author = '',
  balance = MAX_TRAILING_GAP,
}) {
  const browser = await chromium.launch();
  try {
    // the generated document carries no scripts of its own; evaluate() still
    // runs, so the markers and probes are unaffected
    const page = await browser.newPage({ javaScriptEnabled: false });
    // fonts and styles arrive inline as data: URLs, so the render needs no
    // network; any http or https request is aborted before it leaves
    await page.route(/^https?:/i, (route) => route.abort());
    const fit = fittingPick({ maxPages, balance });
    let probed = false;

    for (const size of sizes) {
      await page.setContent(build(size), { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);

      if (!probed) {
        await assertBoldRenders(page);
        probed = true;
      }

      const markers = await page.evaluate(injectMarkers);
      if (markers === 0) {
        throw new Error(
          'injectMarkers matched no blocks — the selectors in page-balance.mjs drifted ' +
            'from the templates, and the balance fit would silently no-op.',
        );
      }

      const buffer = await page.pdf(pageOpts);
      const pdf = await PDFDocument.load(buffer, { updateMetadata: false });
      if (fit.consider(size, pdf.getPageCount(), trailingGaps(pdf, pageOpts))) break;
    }

    const { pick, balanced, smallest } = fit.result();

    if (!pick) {
      throw new Error(
        `does not fit ${maxPages} page${maxPages === 1 ? '' : 's'} at any size down to ` +
          `${smallest.size}pt, where it still runs to ${smallest.pages} pages. Nothing written. ` +
          `Trim the content.`,
      );
    }

    // reprint clean: the measured render carries marker annotations
    await page.setContent(build(pick.size), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    const buffer = await page.pdf(pageOpts);
    const pdf = await PDFDocument.load(buffer, { updateMetadata: false });

    const pages = pdf.getPageCount();
    if (pages > maxPages) {
      throw new Error(
        `the clean reprint runs to ${pages} pages at ${pick.size}pt, limit ${maxPages} — it ` +
          `paginated differently from the measured render. Nothing written.`,
      );
    }
    const markers = countMarkerAnnotations(pdf);
    if (markers) {
      throw new Error(`the clean reprint carries ${markers} marker annotation(s). Nothing written.`);
    }

    // metadata carries no machine or user detail
    pdf.setTitle(title);
    pdf.setAuthor(author);
    pdf.setProducer('rescv-pdf-generator');
    pdf.setCreator('rescv-pdf-generator');

    const bytes = await pdf.save();
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, bytes);

    return {
      pages,
      bytes: bytes.length,
      size: pick.size,
      gap: pick.gap,
      balanced,
    };
  } finally {
    await browser.close();
  }
}
