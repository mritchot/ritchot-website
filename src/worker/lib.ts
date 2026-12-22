/** Pure helpers for the edge collector. Nothing here touches a binding or a
 *  Workers-only type, so the file runs under node:test with
 *  --experimental-strip-types as well as inside the Worker. */

export type Kind = 'page' | 'feed' | 'doc';

const FEEDS = new Set(['/feed.xml', '/atom.xml']);

/** The AI literacy course, served by its own Worker (ai-literacy) through the
 *  COURSE service binding. */
export const COURSE_PREFIX = '/courses/ai-literacy';

export function isCoursePath(pathname: string): boolean {
  return pathname === COURSE_PREFIX || pathname.startsWith(`${COURSE_PREFIX}/`);
}

/** What a successful GET under the course counts as. Its PDFs count as
 *  documents do on the site; its pages are reported to /hit by the app. */
export function classifyCourse(pathname: string): Kind | null {
  return pathname.endsWith('.pdf') ? 'doc' : null;
}

// Every route in the course's route table, as a hash URL on its app document,
// plus the document itself for the landing page. Print routes are left out
// because they render PDFs and never report.
const COURSE_VIEW = new RegExp(
  `^${COURSE_PREFIX}/(?:#/(?:${[
    'module/[1-4](?:/section/\\d{1,2})?',
    'dashboard',
    'thank-you',
    'refresher',
    'pre-assessment',
    'post-assessment',
    'needs-analysis(?:/(?:problem-statement|capability-gap|learner-persona|action-map))?',
    'evaluation(?:/(?:level-1-reaction|level-2-learning|level-3-behavior|level-4-results))?',
    'build(?:/(?:learning-architecture|design-system|architecture|timeline|raci|resources|communications|quality))?',
  ].join('|')}))?$`,
);

/** Whether a reported path names a course page. A hash route never reaches a
 *  server, so it cannot be checked by fetching it as a site page is. */
export function isCourseView(path: string): boolean {
  return COURSE_VIEW.test(path);
}

/** What a successful GET at this path counts as; null means do not count. */
export function classify(pathname: string): Kind | null {
  if (FEEDS.has(pathname)) return 'feed';
  if (pathname.startsWith('/docs/') || pathname === '/resume.pdf') return 'doc';
  return null;
}

// Declared crawlers, previewers, HTTP libraries, and monitors. Verified-bot
// data is not exposed to Workers on the Free plan, so declared bots are
// matched by user agent; isNavigation and isHosting below catch the ones that
// pose as browsers, and isStaleChrome the ones that pin an old version. Feed
// readers are matched here too, which is why feed rows skip these checks.
const BOT =
  /bot|crawl|spider|slurp|scrap|fetch|headless|phantom|python|curl\/|wget|httpclient|java\/|go-http|okhttp|libwww|monitor|uptime|pingdom|lighthouse|pagespeed|preview|externalhit|whatsapp|telegram|discord|slack|embedly|pinterest|ahrefs|semrush|mj12|dotbot|petalbot|bytespider|gptbot|claude|anthropic|openai|perplexity|ccbot|applebot|amazonbot|dataforseo|feed|rss|yandex|baidu|ia_archiver|archive\.org/i;

/** Browsers send user agents far shorter than this; a longer one counts as a
 *  bot before any pattern runs on it. */
const MAX_UA = 512;

/** A declared bot by its user agent. A headless Chromium that spoofs its user
 *  agent still names itself in Sec-CH-UA, so that header is checked as well. */
export function isBot(ua: string | null, secChUa: string | null): boolean {
  if (!ua || ua.length < 20 || ua.length > MAX_UA) return true;
  return BOT.test(ua) || /headless/i.test(secChUa ?? '');
}

// Cloud and web-hosting networks, matched on Cloudflare's AS organization
// name. Readers almost never browse from one; crawlers and scanners that
// pose as browsers mostly do. Cloudflare, Akamai, and Fastly stay off the
// list because iCloud Private Relay and WARP carry real readers through
// them, and consumer VPN hosts stay off for the same reason.
const HOSTING =
  /amazon|google(?! fiber)|microsoft|oracle|alibaba|tencent|huawei|digitalocean|linode|vultr|choopa|hetzner|ovh|contabo|scaleway|leaseweb|ionos|hostinger|hostpapa|godaddy|kamatera|meta platforms|facebook|zenlayer|colocrossing|hostwinds|netcup|bytedance/i;

export function isHosting(asOrganization: unknown): boolean {
  return typeof asOrganization === 'string' && HOSTING.test(asOrganization);
}

/** Whether the request carries the author's own-visit cookie, which the
 *  dashboard sets (ownVisitCookie in stats/src/access.ts) in a browser that
 *  has opened it. A visitor who sends it only leaves themselves out. */
export const isOwnVisit = (cookie: string | null): boolean => (cookie ?? '').split(';').some((part) => part.trim() === 'own_visit=1');

/** Whether the request carries what a browser sends when a reader opens a
 *  page: an Accept-Language header and Sec-Fetch-Dest "document". Safari
 *  before 16.4 sends no Sec-Fetch headers, so their absence counts against
 *  a request only when the user agent claims Chrome or Firefox, which have
 *  sent them since 2020 and 2021. */
