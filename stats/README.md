# Stats

Private analytics for ritchot.me: a dashboard at stats.ritchot.me, a weekly
email digest, and a spike alert. Runs on its own Cloudflare Worker,
`ritchot-stats`, with a D1 database. The collector that fills the database
is the site Worker in [`src/worker/`](../src/worker/); this folder owns the
schema in `migrations/`.

The dashboard is server-rendered HTML with inline SVG charts on the site's
design system. `npm run assets` copies the site's `tokens.css`, `fonts.css`,
fonts, `theme.js`, favicon and touch icon into `public/` before each build
and local run. In the dashboard and the digest, the main website is indigo
and the course is ink.

Two scripts run. `theme.js` drives the site's theme control, which sits in
the footer. `contents.js` marks the current section in both contents lists
and fills the rule under the rail list's label. From 85em the contents list
sits in the rail under the range and zone, and sticks 2rem from the top.
When it is taller than the window, it scrolls inside itself. Below 85em a
`<details>` list under the title holds the same entries. With scripting
off, the rail list still sticks and every link works.

Ranges are the last 24 hours by hour, 7, 30, or 90 days by day, and all time
by month. Days and hours can be viewed in the local zone (`LOCAL_TZ`, default
Asia/Singapore) or in UTC. The weekly digest uses local days. Zones with daylight saving use
their current offset.

The page has six sections: overview, main website, AI literacy course,
audience, visitors, and counting. A path that starts with
`/courses/ai-literacy/` belongs to the course. Every other path belongs to
the main website. The main website and course sections each have their own
figures, chart, pages, referrers, and downloads. The course section also
lists its parts in course order and has a table of visitors per module
section. A visitor's later pages arrive with no referrer. The collector
stores a same-site referrer as none, and the course reports a referrer
with a visit's first route only. Each section's referrer table counts a
visitor-day under the referrer of its first page in that section. That
first page can fall before the selected range, on the same UTC day.

The weekly digest reads the same figures as the dashboard and follows its
sections: overview, main website, AI literacy course, audience, visitors,
and counting. It compares the seven local days before the send date with the
seven days before those. The email has a plain-text part and an HTML part.

Pages, referrers, downloads, countries, and browsers each list their top 10
rows, and the visitors section lists the latest 10 visitor-days. In each
visitor-day's line, the country, browser and referrer are cut to 36
characters, so the line fits a phone screen. When the
HTML part passes 95,000 bytes, the digest shows less, one step at a time,
until it fits or no step is left. The steps are 5 visitor-days, then 5 rows
in each of those tables, then names cut to 60 characters, then page and
document names without links, and last, one row in each of those tables and
one visitor-day. Both parts show the same rows. Under a cut table, a count
line gives how many rows show, such as "5 of 34 pages".

The HTML part follows the dashboard's layout and type. The masthead sits
over a hairline. It shows "Michael Ritchot" and "AI Lead", linked to the
site, and a link that opens the dashboard. Each section sits under its own
hairline, with a serif heading, serif figures with lining numerals, and mono
labels. The footer sits under a hairline and carries the site link, the
copyright line, and the dashboard link. The HTML part links no font files,
so a mail app shows the site's fonts only where the reader has them
installed, and system serif and mono fonts elsewhere.
The HTML part draws its charts with table cells and carries its light
colors in inline styles. Two `<style>` blocks add the dashboard's dark
colors in mail apps that report a dark theme, such as Apple Mail, Fastmail,
and Outlook on the web, Mac, iOS, and Android. One block uses the
dark-theme media query. The other matches the markers the Outlook apps add
when they recolor a message. Outlook for Windows ignores both. Gmail shows
no SVG. Its phone apps darken the message on their own, and Gmail on the
web shows the message light. The spike alert uses the same design.

## Data

One row per counted request in `views`: timestamp, UTC day, kind (`page`,
`feed`, `doc`), path, a visitor hash, referring host, browser family,
country, and a crawler flag (set on crawler and unverified rows). The hash is SHA-256 over a secret, the UTC day, the address, and the
user agent, truncated to 16 hex characters. "Total visitors"
over a multi-day window adds up each day's unique visitors.

The collector records a page view when the page reports it. A small script
on the site posts to `/hit` after the reader's first wheel turn, tap, key
press, or pointer movement. The script skips automated browsers. One view
counts per visitor, page, and UTC day. The collector also skips declared
bots, cloud and hosting networks, and outdated Chrome versions. Document
downloads are recorded at request time and count only when the same
visitor viewed a page that day. Feed fetches are recorded but not shown.
The dashboard lists the latest 100 visitor-days in the selected range. A
visitor-day with more than one page or download opens to show them in
order. A visitor-day never links to another day. The hourly job marks
crawler and unverified rows with the crawler flag, so they drop out within
the hour.

