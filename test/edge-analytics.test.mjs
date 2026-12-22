import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  browserOf,
  classify,
  classifyCourse,
  isCoursePath,
  isCourseView,
  isBot,
  isHosting,
  isNavigation,
  isPrefetch,
  isStaleChrome,
  chromeAge,
  normalizePath,
  parseHit,
  referrerHost,
  utcDay,
  visitorHash,
} from '../src/worker/lib.ts';
import { SCHEMA } from '../src/worker/schema.ts';
import worker from '../src/worker/index.ts';

const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0';

test('classify: feeds and documents by path, else nothing', () => {
  assert.equal(classify('/feed.xml'), 'feed');
  assert.equal(classify('/docs/x.pdf'), 'doc');
  assert.equal(classify('/resume.pdf'), 'doc');
  assert.equal(classify('/writing/a-post/'), null);
  assert.equal(classify('/theme.js'), null);
});

test('course paths: its PDFs are documents, and a GET never counts as a page', () => {
  assert.equal(isCoursePath('/courses/ai-literacy'), true);
  assert.equal(isCoursePath('/courses/ai-literacy/reference/r1.pdf'), true);
  assert.equal(isCoursePath('/courses/ai-literacy-old/'), false);
  assert.equal(classifyCourse('/courses/ai-literacy/'), null);
  assert.equal(classifyCourse('/courses/ai-literacy/evaluation/level-4-results.pdf'), 'doc');
  assert.equal(classifyCourse('/courses/ai-literacy/favicon.svg'), null);
  assert.equal(classifyCourse('/courses/ai-literacy/404'), null);
});

test('isCourseView: the landing page and every reader route, nothing else', () => {
  for (const route of [
    '',
    '#/module/1',
    '#/module/4/section/10',
    '#/dashboard',
    '#/thank-you',
    '#/refresher',
    '#/pre-assessment',
    '#/post-assessment',
    '#/needs-analysis',
    '#/needs-analysis/action-map',
    '#/evaluation',
    '#/evaluation/level-4-results',
    '#/build',
    '#/build/quality',
  ]) {
    assert.equal(isCourseView(`/courses/ai-literacy/${route}`), true, route);
  }
  for (const path of [
    '/courses/ai-literacy',
    '/courses/ai-literacy/#/',
    '/courses/ai-literacy/#/module/5',
    '/courses/ai-literacy/#/module/1/section/abc',
    '/courses/ai-literacy/#/build/invented',
    '/courses/ai-literacy/#/print/build/raci',
    '/courses/ai-literacy/#/refresher?day=30',
    '/courses/ai-literacy/reference/r1.pdf',
    '/writing/a-post/#/module/1',
  ]) {
    assert.equal(isCourseView(path), false, path);
  }
});

test('isBot: declared crawlers and libraries yes, real browsers no', () => {
  assert.equal(isBot('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', null), true);
  assert.equal(isBot('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)', null), true);
  assert.equal(isBot('curl/8.7.1', null), true);
  assert.equal(isBot(null, null), true);
  for (const ua of [CHROME, SAFARI, FIREFOX]) assert.equal(isBot(ua, null), false);
});

test('isBot: a user agent over 512 characters is a bot', () => {
  const padded = (n) => `${CHROME} ${'x'.repeat(n - CHROME.length - 1)}`;
  assert.equal(isBot(padded(512), null), false);
  assert.equal(isBot(padded(513), null), true);
  assert.equal(isBot(padded(600), null), true);
  assert.equal(isBot(`Mozilla/5.0 Chrome/${'1'.repeat(100_000)}`, null), true);
});

test('isBot: a spoofed user agent is caught by a headless brand in Sec-CH-UA', () => {
  assert.equal(isBot(CHROME, '"HeadlessChrome";v="140", "Chromium";v="140", "Not=A?Brand";v="24"'), true);
  assert.equal(isBot(CHROME, '"Chromium";v="140", "Not=A?Brand";v="24", "Google Chrome";v="140"'), false);
});

