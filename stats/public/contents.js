/* Contents tracking for the rail, after the site's toc-track island. The
   current section is the last one whose top is at or above a reading line a
   third of the way down the viewport; none before the first. It is marked
   aria-current="location" in the rail's list and the inline one. Progress
   from the top of the first section to the end of the last fills the rule
   under the rail's "Contents" label through --progress. Over the last
   screen of the page the reading line slides to the bottom of the viewport,
   so progress reaches full where the reader can scroll no further. One
   passive scroll listener, throttled to animation frames. Style is set
   through the CSSOM only: the CSP blocks style attributes, not this. With
   script off the list still sticks and every link works. */
(() => {
  'use strict';
  const nav = document.querySelector('nav.contents');
  const spine = nav?.querySelector('ol.spine');
  if (!nav || !spine) return;
  const lists = [spine, ...document.querySelectorAll('.toc-inline ol')];
  const heads = [...spine.querySelectorAll('a[href^="#"]')].map((a) =>
    document.getElementById(decodeURIComponent(a.hash.slice(1))),
  );
  const first = heads.find(Boolean);
  const last = heads.findLast(Boolean);
  const clamp = (n) => Math.min(1, Math.max(0, n));
  let current = -2;
  let queued = false;

  const readingLine = () => {
    const left = document.documentElement.scrollHeight - innerHeight - scrollY;
    return innerHeight * (0.33 + 0.67 * clamp(1 - left / innerHeight));
  };

  const mark = (i) => {
    if (i === current) return;
    current = i;
    for (const list of lists) {
      for (const a of list.querySelectorAll('a[aria-current]')) a.removeAttribute('aria-current');
      if (i >= 0) list.querySelectorAll('a')[i]?.setAttribute('aria-current', 'location');
    }
    // keep the current entry in view by scrolling the list, never the page;
    // the jump is instant, so there is no motion to reduce
    const a = spine.querySelectorAll('a')[i];
    if (a && nav.scrollHeight > nav.clientHeight) {
      const top = a.getBoundingClientRect().top - nav.getBoundingClientRect().top;
      if (top < 0 || top > nav.clientHeight - a.offsetHeight) nav.scrollTop += top - nav.clientHeight / 2;
    }
  };

  const update = () => {
    queued = false;
    const line = readingLine();
    let i = -1;
    heads.forEach((h, k) => {
      if (h && h.getBoundingClientRect().top <= line) i = k;
    });
    mark(i);
    if (!first || !last) return;
    const top = first.getBoundingClientRect().top;
    const span = Math.max(1, last.getBoundingClientRect().bottom - top);
    nav.style.setProperty('--progress', clamp((line - top) / span).toFixed(4));
  };

  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };

  for (const list of lists) {
    list.addEventListener('click', (e) => {
      const k = [...list.querySelectorAll('a')].indexOf(e.target.closest('a'));
      if (k >= 0) mark(k);
    });
  }

  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue, { passive: true });
  // an opened table or visitor row moves everything below it
  document.addEventListener('toggle', queue, true);
  document.fonts?.ready.then(queue);
  update();
})();