export function isNavigation(headers: Headers, ua: string): boolean {
  if (!headers.get('accept-language')) return false;
  const dest = headers.get('sec-fetch-dest');
  if (dest) return dest === 'document';
  return !/Chrome\/|Firefox\//.test(ua);
}

/** Estimated age in days of a Google Chrome major version. Chrome 153 came
 *  out on 8 September 2026; each release after it takes 14 days, and each one
 *  before it took 28. Chrome pauses at the end of each year, which this leaves
 *  out, so a version is up to 21 days younger than this says, and more after
 *  each later winter. By September 2028 the count has to start from a later
 *  release. */
export function chromeAge(major: number, now: Date): number {
  return (now.valueOf() - Date.UTC(2026, 8, 8)) / 86400000 - (major - 153) * (major < 153 ? 28 : 14);
}

/** The estimated age in days past which a Chrome version is stale: ten
 *  months, and the 21 days by which the estimate can be high. */
const STALE_DAYS = 330;

/** Whether a Google Chrome user agent, desktop or Android, claims a version
 *  older than STALE_DAYS. Chrome updates itself, so readers that far behind
 *  are rare; scrapers that pin an old user-agent string are not.
 *  The pattern ends at "Safari/537.36", which leaves out Edge and Opera, and
 *  the Chromium browsers that trail Chrome's releases are skipped by name.
 *  Its version parts have fixed bounds, so a long run of digits costs linear
 *  time. */
export function isStaleChrome(ua: string, now: Date): boolean {
  const m = /Chrome\/(\d{1,4})(?:\.\d{1,6}){0,4} (?:Mobile )?Safari\/537\.36$/.exec(ua);
  if (!m || /SamsungBrowser|UCBrowser|QQBrowser|MiuiBrowser|HuaweiBrowser|YaBrowser|; wv\)/.test(ua)) return false;
  return chromeAge(Number(m[1]), now) > STALE_DAYS;
}

/** The path and referrer a page's beacon posts to /hit, or null when the
 *  body is not one. The path must be a site path of at most 512 characters
 *  with no query, fragment, or whitespace, or a course view, whose route is a
 *  fragment. */
export function parseHit(body: string): { path: string; referrer: string | null } | null {
  if (body.length > 4096) return null;
  const params = new URLSearchParams(body);
  const path = params.get('p') ?? '';
  if (!path.startsWith('/') || path.startsWith('//') || path.length > 512) return null;
  if (/[?#\s]/.test(path) && !isCourseView(path)) return null;
  return { path, referrer: params.get('r') || null };
}

/** The body, or null when it is over `max` bytes. A chunked body declares
 *  no length, so the stream is counted as well. Throws when the stream
 *  fails; the reader is released either way. */
export async function readCapped(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

export function isPrefetch(headers: Headers): boolean {
  const purpose = headers.get('sec-purpose') ?? headers.get('purpose') ?? '';
  return /prefetch|prerender/i.test(purpose);
}

const CH_BRANDS: [RegExp, string][] = [
  [/^Microsoft Edge$/i, 'Edge'],
  [/^Google Chrome$/i, 'Chrome'],
  [/^Brave$/i, 'Brave'],
  [/^Opera( GX)?$/i, 'Opera'],
  [/^Samsung Internet$/i, 'Samsung Internet'],
  [/^Chromium$/i, 'Chromium'],
];

/** Browser family. Chromium browsers name themselves in Sec-CH-UA, which is
 *  the only place Brave is visible; everything else falls back to the UA. */
export function browserOf(ua: string | null, secChUa: string | null): string {
  if (secChUa) {
    const brands = [...secChUa.matchAll(/"([^"]+)";\s*v="[^"]*"/g)].map((m) => m[1] ?? '');
    const named = brands.filter((b) => !/not.?a.?brand/i.test(b) && !/^chromium$/i.test(b));
    const pick = named[0] ?? brands.find((b) => /^chromium$/i.test(b));
    if (pick) {
      for (const [re, name] of CH_BRANDS) if (re.test(pick)) return name;
      return pick.slice(0, 32);
    }
  }
  if (!ua) return 'Other';
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/SamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/DuckDuckGo\//.test(ua)) return 'DuckDuckGo';
  if (/Firefox\/|FxiOS\//.test(ua)) return 'Firefox';
  if (/CriOS\/|Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return 'Safari';
  return 'Other';
}

/** External referring host, or null for direct and same-site traffic. */
export function referrerHost(referer: string | null, selfHost: string): string | null {
  if (!referer) return null;
  let host: string;
  try {
    host = new URL(referer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host || host === selfHost || host.endsWith(`.${selfHost}`)) return null;
  return host.replace(/^www\./, '').slice(0, 253);
}

export function normalizePath(pathname: string): string {
  return pathname.slice(0, 512);
}

export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Sixteen hex characters of SHA-256 over the secret, the UTC day, the
 *  address, and the user agent. The day is mixed in, so the value changes
 *  every 24 hours and a stored hash does not join to the same reader on
 *  another day. The secret is a standing salt that is never rotated or
 *  discarded: whoever holds both the salt and the table can hash a known
 *  address and user agent with a stored day and test for a match. */
export async function visitorHash(secret: string, day: string, ip: string, ua: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${secret}|${day}|${ip}|${ua}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