test('browserOf: client hints win, then the user agent', () => {
  assert.equal(browserOf(CHROME, '"Chromium";v="140", "Not=A?Brand";v="24", "Google Chrome";v="140"'), 'Chrome');
  assert.equal(browserOf(CHROME, '"Brave";v="140", "Chromium";v="140", "Not-A.Brand";v="99"'), 'Brave');
  assert.equal(browserOf(CHROME, '"Chromium";v="140", "Not/A)Brand";v="8"'), 'Chromium');
  assert.equal(browserOf(`${CHROME} Edg/140.0.0.0`, null), 'Edge');
  assert.equal(browserOf(SAFARI, null), 'Safari');
  assert.equal(browserOf(FIREFOX, null), 'Firefox');
  assert.equal(browserOf('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) CriOS/140.0 Mobile/15E148 Safari/604.1', null), 'Chrome');
  assert.equal(browserOf(`${CHROME} SamsungBrowser/28.0`, null), 'Samsung Internet');
});

test('referrerHost: own host and subdomains are direct, www is stripped', () => {
  assert.equal(referrerHost(null, 'ritchot.me'), null);
  assert.equal(referrerHost('https://ritchot.me/writing/', 'ritchot.me'), null);
  assert.equal(referrerHost('https://ai-literacy.ritchot.me/', 'ritchot.me'), null);
  assert.equal(referrerHost('https://www.google.com/', 'ritchot.me'), 'google.com');
  assert.equal(referrerHost('android-app://com.google.android.gm', 'ritchot.me'), 'com.google.android.gm');
  assert.equal(referrerHost('not a url', 'ritchot.me'), null);
});

test('visitorHash: stable within a day, rotates across days, 16 hex chars', async () => {
  const a = await visitorHash('s', '2026-09-07', '203.0.113.9', CHROME);
  const b = await visitorHash('s', '2026-09-07', '203.0.113.9', CHROME);
  const c = await visitorHash('s', '2026-09-08', '203.0.113.9', CHROME);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{16}$/);
});

test('isPrefetch: speculative loads by either header, nothing else', () => {
  assert.equal(isPrefetch(new Headers({ 'sec-purpose': 'prefetch' })), true);
  assert.equal(isPrefetch(new Headers({ 'sec-purpose': 'prefetch;anonymous-client-ip' })), true);
  assert.equal(isPrefetch(new Headers({ 'sec-purpose': 'prerender' })), true);
  assert.equal(isPrefetch(new Headers({ purpose: 'prefetch' })), true);
  assert.equal(isPrefetch(new Headers()), false);
});

test('parseHit: a site path and the referrer, else null', () => {
  assert.deepEqual(parseHit('p=%2Fwriting%2Fa-post%2F&r=https%3A%2F%2Fwww.google.com%2F'), {
    path: '/writing/a-post/',
    referrer: 'https://www.google.com/',
  });
  assert.deepEqual(parseHit('p=%2F&r='), { path: '/', referrer: null });
  assert.deepEqual(parseHit('p=%2Fcourses%2Fai-literacy%2F%23%2Fmodule%2F2&r='), {
    path: '/courses/ai-literacy/#/module/2',
    referrer: null,
  });
  for (const bad of ['', 'r=x', 'p=writing', 'p=%2F%2Fevil.example%2F', 'p=%2Fa%3Fb', 'p=%2Fa%23b', 'p=%2Fa%20b', `p=%2F${'a'.repeat(600)}`, 'p=%2Fcourses%2Fai-literacy%2F%23%2Finvented']) {
    assert.equal(parseHit(bad), null, bad);
  }
  assert.equal(parseHit(`p=%2F&r=${'x'.repeat(5000)}`), null);
});