## One-time setup

Run these in `stats/`, in order. Steps 3 to 7 need `wrangler login`.

1. `npm install`
2. Copy `.dev.vars.example` to `.dev.vars` for local work (sets `DEV=1`).
3. `npx wrangler d1 create ritchot-stats`. Paste the printed id into
   `database_id` here and in the root `wrangler.jsonc`.
4. `npm run migrate:remote`
5. Zero Trust → Access → Applications → Add → Self-hosted. Domain
   `stats.ritchot.me`. Policy: allow your email (one-time PIN). Copy the team
   domain (Zero Trust → Settings → Custom Pages) and the application's
   Audience tag (the application's overview page) into `ACCESS_TEAM_DOMAIN`
   and `ACCESS_AUD` in `wrangler.jsonc`. Cloudflare may ask for a payment
   method to activate Zero Trust; the Free plan covers 50 users at no charge.
6. Email Routing must be enabled on ritchot.me with your inbox verified as a
   destination address. Then `npx wrangler secret put DIGEST_TO` with that
   inbox address.
7. `npm run deploy`. The custom domain is created from the `routes` entry.
   Workers Builds connects the Worker to this repository with root
   directory `stats` and these build watch paths: `stats/*`,
   `src/worker/schema.ts`, `src/styles/tokens.css`, `src/styles/fonts.css`,
   `public/theme.js`, `public/favicon.svg`, `public/apple-touch-icon.png`
   and `public/fonts/*`. A push to `main` that changes one of them runs
   `npm run build` and `npx wrangler deploy` with the Worker's own API
   token. The site Worker's builds exclude `stats/*`. `npm run deploy`
   stays as the manual path.
8. At the repository root: `npx wrangler secret put VISITOR_SALT` with a long
   random string (`openssl rand -hex 32`), then deploy the site. Views appear
   within a minute.

## Operations

- `npm run dev` copies the site's design files and starts a local Worker on
  port 8789 with cron endpoints enabled. `npm run migrate:local` then `npm run seed:local` gives it 45 days
  of synthetic traffic, including course routes.
- `curl 'http://localhost:8789/__scheduled?cron=0+0+*+*+THU'` runs the weekly
  digest locally; `cron=5+*+*+*+*` runs the spike check. In `DEV=1` mode mail
  is printed to the console instead of sent.
- `npm run preview:digest` renders the weekly digest from the local D1 and
  sends nothing. It writes `digest.html`, `digest.txt`, and `digest.eml` to
  `preview/`. Apple Mail opens the `.eml` file in its light or dark theme.
  To render another week, add a send date:
  `npm run preview:digest -- 2026-12-10`.
- `npm run build` copies the site's design files, type-checks and tests. A
  push to `main` that changes a watch path builds and deploys through Workers
  Builds; `npm run deploy` does the same from a local
  checkout. Build status: Workers & Pages → ritchot-stats → Deployments.
- Schema changes: add `migrations/000N_*.sql`, bump the `schema` value in
  `meta`, and bump `SCHEMA` in `src/worker/schema.ts` at the repository root
  in the same commit. `npm test` fails until the two agree. Index-only
  migrations leave both version numbers alone.
- Design sync: `npm run assets` copies the site's `src/styles/tokens.css`
  and `src/styles/fonts.css` to `public/css/`, and the site's
  `public/theme.js`, `public/favicon.svg`, `public/apple-touch-icon.png` and
  `public/fonts/` to the same paths here. The copies are not tracked. When
  the site changes the header mark in
  `src/components/Header.astro`, copy its path into `MARK` in
  `src/render.ts`. No check compares the two.

## Schedule

- Weekly digest: Thursday 00:00 UTC (08:00 Singapore).
- Spike check: five past every hour, over the previous clock hour. A page
  alerts when it has at least `SPIKE_MIN` views and `SPIKE_FACTOR` times its
  trailing seven-day hourly mean, at most once per 24 hours per page.

## AI diligence

Written by an AI coding agent under my direction. Details in [DILIGENCE.md](DILIGENCE.md).

## License

Code is MIT under the repository's [LICENSE](../LICENSE). The fonts that `npm run assets` copies into `public/fonts/` are under the SIL Open Font License; see the LICENSE.txt beside them.
