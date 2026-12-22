/** Edge collector. Serves every request from the static assets binding
 *  exactly as before. Page views arrive as a POST to /hit from the page's
 *  beacon (src/islands/hit/) after the reader's first interaction; feed and
 *  document GETs are recorded as they are served. Rows go to the shared
 *  `ritchot-stats` D1 database in the background. No cookie is set and no
 *  address is stored; the author's own visits carry the cookie the dashboard
 *  sets and are not recorded. Schema and dashboard live in `stats/`.
 *  Requests under /courses/ai-literacy/ go to the course's own Worker through
 *  the COURSE binding; its PDFs are counted here, and its app reports each
 *  route to /hit with its own beacon. POST /api/subscribe is the newsletter
 *  signup (./subscribe.ts): it adds an address through Buttondown's API and
 *  never touches D1. */
import {
  browserOf,
  classify,
  classifyCourse,
  isBot,
  isHosting,
  isCoursePath,
  isCourseView,
  isNavigation,
  isOwnVisit,
  isPrefetch,
  isStaleChrome,
  normalizePath,
  parseHit,
  readCapped,
  referrerHost,
  utcDay,
  visitorHash,
  type Kind,
} from './lib.ts';
import { SCHEMA } from './schema.ts';
import { allows, handleSubscribe, limitKey, readerAddress } from './subscribe.ts';

interface Env {
  ASSETS: Fetcher;
  COURSE?: Fetcher;
  STATS?: D1Database;
  VISITOR_SALT?: string;
  SITE_HOST?: string;
  BUTTONDOWN_API_KEY?: string;
  SUBSCRIBE_LIMIT?: RateLimit;
  SUBSCRIBE_ALL_LIMIT?: RateLimit;
  /** Per reader, keyed by limitKey(), and counted per Cloudflare location. */
  HIT_LIMIT?: RateLimit;
  /** For every reader of /hit, one fixed key, and counted per Cloudflare location. */
  HIT_ALL_LIMIT?: RateLimit;
}

interface Row {
  ts: number;
  day: string;
  kind: Kind;
  path: string;
  referrer: string | null;
  browser: string;
  country: string | null;
}

/** True once the database's schema row has matched. A mismatch is not kept,
 *  so recording starts with the first view after the migration. */
let schemaOk = false;

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/hit') return hit(request, url, env, ctx);
    if (url.pathname === '/api/subscribe') return handleSubscribe(request, env, ctx);
    const course = isCoursePath(url.pathname);
    const response = course
      ? env.COURSE
        ? await env.COURSE.fetch(request)
        : new Response('Not found', { status: 404 })
      : await env.ASSETS.fetch(request);
    try {
      const job = record(request, response, env);
      if (job) ctx.waitUntil(job);
    } catch {
      // Counting never affects serving.
    }
    return response;
  },
} satisfies ExportedHandler<Env>;

const HIT_HEADERS = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
/** The largest beacon body /hit reads, in bytes. */
const HIT_MAX_BODY = 4096;

/** Records one page view from the page's beacon. Always answers 204, so a
 *  rejected report looks the same as a counted one. */