test('isNavigation: a browser opening a page, not a library or a subresource fetch', () => {
  const nav = { 'accept-language': 'en-SG,en;q=0.9', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' };
  assert.equal(isNavigation(new Headers(nav), CHROME), true);
  assert.equal(isNavigation(new Headers(nav), FIREFOX), true);
  // a Chrome or Firefox user agent without Sec-Fetch headers is a script posing as one
  assert.equal(isNavigation(new Headers({ 'accept-language': 'en' }), CHROME), false);
  assert.equal(isNavigation(new Headers({ 'accept-language': 'en' }), FIREFOX), false);
  // Safari before 16.4 sends none
  assert.equal(isNavigation(new Headers({ 'accept-language': 'en' }), SAFARI), true);
  assert.equal(isNavigation(new Headers({ ...nav, 'accept-language': '' }), CHROME), false);
  assert.equal(isNavigation(new Headers({ 'sec-fetch-dest': 'document' }), CHROME), false);
  assert.equal(isNavigation(new Headers({ ...nav, 'sec-fetch-dest': 'empty' }), CHROME), false);
});

test('isHosting: cloud and hosting networks yes, home, mobile, and relay networks no', () => {
  for (const org of ['Google LLC', 'Amazon Technologies Inc.', 'Hetzner Online GmbH', 'Huawei-Cloud-SG', 'Huawei Public Cloud Service (Huawei Software Technologies Ltd.Co)', 'HostPapa', 'Meta Platforms Ireland Limited', 'Microsoft Corporation', 'DigitalOcean, LLC']) {
    assert.equal(isHosting(org), true, org);
  }
  for (const org of ['M1 Ltd', 'Via Fibra Internet Banda Larga EIRELI', 'Google Fiber Inc.', 'Cloudflare, Inc.', 'Akamai Technologies, Inc.', 'Comcast Cable Communications, LLC']) {
    assert.equal(isHosting(org), false, org);
  }
  assert.equal(isHosting(undefined), false);
  assert.equal(isHosting(42), false);
});

test('chromeAge: anchored at Chrome 153, 14 days per release after it and 28 before', () => {
  const on = (day) => new Date(`${day}T00:00:00Z`);
  assert.equal(chromeAge(153, on('2026-09-08')), 0);
  assert.equal(chromeAge(155, on('2026-10-06')), 0);
  assert.equal(chromeAge(155, on('2026-10-09')), 3);
  assert.equal(chromeAge(151, on('2026-09-08')), 56);
});

test('isStaleChrome: every version passes for ten months after its release, and none for a year', () => {
  // stable dates from Chrome's schedule, on both sides of 153 and of the year-end pauses
  const released = { 143: '2025-12-02', 144: '2026-01-13', 146: '2026-03-10', 152: '2026-08-25', 153: '2026-09-08', 159: '2026-12-08', 160: '2027-01-05', 172: '2027-06-22' };
  for (const [major, day] of Object.entries(released)) {
    const stale = (days) => isStaleChrome(CHROME.replace('/140.', `/${major}.`), new Date(Date.parse(day) + days * 86400000));
    assert.deepEqual([0, 306, 365].map(stale), [false, false, true], `Chrome ${major}`);
  }
});

test('isStaleChrome: an old pinned Chrome yes; current Chrome and lagging Chromium browsers no', () => {
  const at = new Date('2026-10-09T00:00:00Z');
  const chrome = (v, tail = 'Safari/537.36') =>
    `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v}.0.0.0 ${tail}`;
  assert.equal(isStaleChrome(chrome(133), at), true);
  assert.equal(isStaleChrome(chrome(142), at), true);
  assert.equal(isStaleChrome(chrome(143), at), false);
  assert.equal(isStaleChrome(chrome(152), at), false);
  assert.equal(isStaleChrome(chrome(133, 'Mobile Safari/537.36'), at), true);
  // Edge and Opera name themselves after Safari/537.36; Samsung Internet and WebView trail Chrome
  assert.equal(isStaleChrome(chrome(133, 'Safari/537.36 Edg/133.0.0.0'), at), false);
  assert.equal(isStaleChrome(chrome(133, 'Safari/537.36 OPR/118.0.0.0'), at), false);
  assert.equal(isStaleChrome(`Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`, at), false);
  assert.equal(isStaleChrome(`Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36`, at), false);
  assert.equal(isStaleChrome(FIREFOX, at), false);
  assert.equal(isStaleChrome(SAFARI, at), false);
});

test('isStaleChrome: real user agents answer as the unbounded pattern did, and a long version costs linear time', () => {
  const before = (ua, now) => {
    const m = /Chrome\/(\d+)[\d.]* (?:Mobile )?Safari\/537\.36$/.exec(ua);
    if (!m || /SamsungBrowser|UCBrowser|QQBrowser|MiuiBrowser|HuaweiBrowser|YaBrowser|; wv\)/.test(ua)) return false;
    return chromeAge(Number(m[1]), now) > 330;
  };
  const at = new Date('2026-10-09T00:00:00Z');
  const WEBKIT = 'AppleWebKit/537.36 (KHTML, like Gecko)';
  const real = [
    (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/${v}.0.0.0 Safari/537.36`,
    (v) => `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${WEBKIT} Chrome/${v}.0.0.0 Safari/537.36`,
    (v) => `Mozilla/5.0 (Linux; Android 10; K) ${WEBKIT} Chrome/${v}.0.6778.135 Mobile Safari/537.36`,
    (v) => `Mozilla/5.0 (Linux; Android 14; SM-X710) ${WEBKIT} Chrome/${v}.0.6422.165 Safari/537.36`,
    (v) => `Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) ${WEBKIT} Version/4.0 Chrome/${v}.0.6778.135 Mobile Safari/537.36`,
    (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/${v}.0.0.0 Safari/537.36 Edg/${v}.0.0.0`,
    (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/${v}.0.0.0 Safari/537.36 OPR/118.0.0.0`,
    (v) => `Mozilla/5.0 (Linux; Android 14; SM-S921B) ${WEBKIT} SamsungBrowser/27.0 Chrome/${v}.0.0.0 Mobile Safari/537.36`,
    (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/${v}.0.0.0 YaBrowser/24.12.0.0 Safari/537.36`,
    (v) => `Mozilla/5.0 (Linux; U; Android 13; en-US; V2111) ${WEBKIT} Version/4.0 Chrome/${v}.0.6312.80 UCBrowser/13.6.0.1315 Mobile Safari/537.36`,
    (v) => `Mozilla/5.0 (X11; Linux x86_64) ${WEBKIT} HeadlessChrome/${v}.0.0.0 Safari/537.36`,
  ];
  for (const ua of real.flatMap((f) => [100, 133, 142, 143, 152].map(f))) {
    assert.equal(isStaleChrome(ua, at), before(ua, at), ua);
  }
  const start = performance.now();
  assert.equal(isStaleChrome(`Mozilla/5.0 Chrome/${'1'.repeat(100_000)}`, at), false);
  assert.ok(performance.now() - start < 1000);
});

test('browserOf: user-agent fallbacks and the client-hint edge cases', () => {
  assert.equal(browserOf(null, null), 'Other');
  assert.equal(browserOf(`${CHROME} OPR/120.0.0.0`, null), 'Opera');
  assert.equal(browserOf(`${CHROME} EdgA/140.0.0.0`, null), 'Edge');
  const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  assert.equal(browserOf(`${IOS} FxiOS/143.0 Mobile/15E148 Safari/605.1.15`, null), 'Firefox');
  assert.equal(browserOf(`${IOS} Mobile/15E148 DuckDuckGo/7 Safari/605.1.15`, null), 'DuckDuckGo');
  assert.equal(browserOf('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Safari/605.1.15', null), 'Other');
  // a hint naming only the placeholder brand falls through to the user agent
  assert.equal(browserOf(FIREFOX, '"Not=A?Brand";v="24"'), 'Firefox');
  assert.equal(browserOf(CHROME, '"Vivaldi";v="7", "Chromium";v="140"'), 'Vivaldi');
  assert.equal(browserOf(CHROME, `"${'A'.repeat(40)}";v="1"`).length, 32);
});

test('referrerHost: lowercases, drops the port, caps the host at 253 characters', () => {
  assert.equal(referrerHost('https://News.Ycombinator.com:8443/item?id=1', 'ritchot.me'), 'news.ycombinator.com');
  assert.equal(referrerHost(`https://${'a.'.repeat(150)}com/`, 'ritchot.me').length, 253);
});

test('normalizePath caps at 512 characters; utcDay is the UTC calendar day', () => {
  assert.equal(normalizePath(`/${'x'.repeat(600)}`).length, 512);
  assert.equal(normalizePath('/writing/a/'), '/writing/a/');
  assert.equal(utcDay(new Date('2026-09-07T23:59:59.999Z')), '2026-09-07');
});

const SITE = 'https://ritchot.me';
const PREVIEW = 'https://ritchot-website.example.workers.dev';
/** What a browser sends when a reader opens a page or a document. */
const READER = { 'user-agent': FIREFOX, 'accept-language': 'en', 'sec-fetch-dest': 'document' };

/** Paths the assets answer with a 307 to the page, as their trailing-slash
 *  handling does. */
const ALIASES = { '/about': '/about/', '/about/index.html': '/about/', '/about//': '/about/', '/%61bout/': '/about/' };

/** The collector's bindings as stand-ins: the assets serve HTML at the given
 *  paths, redirect the aliases and 404 elsewhere, and STATS keeps the
 *  arguments of every insert. `extra` adds bindings, and `handler` is the
 *  copy of the Worker that answers. */
function collector(pages = ['/about/'], extra = {}, handler = worker) {
  const fetched = [];
  const inserts = [];
  const jobs = [];
  const answer = (path) =>
    pages.includes(path)
      ? new Response('<p>page</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
      : ALIASES[path]
        ? new Response(null, { status: 307, headers: { location: ALIASES[path] } })
        : new Response('Not found', { status: 404 });
  const env = {
    ASSETS: {
      async fetch(req) {
        fetched.push(req.url);
        const res = answer(new URL(req.url).pathname);
        // As the real binding does, a request left to follow redirects gets
        // the page the 307 names.
        return res.status === 307 && req.redirect === 'follow' ? answer(res.headers.get('location')) : res;
      },
    },
    STATS: { prepare: () => ({ first: async () => SCHEMA, bind: (...args) => ({ run: async () => inserts.push(args) }) }) },
    VISITOR_SALT: 'salt',
    ...extra,
  };
  const ctx = { waitUntil: (job) => jobs.push(job), passThroughOnException() {} };
  const send = async (req) => {
    const res = await handler.fetch(req, env, ctx);
    await Promise.all(jobs);
    return res;
  };
  return { env, send, fetched, inserts, stored: () => inserts.map((args) => args[3]) };
}

function beacon(path, headers = {}, body = new URLSearchParams({ p: path, r: '' }), site = SITE) {
  return new Request(`${site}/hit`, {
    method: 'POST',
    headers: { 'user-agent': FIREFOX, 'sec-fetch-site': 'same-origin', origin: site, ...headers },
    body,
    duplex: 'half',
  });
}

const get = (path, headers = {}, site = SITE) => new Request(`${site}${path}`, { headers: { ...READER, ...headers } });

/** The request as it arrives from a network, which only Cloudflare names. */
const from = (asOrganization, req) => Object.defineProperty(req, 'cf', { value: { asOrganization } });

test('/hit: a report from elsewhere, a bot, a hosting network, or an old Chrome is not counted', async () => {
  const c = collector();
  for (const [name, report] of [
    ['cross-site', beacon('/about/', { 'sec-fetch-site': 'cross-site' })],
    ['Firefox without Sec-Fetch-Site', beacon('/about/', { 'sec-fetch-site': '' })],
    ['foreign Origin', beacon('/about/', { origin: 'https://evil.example' })],
    ['preview host', beacon('/about/', {}, undefined, PREVIEW)],
    ['bot', beacon('/about/', { 'user-agent': 'curl/8.7.1 (scripted check)' })],
    ['hosting network', from('Amazon Technologies Inc.', beacon('/about/'))],
    ['old Chrome', beacon('/about/', { 'user-agent': CHROME })],
  ]) {
    assert.equal((await c.send(report)).status, 204, name);
    assert.deepEqual(c.stored(), [], name);
  }
  // a reader's report, from Safari before 16.4 and from a current Chrome
  await c.send(beacon('/about/', { 'user-agent': SAFARI, 'sec-fetch-site': '' }));
  await c.send(from('M1 Ltd', beacon('/about/', { 'user-agent': CHROME.replace('/140.', '/999.') })));
  assert.deepEqual(c.stored(), ['/about/', '/about/']);
});

test('a feed or a document is not counted on a preview host or a prefetch, nor a document for a bot, a script, a hosting network, or an old Chrome', async () => {
  const c = collector(['/feed.xml', '/resume.pdf']);
  for (const [name, req] of [
    ['feed, preview host', get('/feed.xml', {}, PREVIEW)],
    ['feed, prefetch', get('/feed.xml', { 'sec-purpose': 'prefetch' })],
    ['document, preview host', get('/resume.pdf', {}, PREVIEW)],
    ['document, prefetch', get('/resume.pdf', { 'sec-purpose': 'prefetch' })],
    ['document, bot', get('/resume.pdf', { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' })],
    ['document, not opened as a page', get('/resume.pdf', { 'sec-fetch-dest': 'empty' })],
    ['document, hosting network', from('Amazon Technologies Inc.', get('/resume.pdf'))],
    ['document, old Chrome', get('/resume.pdf', { 'user-agent': CHROME })],
  ]) {
    assert.equal((await c.send(req)).status, 200, name);
    assert.deepEqual(c.stored(), [], name);
  }
  // a feed reader is counted as it comes, from a hosting network too
  await c.send(from('Amazon Technologies Inc.', get('/feed.xml', { 'user-agent': 'Feedbin feed-id:1 - 2 subscribers', 'sec-fetch-dest': '' })));
  await c.send(from('M1 Ltd', get('/resume.pdf')));
  assert.deepEqual(c.stored(), ['/feed.xml', '/resume.pdf']);
});

test('/hit: a site path counts only when it is its own resolution on the site origin', async () => {
  const c = collector();
  for (const path of ['/X/../about/', '/./about/', '/\\evil.example/about/', '/x/%2e%2e/about/', '/\\[bad/']) {
    assert.equal((await c.send(beacon(path))).status, 204, path);
  }
  assert.deepEqual(c.fetched, []);
  assert.deepEqual(c.stored(), []);
  assert.equal((await c.send(beacon('/about/'))).status, 204);
  assert.deepEqual(c.fetched, [`${SITE}/about/`]);
  assert.deepEqual(c.stored(), ['/about/']);
  // a path the assets do not serve as HTML is not counted
  await c.send(beacon('/missing/'));
  assert.deepEqual(c.stored(), ['/about/']);
});

test('a page view, a feed read and a download that carry the own-visit cookie are served and not counted', async () => {
  const c = collector(['/about/', '/feed.xml', '/resume.pdf']);
  const visit = async (headers) => {
    assert.equal((await c.send(beacon('/about/', headers))).status, 204);
    for (const path of ['/feed.xml', '/resume.pdf']) assert.equal((await c.send(get(path, headers))).status, 200, path);
  };
  await visit({ cookie: 'a=b; own_visit=1' });
  assert.deepEqual(c.stored(), []);
  await visit({ cookie: 'a=b; own_visit=0' });
  assert.deepEqual(c.stored().sort(), ['/about/', '/feed.xml', '/resume.pdf']);
});

test('/hit: a path the assets redirect is not counted, though the page it names is', async () => {
  const c = collector();
  const aliases = Object.keys(ALIASES);
  for (const path of aliases) await c.send(beacon(path));
  // each alias is its own resolution, so only the assets check turns it away
  assert.deepEqual(c.fetched, aliases.map((path) => `${SITE}${path}`));
  assert.deepEqual(c.stored(), []);
  await c.send(beacon('/about/'));
  assert.deepEqual(c.stored(), ['/about/']);
});

test('/hit: a course view is stored as sent, hash included, without an assets fetch', async () => {
  const c = collector();
  await c.send(beacon('/courses/ai-literacy/#/module/2'));
  await c.send(beacon('/courses/ai-literacy/../about/'));
  assert.deepEqual(c.fetched, []);
  assert.deepEqual(c.stored(), ['/courses/ai-literacy/#/module/2']);
});

test('/hit: a body without a declared length is read no further than 4,096 bytes', async () => {
  const c = collector();
  let pulled = 0;
  let cancelled = false;
  const endless = new ReadableStream({
    pull(ctl) {
      pulled += 1000;
      ctl.enqueue(new TextEncoder().encode('x'.repeat(1000)));
    },
    cancel() {
      cancelled = true;
    },
  });
  const req = beacon('/about/', {}, endless);
  assert.equal(req.headers.get('content-length'), null);
  const res = await c.send(req);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.ok(cancelled);
  assert.ok(pulled <= 6000, `${pulled} bytes pulled`);
  assert.equal(req.body.locked, false);
  // a stream that fails partway is rejected the same way
  const failing = new ReadableStream({
    pull(ctl) {
      ctl.error(new Error('connection reset'));
    },
  });
  assert.equal((await c.send(beacon('/about/', {}, failing))).status, 204);
  assert.deepEqual(c.fetched, []);
  assert.deepEqual(c.stored(), []);
  // a report that fits, sent as a stream, counts
  const bytes = new TextEncoder().encode('p=%2Fabout%2F&r=');
  const fits = new ReadableStream({
    start(ctl) {
      ctl.enqueue(bytes);
      ctl.close();
    },
  });
  await c.send(beacon('/about/', {}, fits));
  assert.deepEqual(c.stored(), ['/about/']);
});

/** A rate-limit binding that answers every call alike and keeps the keys. */
function limiter(success) {
  const keys = [];
  return {
    keys,
    async limit({ key }) {
      keys.push(key);
      if (success instanceof Error) throw success;
      return { success };
    },
  };
}

test('/hit: the per-reader limit runs after the header checks, keyed by limitKey, before the body read', async () => {
  const refused = limiter(false);
  const c = collector(['/about/'], { HIT_LIMIT: refused });
  const req = beacon('/about/', { 'cf-connecting-ip': '2001:db8:1:2::9' });
  const res = await c.send(req);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(refused.keys, ['2001:db8:1:2::/64']);
  assert.equal(req.bodyUsed, false);
  // a declared bot is turned away before the limiter is asked
  await c.send(beacon('/about/', { 'user-agent': 'curl/8.7.1' }));
  assert.equal(refused.keys.length, 1);
  // a limiter error is a rejected report too
  const broken = collector(['/about/'], { HIT_LIMIT: limiter(new Error('binding failed')) });
  await broken.send(beacon('/about/'));
  for (const run of [c, broken]) {
    assert.deepEqual(run.fetched, []);
    assert.deepEqual(run.stored(), []);
  }
  const allowed = limiter(true);
  const ok = collector(['/about/'], { HIT_LIMIT: allowed });
  await ok.send(beacon('/about/', { 'cf-connecting-ip': '203.0.113.9' }));
  assert.deepEqual(allowed.keys, ['203.0.113.9']);
  assert.deepEqual(ok.stored(), ['/about/']);
});

test('/hit: the limiter reads CF-Connecting-IPv6 only beside a pseudo IPv4 address, as /api/subscribe does', async () => {
  const send = async (headers) => {
    const lim = limiter(true);
    const c = collector(['/about/'], { HIT_LIMIT: lim });
    await c.send(beacon('/about/', headers));
    return { key: lim.keys[0], c };
  };
  // a Class E stand-in keys on the real IPv6 address beside it
  const pseudo = await send({ 'cf-connecting-ip': '240.16.0.1', 'cf-connecting-ipv6': '2001:db8:1:2::9' });
  assert.equal(pseudo.key, '2001:db8:1:2::/64');
  // the visitor hash still takes CF-Connecting-IP
  const [row] = pseudo.c.inserts;
  assert.equal(row[4], await visitorHash('salt', row[1], '240.16.0.1', FIREFOX));
  // ordinary requests key as before
  assert.equal((await send({ 'cf-connecting-ip': '203.0.113.9' })).key, '203.0.113.9');
  assert.equal((await send({ 'cf-connecting-ip': '2001:db8:1:2::9' })).key, '2001:db8:1:2::/64');
  assert.equal((await send({})).key, 'unknown');
  // CF-Connecting-IPv6 beside an ordinary IPv4 address is a forgery and is ignored
  assert.equal((await send({ 'cf-connecting-ip': '203.0.113.9', 'cf-connecting-ipv6': '2001:db8::1' })).key, '203.0.113.9');
});

test('/hit: the site-wide limit is asked last, on one key for every reader; a refusal or an error is not counted', async () => {
  for (const [success, stored] of [[true, ['/about/', '/about/']], [false, []], [new Error('binding failed'), []]]) {
    const all = limiter(success);
    const c = collector(['/about/'], { HIT_LIMIT: limiter(true), HIT_ALL_LIMIT: all });
    for (const ip of ['203.0.113.9', '2001:db8:1:2::9']) assert.equal((await c.send(beacon('/about/', { 'cf-connecting-ip': ip }))).status, 204);
    assert.equal(all.keys.length, 2);
    assert.equal(new Set(all.keys).size, 1);
    assert.deepEqual(c.stored(), stored);
    // a report rejected for another reason does not use it up
    await c.send(beacon('/missing/'));
    await c.send(beacon('/about/', { 'user-agent': 'curl/8.7.1' }));
    c.env.HIT_LIMIT = limiter(false);
    await c.send(beacon('/about/'));
    assert.equal(all.keys.length, 2);
  }
});

test('a feed read and a download ask the per-reader limit; over it they are served and not counted', async () => {
  const paths = ['/feed.xml', '/resume.pdf'];
  for (const [success, stored] of [[true, paths], [false, []], [new Error('binding failed'), []]]) {
    const lim = limiter(success);
    const c = collector(['/about/', ...paths], { HIT_LIMIT: lim });
    for (const path of paths) assert.equal((await c.send(get(path, { 'cf-connecting-ip': '2001:db8:1:2::9' }))).status, 200, path);
    assert.deepEqual(lim.keys, Array(2).fill('2001:db8:1:2::/64'));
    assert.deepEqual(c.stored(), stored);
    // a request that is not counted does not ask
    await c.send(get('/about/'));
    await c.send(get('/resume.pdf', { 'user-agent': 'curl/8.7.1' }));
    assert.equal(lim.keys.length, 2);
  }
  // the file never waits for the limiter
  const stuck = collector(paths, { HIT_LIMIT: { limit: () => new Promise(() => {}) } });
  assert.equal((await worker.fetch(get('/resume.pdf'), stuck.env, { waitUntil() {} })).status, 200);
});

test('a document opened from the browser\'s own copy counts; a feed poll that found nothing new does not', async () => {
  const reply = (status) => ({ fetch: async () => new Response(null, { status }) });
  const c = collector([], { ASSETS: reply(304), COURSE: reply(304) });
  for (const path of ['/resume.pdf', '/courses/ai-literacy/reference/r1.pdf', '/feed.xml', '/about/']) {
    assert.equal((await c.send(get(path, { 'if-none-match': '"a"' }))).status, 304, path);
  }
  assert.deepEqual(c.stored(), ['/resume.pdf', '/courses/ai-literacy/reference/r1.pdf']);
  const missing = collector([]);
  for (const path of ['/docs/gone.pdf', '/feed.xml']) assert.equal((await missing.send(get(path))).status, 404, path);
  assert.deepEqual(missing.stored(), []);
  // sent again with the not-found page's own tag, a missing document answers 304 as HTML
  const html = { fetch: async () => new Response(null, { status: 304, headers: { 'content-type': 'text/html' } }) };
  const again = collector([], { ASSETS: html, COURSE: html });
  for (const path of ['/docs/gone.pdf', '/courses/ai-literacy/gone.pdf']) {
    assert.equal((await again.send(get(path, { 'if-none-match': '"a"' }))).status, 304, path);
  }
  assert.deepEqual(again.stored(), []);
});

test('views table: a page and a document count once per visitor, path, and UTC day, a feed read every time', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T10:00:00Z') });
  const db = new DatabaseSync(':memory:');
  const migrations = new URL('../stats/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).sort()) db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  const STATS = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return { first: async (column) => stmt.get()?.[column] ?? null, bind: (...args) => ({ run: async () => stmt.run(...args) }) };
    },
  };
  const c = collector(['/', '/about/', '/feed.xml', '/resume.pdf', '/docs/a.pdf'], { STATS });
  const visit = async (ip) => {
    for (const path of ['/', '/about/']) await c.send(beacon(path, { 'cf-connecting-ip': ip }));
    for (const path of ['/feed.xml', '/resume.pdf', '/docs/a.pdf']) await c.send(get(path, { 'cf-connecting-ip': ip }));
  };
  const counts = () => Object.fromEntries(db.prepare('SELECT kind, COUNT(*) AS n FROM views GROUP BY kind').all().map((r) => [r.kind, r.n]));
  await visit('203.0.113.9');
  assert.deepEqual(counts(), { page: 2, doc: 2, feed: 1 });
  await visit('203.0.113.9');
  assert.deepEqual(counts(), { page: 2, doc: 2, feed: 2 });
  await visit('203.0.113.10');
  assert.deepEqual(counts(), { page: 4, doc: 4, feed: 3 });
  t.mock.timers.setTime(Date.parse('2026-12-22T00:00:01Z'));
  await visit('203.0.113.9');
  assert.deepEqual(counts(), { page: 6, doc: 6, feed: 4 });
  // a download the stats cron marked does not stand in for a later one
  db.exec('UPDATE views SET crawler = 1');
  await visit('203.0.113.9');
  assert.deepEqual(counts(), { page: 6, doc: 8, feed: 5 });
});

test('a schema mismatch stops recording only until the migration is in', async () => {
  // the query string loads a copy of the Worker that has not read the schema row yet
  const { default: fresh } = await import('../src/worker/index.ts?schema-unread');
  const c = collector(['/about/'], {}, fresh);
  const { prepare } = c.env.STATS;
  let schema = '1';
  let reads = 0;
  c.env.STATS.prepare = () => ({ ...prepare(), first: async () => (reads++, schema) });
  const warnings = [];
  const { warn } = console;
  console.warn = (line) => warnings.push(line);
  try {
    assert.equal((await c.send(beacon('/about/'))).status, 204);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(c.stored(), []);
  assert.deepEqual(warnings, [`stats: schema 1 is not ${SCHEMA}; not recording`]);
  schema = SCHEMA;
  await c.send(beacon('/about/'));
  assert.deepEqual(c.stored(), ['/about/']);
  // a match is kept, so later views do not read the row again
  await c.send(beacon('/about/'));
  assert.equal(reads, 2);
});
