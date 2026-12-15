/**
 * Contents tracking. The current section is the last heading at or above a
 * reading line a third of the way down the viewport; none before the first.
 * It is marked aria-current="location" in every contents list and the narrow
 * screen contents bar names it. Progress through the whole piece, from the
 * first line of the text to the last, is continuous: it fills the bar's
 * bottom edge and the rule under the rail's label (--progress). Near the
 * end of the page the reading line slides down to the bottom of the
 * viewport, so both reach full when the reader does. One passive scroll
 * listener, throttled to
 * animation frames: unlike an IntersectionObserver it never misses a heading
 * skipped within one frame. CSSOM only; the CSP blocks style attributes in
 * markup, not style set from a bundled script.
 *
 * The contents bar and its sheet need the Popover API. Where it is missing
 * the bar never shows and the <details> contents above the text serve.
 */
export default function tocTrack(doc: Document): void {
  const lists = [...doc.querySelectorAll<HTMLElement>('[data-toc] ol')];
  if (!lists.length) return;

  const first = lists[0]!;
  const ids = [...first.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')].map((a) =>
    decodeURIComponent(a.hash.slice(1)),
  );
  const heads = ids.map((id) => doc.getElementById(id));
  const spine = doc.querySelector<HTMLElement>('[data-toc] ol.spine');
  const scroller = spine?.closest<HTMLElement>('.contents') ?? null;
  const canPop = typeof HTMLElement.prototype.showPopover === 'function';
  const bar = canPop ? doc.querySelector<HTMLElement>('[data-tocbar]') : null;
  const barLabel = bar?.querySelector<HTMLElement>('.cur') ?? null;
  // the page marks where the bar may appear (after data-toc-start scrolls
  // away, until data-toc-end reaches mid-screen) and the text it measures
  const title = doc.querySelector<HTMLElement>('[data-toc-start]');
  const end = doc.querySelector<HTMLElement>('[data-toc-end]');
  const sheet = canPop ? doc.getElementById('toc-sheet') : null;
  const prose = doc.querySelector<HTMLElement>('[data-toc-body]');
  const meters = [bar, spine?.closest<HTMLElement>('[data-toc]')].filter((m): m is HTMLElement => !!m);

  let sheetOpen = false;
  sheet?.addEventListener('toggle', (e) => {
    sheetOpen = (e as ToggleEvent).newState === 'open';
  });

  let current = -2;
  let queued = false;

  const clamp = (n: number): number => Math.min(1, Math.max(0, n));

  // a third of the way down the viewport, sliding to its bottom over the
  // last screen of the page, where the reader can scroll no further
  const readingLine = (): number => {
    const left = doc.documentElement.scrollHeight - innerHeight - scrollY;
    return innerHeight * (0.33 + 0.67 * clamp(1 - left / innerHeight));
  };

  // the share of the text above the reading line
  const progress = (line: number): void => {
    const r = prose?.getBoundingClientRect();
    if (!r) return;
    const p = clamp((line - r.top) / Math.max(1, r.height)).toFixed(4);
    for (const m of meters) m.style.setProperty('--progress', p);
  };

  const mark = (i: number): void => {
    if (i === current) return;
    current = i;
    for (const list of lists) {
      list.querySelectorAll('a[aria-current]').forEach((a) => a.removeAttribute('aria-current'));
      if (i >= 0) list.querySelectorAll('a')[i]?.setAttribute('aria-current', 'location');
    }
    if (barLabel) barLabel.textContent = i >= 0 ? (first.querySelectorAll('a')[i]?.textContent ?? '') : '';
    // keep the current entry in view by scrolling the list, never the page
    const a = spine?.querySelectorAll<HTMLElement>('a')[i];
    if (a && scroller && scroller.scrollHeight > scroller.clientHeight) {
      const top = a.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      if (top < 0 || top > scroller.clientHeight - a.offsetHeight) {
        scroller.scrollTop += top - scroller.clientHeight / 2;
      }
    }
  };

  const update = (): void => {
    queued = false;
    const line = readingLine();
    const tops = heads.map((h) => (h ? h.getBoundingClientRect().top : Infinity));
    let i = -1;
    tops.forEach((t, k) => {
      if (t <= line) i = k;
    });
    mark(i);
    progress(line);
    if (bar && title && end) {
      const on = title.getBoundingClientRect().bottom < 0 && end.getBoundingClientRect().top > innerHeight * 0.5;
      bar.classList.toggle('on', on);
      if (!on && sheetOpen) sheet?.hidePopover();
    }
  };

  const queue = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };

  for (const list of lists) {
    list.addEventListener('click', (e) => {
      const me = e as MouseEvent;
      const a = (e.target as Element).closest('a');
      if (!a) return;
      const k = [...list.querySelectorAll('a')].indexOf(a);
      if (k >= 0) mark(k);
      if (!sheet || !sheet.contains(list) || me.metaKey || me.ctrlKey || me.shiftKey) return;
      // from the sheet: close it, then jump and move focus to the heading,
      // so keyboard and screen reader users land where they chose
      const h = heads[k];
      if (!h) return;
      e.preventDefault();
      sheet.hidePopover();
      history.pushState(null, '', `#${ids[k]}`);
      h.scrollIntoView();
      h.tabIndex = -1;
      h.focus({ preventScroll: true });
    });
  }

  // a sheet never survives into the rail band, where the bar is gone
  matchMedia('(min-width: 85em)').addEventListener('change', (e) => {
    if (e.matches && sheetOpen) sheet?.hidePopover();
  });

  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue, { passive: true });
  doc.fonts?.ready.then(queue).catch(() => {});
  update();
}