async function hit(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST', ...HIT_HEADERS } });
  const done = new Response(null, { status: 204, headers: HIT_HEADERS });
  try {
    if (!env.STATS || !env.VISITOR_SALT || isOwnVisit(request.headers.get('cookie'))) return done;
    const host = env.SITE_HOST ?? 'ritchot.me';
    if (url.hostname !== host) return done;
    // Only the site's own pages report; a cross-site post is a forgery.
    // Chrome and Firefox always send Sec-Fetch-Site; Safari before 16.4 does not.
    const ua = request.headers.get('user-agent');
    const site = request.headers.get('sec-fetch-site');
    const origin = request.headers.get('origin');
    if (site ? site !== 'same-origin' : /Chrome\/|Firefox\//.test(ua ?? '')) return done;
    if (origin && origin !== url.origin) return done;
    if (Number(request.headers.get('content-length') ?? 0) > HIT_MAX_BODY) return done;
    const cf = request.cf as { country?: unknown; asOrganization?: unknown } | undefined;
    const now = new Date();
    if (isBot(ua, request.headers.get('sec-ch-ua')) || isHosting(cf?.asOrganization) || isStaleChrome(ua ?? '', now)) return done;
    // Per-reader limit, keyed as /api/subscribe keys its own. Without the
    // binding every report goes on; a refusal or a limiter error is a
    // rejected report, so the body is never read and the assets never asked.
    // The visitor hash still takes CF-Connecting-IP as sent.
    const ip = request.headers.get('cf-connecting-ip') ?? '';
    const key = limitKey(readerAddress(request.headers));
    if (env.HIT_LIMIT && !(await env.HIT_LIMIT.limit({ key })).success) return done;
    // A chunked body declares no length, so the read is counted too. A body
    // over the cap, or a stream that fails, is a rejected report.
    const body = await readCapped(request, HIT_MAX_BODY);
    if (!body) return done;
    const report = parseHit(new TextDecoder().decode(body));
    if (!report) return done;
    // Count only real pages: a course path must name a route of the app, whose
    // hash never reaches a server, and a site path must serve HTML from the assets.
    let path: string;
    if (isCoursePath(report.path)) {
      if (!isCourseView(report.path)) return done;
      path = report.path;
    } else {
      // A path with dot segments or a backslash resolves to another path, or
      // another host, than the one sent; only a path that is already its own
      // resolution, and that the assets serve without a redirect, counts, so
      // the stored path is the page that was checked.
      const target = new URL(report.path, url.origin);
      if (target.origin !== url.origin || target.pathname !== report.path) return done;
      if (!(await servesHtml(env.ASSETS, target))) return done;
      path = target.pathname;
    }
    const row: Row = {
      ts: Math.floor(now.valueOf() / 1000),
      day: utcDay(now),
      kind: 'page',
      path: normalizePath(path),
      referrer: referrerHost(report.referrer, host),
      browser: browserOf(ua, request.headers.get('sec-ch-ua')),
      country: typeof cf?.country === 'string' ? cf.country : null,
    };
    // The limit for the whole site comes last, so a rejected report does not
    // use it up. A refusal or a limiter error rejects the report.
    if (env.HIT_ALL_LIMIT && !(await env.HIT_ALL_LIMIT.limit({ key: 'site' })).success) return done;
    ctx.waitUntil(write(env.STATS, env.VISITOR_SALT, row, ip, ua ?? ''));
  } catch {
    // Counting never affects the page.
  }
  return done;
}

/** Whether the assets answer `url` itself with HTML. A redirect is not a
 *  page: the assets send /about, /about/index.html and other aliases to
 *  /about/ with a 307, which a followed fetch would count under the alias. */
async function servesHtml(assets: Fetcher, url: URL): Promise<boolean> {
  const page = await assets.fetch(new Request(url, { redirect: 'manual' }));
  const isHtml = page.status === 200 && /^text\/html\b/i.test(page.headers.get('content-type') ?? '');
  await page.body?.cancel();
  return isHtml;
}

function record(request: Request, response: Response, env: Env): Promise<void> | null {
  if (!env.STATS || !env.VISITOR_SALT || isOwnVisit(request.headers.get('cookie'))) return null;
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  const host = env.SITE_HOST ?? 'ritchot.me';
  // Preview deployments on workers.dev must not write production rows.
  if (url.hostname !== host) return null;
  const kind = isCoursePath(url.pathname) ? classifyCourse(url.pathname) : classify(url.pathname);
  // Page views are counted by /hit, never from the HTML request.
  if (!kind) return null;
  // A 304 to a document means the reader opened the browser's own copy, so it
  // counts like a 200. As HTML it stands for the not-found page, which has a
  // tag of its own. A 304 to a feed is a poll that found nothing new.
  const isHtml = /^text\/html\b/i.test(response.headers.get('content-type') ?? '');
  if (response.status !== 200 && !(kind === 'doc' && response.status === 304 && !isHtml)) return null;
  const ua = request.headers.get('user-agent');
  const cf = request.cf as { country?: unknown; asOrganization?: unknown } | undefined;
  const now = new Date();
  // Feed readers are counted as they come; documents only when the request
  // looks like a reader in a current browser.
  if (kind !== 'feed') {
    if (isBot(ua, request.headers.get('sec-ch-ua')) || !isNavigation(request.headers, ua ?? '') || isHosting(cf?.asOrganization)) return null;
    if (isStaleChrome(ua ?? '', now)) return null;
  }
  if (isPrefetch(request.headers)) return null;

  const row: Row = {
    ts: Math.floor(now.valueOf() / 1000),
    day: utcDay(now),
    kind,
    path: normalizePath(url.pathname),
    referrer: referrerHost(request.headers.get('referer'), host),
    browser: browserOf(ua, request.headers.get('sec-ch-ua')),
    country: typeof cf?.country === 'string' ? cf.country : null,
  };
  const ip = request.headers.get('cf-connecting-ip') ?? '';
  const { STATS, VISITOR_SALT } = env;
  // The per-reader limit that /hit uses, asked in the background, so the file
  // never waits for it. A refusal or a limiter error skips only the count.
  return allows(env.HIT_LIMIT, limitKey(readerAddress(request.headers))).then((ok) =>
    ok ? write(STATS, VISITOR_SALT, row, ip, ua ?? '') : undefined,
  );
}

async function write(db: D1Database, salt: string, row: Row, ip: string, ua: string): Promise<void> {
  try {
    if (!schemaOk) {
      const found = await db.prepare("SELECT value FROM meta WHERE key = 'schema'").first<string>('value');
      if (found !== SCHEMA) {
        console.warn(`stats: schema ${found ?? 'missing'} is not ${SCHEMA}; not recording`);
        return;
      }
      schemaOk = true;
    }
    const visitor = await visitorHash(salt, row.day, ip, ua);
    // A page or a document counts once per visitor, path, and UTC day; the
    // (kind, ts) index keeps the check to today's rows of that kind. The
    // stats cron marks a download with no page view that day as a crawler's,
    // so a marked one does not stand in for a later download. Every feed read
    // is stored.
    const dayStart = Date.parse(`${row.day}T00:00:00Z`) / 1000;
    await db
      .prepare(
        'INSERT INTO views (ts, day, kind, path, visitor, referrer, browser, country) ' +
          "SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE ?3 = 'feed' OR NOT EXISTS (" +
          'SELECT 1 FROM views WHERE kind = ?3 AND ts >= ?9 AND visitor = ?5 AND path = ?4 ' +
          "AND (kind = 'page' OR crawler = 0))",
      )
      .bind(row.ts, row.day, row.kind, row.path, visitor, row.referrer, row.browser, row.country, dayStart)
      .run();
  } catch (err) {
    console.error('stats: write failed', err);
  }
}
