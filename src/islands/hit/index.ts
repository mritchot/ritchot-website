/** Reports this page view to the edge collector once a person interacts
 *  with the page: the first wheel turn, tap, key press, or pointer movement.
 *  Scroll events are not used, because a script or a reload that restores
 *  the scroll position fires them with nobody there. Events a script
 *  dispatches are ignored for the same reason.
 *  Browsers driven by automation declare navigator.webdriver and are
 *  skipped. Sends the path and document.referrer, nothing else, and the
 *  collector keeps only the host of an external referrer. Sets no cookie and
 *  stores nothing. */
const EVENTS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart'] as const;

export default function hit(): void {
  if (navigator.webdriver) return;
  const send = (event: Event): void => {
    if (!event.isTrusted) return;
    for (const e of EVENTS) removeEventListener(e, send, true);
    const body = new URLSearchParams({ p: location.pathname, r: document.referrer });
    if (!navigator.sendBeacon?.('/hit', body)) {
      fetch('/hit', { method: 'POST', body, keepalive: true }).catch(() => {
        // counting never affects the page
      });
    }
  };
  for (const e of EVENTS) addEventListener(e, send, { capture: true, passive: true });
}
