/**
 * Notes on narrow screens. Below 80.75em a footnote reference opens its inline
 * copy as a bottom sheet (the copy is a popover) instead of jumping to the
 * endnotes. From 80.75em the copy already sits in the note column beside the
 * reference, so the jump is cancelled and the note takes focus. Without
 * popover support the reference keeps its native jump to the endnote, and
 * a modified click (new tab, new window) is always left alone.
 */
export default function pieceNotes(doc: Document): void {
  const wide = matchMedia('(min-width: 80.75em)');
  const canPop = typeof HTMLElement.prototype.showPopover === 'function';
  // an open sheet closes when the note column appears, so the note returns
  // to its margin slot
  wide.addEventListener('change', () => {
    if (!canPop) return;
    doc.querySelectorAll<HTMLElement>('.sidenote').forEach((n) => {
      if (n.matches(':popover-open')) n.hidePopover();
    });
  });
  doc.addEventListener('click', (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const ref = (e.target as Element).closest<HTMLAnchorElement>('a[data-footnote-ref]');
    if (!ref) return;
    const note = ref.closest('sup')?.nextElementSibling;
    if (!(note instanceof HTMLElement) || !note.classList.contains('sidenote')) return;
    if (wide.matches && getComputedStyle(note).display !== 'none') {
      e.preventDefault();
      note.focus({ preventScroll: true });
      return;
    }
    if (!canPop) return;
    e.preventDefault();
    note.showPopover();
    note.focus({ preventScroll: true });
  });
}
