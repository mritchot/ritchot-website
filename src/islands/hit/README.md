# hit

Analytics beacon. After the reader's first wheel turn, tap, key press, or
pointer movement, it posts the page path and `document.referrer` to
`/hit`, where the edge collector in `src/worker/` records one view per
visitor, page, and UTC day. The collector keeps only the host of an external
referrer. Browsers that report `navigator.webdriver` send nothing, and
neither do scroll events or events a script dispatches.
The page works the same without it: no cookie, no storage,
no third-party request.
