/**
 * Reading position through resizes. The browser's scroll anchoring holds the
 * top-most visible box still, but it gives up whenever a width, margin or
 * padding changes on that box or an ancestor. A root font step (the layout.css
 * bands at 30em, 47.5em, 105em and 137.5em) changes all of them at once, so
 * the piece rescaled under the reader and the line being read left the screen.
 *
 * This holds the text at the reading line (a third of the way down, toc-
 * track's line before it slides down over the last screen) at the same
 * height while the window's width changes: through a band step, the
 * justification island re-breaking paragraphs, a figure changing size. It
 * acts only while that line falls inside the text, and it runs before paint
 * (resize handler, then ResizeObserver), so the reader never sees a jump.
 * A height-only resize (a phone's toolbar) reflows no text, so it never
 * holds. The reader's own scroll, click or key press ends the current hold;
 * the next width change holds from the new line. Between resizes it moves
 * nothing: it only re-measures the reading line on scroll, and the
 * browser's own anchoring applies.
 */
const QUIET = 500; // ms after the last resize event that still count as resizing

export default function readingAnchor(doc: Document): void {
  const prose = doc.querySelector<HTMLElement>('.piece .prose');
  const piece = doc.querySelector<HTMLElement>('.piece');
  if (!prose || !piece || typeof ResizeObserver !== 'function') return;

  let block: Element | null = null; // the block at the reading line
  let frac = 0; // how far down that block the line falls, 0 to 1
  let gap = 0; // pixels past that point (the line sits in a margin)
  let at = 0; // the line's distance from the viewport top
  let hint = 0; // index of the last block found
  let mine = Number.NaN; // the scroll offset this script last set
  let resized = -Infinity; // when the last resize event came
  let queued = false;
  let later = 0;

  const capture = (): void => {
    queued = false;
    block = null;
    const line = innerHeight / 3;
    const kids = prose.children;
    const pr = prose.getBoundingClientRect();
    if (!kids.length || pr.top > line || pr.bottom <= line) return;
    // walk from the last hit; zero-height boxes (hidden endnotes) never match
    let i = Math.min(hint, kids.length - 1);
    let r = kids[i]!.getBoundingClientRect();
    while (i > 0 && (r.height === 0 || r.top > line)) r = kids[--i]!.getBoundingClientRect();
    while (i < kids.length - 1 && (r.height === 0 || r.bottom <= line)) r = kids[++i]!.getBoundingClientRect();
    if (r.height === 0) return;
    hint = i;
    block = kids[i]!;
    frac = Math.min(1, Math.max(0, (line - r.top) / r.height));
    gap = line - r.top - frac * r.height;
    at = line;
  };

  const hold = (): void => {
    if (!block || !block.isConnected) return;
    const r = block.getBoundingClientRect();
    if (r.height === 0) return;
    const d = r.top + frac * r.height + gap - at;
    if (Math.abs(d) < 0.5) return;
    scrollTo({ top: scrollY + d, behavior: 'instant' });
    mine = scrollY;
  };

  // re-capture once resizing has stopped: a scroll during a resize is the
  // browser's own anchoring, and the line captured before it must stand
  const settle = (): void => {
    const wait = resized + QUIET - performance.now();
    clearTimeout(later);
    if (wait > 0) {
      later = window.setTimeout(settle, wait);
    } else if (!queued) {
      queued = true;
      requestAnimationFrame(capture);
    }
  };

  addEventListener(
    'scroll',
    () => {
      // our own correction is not the reader moving
      if (Math.abs(scrollY - mine) < 1) return;
      mine = Number.NaN;
      settle();
    },
    { passive: true },
  );
  let width = innerWidth;
  addEventListener(
    'resize',
    () => {
      if (innerWidth === width) {
        settle();
        return;
      }
      width = innerWidth;
      resized = performance.now();
      hold();
    },
    { passive: true },
  );
  // the reader's own move ends the resize: hold no longer, take the new line
  const release = (): void => {
    if (resized === -Infinity) return;
    resized = -Infinity;
    settle();
  };
  for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) {
    addEventListener(type, release, { passive: true });
  }
  const ro = new ResizeObserver(() => {
    if (performance.now() - resized < QUIET) hold();
  });
  ro.observe(prose);
  ro.observe(piece);
  doc.fonts?.ready.then(capture).catch(() => {});
  capture();
}
