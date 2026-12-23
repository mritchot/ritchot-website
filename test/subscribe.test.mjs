import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { handleSubscribe as handle, isSameOrigin, isValidEmail, limitKey } from '../src/worker/subscribe.ts';
import worker from '../src/worker/index.ts';

const ORIGIN = 'https://ritchot.me';
const ENDPOINT = `${ORIGIN}/api/subscribe`;
// A distinctive address, so the console test can look for it in any output.
const ADDRESS = 'canary.reader+q7@example.org';
const IP = '203.0.113.9';
const ENV = { BUTTONDOWN_API_KEY: 'test-key' };
const SAME = { origin: ORIGIN, 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': IP };

function form(fields) {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

function post({ email = ADDRESS, headers = SAME, body } = {}) {
  return new Request(ENDPOINT, { method: 'POST', headers, body: body ?? form({ email, embed: '1' }) });
}

/** Calls the endpoint; `jobs` collects what it leaves to the background. */
const handleSubscribe = (request, env, deps, jobs = []) => handle(request, env, { waitUntil: (job) => jobs.push(job) }, deps);

// The Worker remembers a refusal at the daily cap until the next creation or
// midnight UTC, so every test starts after a creation.
beforeEach(() => handleSubscribe(post(), ENV, buttondown().deps));

/** A stand-in for Buttondown that answers every call the same way and keeps
 *  what it was sent. */
function buttondown(status = 201, body = { id: 'sub_1' }) {
  const calls = [];
  return {
    calls,
    deps: {
      async fetch(url, init) {
        calls.push({ url, init });
        if (status instanceof Error) throw status;
        const text = typeof body === 'string' ? body : JSON.stringify(body);
        return new Response(text, { status, headers: { 'content-type': 'application/json' } });
      },
    },
  };
}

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

async function answer(res) {
  return { status: res.status, ...(await res.json()) };
}

test('method: anything but POST answers 405 with Allow: POST and the JSON headers', async () => {
  for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
    const bd = buttondown();
    const res = await handleSubscribe(new Request(ENDPOINT, { method, headers: SAME }), ENV, bd.deps);
    assert.deepEqual(await answer(res), { status: 405, result: 'fallback' }, method);
    assert.equal(res.headers.get('allow'), 'POST');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex');
    assert.equal(res.headers.get('content-type'), 'application/json');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(bd.calls.length, 0);
  }
});

test('host: any hostname but the site\'s answers 404 fallback without calling Buttondown', async () => {
  const preview = 'https://ritchot-website.example.workers.dev';
  const cases = [
    [new Request(`${preview}/api/subscribe`, { method: 'POST', headers: { ...SAME, origin: preview }, body: form({ email: ADDRESS }) }), ENV],
    [post(), { ...ENV, SITE_HOST: 'staging.ritchot.me' }],
  ];
  for (const [req, env] of cases) {
    const bd = buttondown();
    assert.deepEqual(await answer(await handleSubscribe(req, env, bd.deps)), { status: 404, result: 'fallback' });
    assert.equal(bd.calls.length, 0);
  }
  // SITE_HOST set to the request's own host lets it through.
  const bd = buttondown();
  assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SITE_HOST: 'ritchot.me' }, bd.deps)), { status: 200, result: 'ok' });
  assert.equal(bd.calls.length, 1);
});

test('origin: a missing or foreign Origin, or a cross-site Sec-Fetch-Site, answers 403 fallback', async () => {
  const cases = [
    { 'cf-connecting-ip': IP },
    { ...SAME, origin: 'https://evil.example' },
    { ...SAME, origin: 'null' },
    { ...SAME, origin: 'http://ritchot.me' },
    { ...SAME, origin: 'https://ritchot.me.evil.example' },
    { ...SAME, 'sec-fetch-site': 'cross-site' },
    { ...SAME, 'sec-fetch-site': 'same-site' },
    { ...SAME, 'sec-fetch-site': 'none' },
  ];
  for (const headers of cases) {
    const bd = buttondown();
    const res = await handleSubscribe(post({ headers }), ENV, bd.deps);
    assert.deepEqual(await answer(res), { status: 403, result: 'fallback' }, JSON.stringify(headers));
    assert.equal(bd.calls.length, 0);
  }
  // Safari before 16.4 sends no Sec-Fetch-Site; the Origin check alone decides.
  const { 'sec-fetch-site': _, ...safari } = SAME;
  assert.equal(isSameOrigin(post({ headers: safari })), true);
  assert.deepEqual(await answer(await handleSubscribe(post({ headers: safari }), ENV, buttondown().deps)), { status: 200, result: 'ok' });
});

test('missing key: answers 503 fallback and never calls Buttondown', async () => {
  const bd = buttondown();
  assert.deepEqual(await answer(await handleSubscribe(post(), {}, bd.deps)), { status: 503, result: 'fallback' });
  assert.deepEqual(await answer(await handleSubscribe(post(), { BUTTONDOWN_API_KEY: '' }, bd.deps)), { status: 503, result: 'fallback' });
  assert.equal(bd.calls.length, 0);
});

test('limiter: a refusal sends the reader to Buttondown\'s page, keyed by the reader IP, before Buttondown', async () => {
  const bd = buttondown();
  const lim = limiter(false);
  assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SUBSCRIBE_LIMIT: lim }, bd.deps)), { status: 503, result: 'fallback' });
  assert.deepEqual(lim.keys, [IP]);
  assert.equal(bd.calls.length, 0);
});

test('limiter: allowed passes through, a missing binding allows, an error falls back', async () => {
  const ok = limiter(true);
  assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SUBSCRIBE_LIMIT: ok }, buttondown().deps)), { status: 200, result: 'ok' });
  assert.deepEqual(await answer(await handleSubscribe(post(), ENV, buttondown().deps)), { status: 200, result: 'ok' });
  const broken = limiter(new Error('binding failed'));
  const bd = buttondown();
  assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SUBSCRIBE_LIMIT: broken }, bd.deps)), { status: 503, result: 'fallback' });
  assert.equal(bd.calls.length, 0);
  // Without CF-Connecting-IP every such request shares one bucket.
  const shared = limiter(true);
  await handleSubscribe(post({ headers: { origin: ORIGIN } }), { ...ENV, SUBSCRIBE_LIMIT: shared }, buttondown().deps);
  assert.deepEqual(shared.keys, ['unknown']);
});

test('site-wide limiter: one key for every reader, asked after the per-reader limit; a refusal answers 503 fallback', async () => {
  const bd = buttondown();
  const all = limiter(false);
  const env = { ...ENV, SUBSCRIBE_LIMIT: limiter(true), SUBSCRIBE_ALL_LIMIT: all };
  for (const ip of [IP, '198.51.100.7', '2001:db8:1:2::9']) {
    const res = await handleSubscribe(post({ headers: { ...SAME, 'cf-connecting-ip': ip } }), env, bd.deps);
    assert.deepEqual(await answer(res), { status: 503, result: 'fallback' }, ip);
  }
  assert.equal(new Set(all.keys).size, 1);
  assert.equal(all.keys.length, 3);
  assert.equal(bd.calls.length, 0);
  // A per-reader refusal answers first; the site-wide limiter is never asked.
  const unasked = limiter(true);
  const res = await handleSubscribe(post(), { ...ENV, SUBSCRIBE_LIMIT: limiter(false), SUBSCRIBE_ALL_LIMIT: unasked }, bd.deps);
  assert.deepEqual(await answer(res), { status: 503, result: 'fallback' });
  assert.deepEqual(unasked.keys, []);
});

test('site-wide limiter: allowed passes through, a missing binding allows, an error falls back', async () => {
  const ok = limiter(true);
  assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SUBSCRIBE_ALL_LIMIT: ok }, buttondown().deps)), { status: 200, result: 'ok' });
  assert.equal(ok.keys.length, 1);
  assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SUBSCRIBE_LIMIT: limiter(true) }, buttondown().deps)), { status: 200, result: 'ok' });
  const bd = buttondown();
  const broken = { ...ENV, SUBSCRIBE_ALL_LIMIT: limiter(new Error('binding failed')) };
  assert.deepEqual(await answer(await handleSubscribe(post(), broken, bd.deps)), { status: 503, result: 'fallback' });
  assert.equal(bd.calls.length, 0);
});

test('site-wide limiter: never asked for an empty or invalid address, asked once for a valid one', async () => {
  const bd = buttondown();
  const all = limiter(true);
  const env = { ...ENV, SUBSCRIBE_LIMIT: limiter(true), SUBSCRIBE_ALL_LIMIT: all };
  for (const email of ['', '   ', 'ab.co', 'a@b@c.co']) {
    assert.deepEqual(await answer(await handleSubscribe(post({ email }), env, bd.deps)), { status: 400, result: 'invalid' }, email);
  }
  // No email field at all.
  assert.deepEqual(await answer(await handleSubscribe(post({ body: form({ embed: '1' }) }), env, bd.deps)), { status: 400, result: 'invalid' });
  assert.deepEqual(all.keys, []);
  assert.equal(bd.calls.length, 0);
  assert.deepEqual(await answer(await handleSubscribe(post(), env, bd.deps)), { status: 200, result: 'ok' });
  assert.equal(all.keys.length, 1);
  assert.equal(bd.calls.length, 1);
});

test('limiter key: IPv6 shares one key per /64, IPv4 keys on the full address, Buttondown gets the full address', async () => {
  const lim = limiter(true);
  const sent = [];
  const send = async (ip) => {
    const bd = buttondown();
    await handleSubscribe(post({ headers: { ...SAME, 'cf-connecting-ip': ip } }), { ...ENV, SUBSCRIBE_LIMIT: lim }, bd.deps);
    sent.push(JSON.parse(bd.calls[0].init.body).ip_address);
  };
  // One /64 written four ways: compressed, expanded with leading zeros, upper case, trailing ::.
  const sameNet = ['2001:db8:1:2::1', '2001:0db8:0001:0002:ffff:0:0:9', '2001:DB8:1:2::A', '2001:db8:1:2::'];
  for (const ip of sameNet) await send(ip);
  assert.deepEqual(lim.keys, Array(4).fill('2001:db8:1:2::/64'));
  // The neighboring /64 gets its own key.
  await send('2001:db8:1:3::1');
  assert.equal(lim.keys[4], '2001:db8:1:3::/64');
  assert.deepEqual(sent, [...sameNet, '2001:db8:1:3::1']);

  // More /64s, and :: standing for the middle groups.
  for (const [ip, key] of [
    ['2001:db8:2:2::1', '2001:db8:2:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['2001:db8:0:0:5::', '2001:db8:0:0::/64'],
  ]) {
    assert.equal(limitKey(ip), key, ip);
  }
  // IPv4 keeps the whole address; neighbors differ.
  assert.equal(limitKey('203.0.113.9'), '203.0.113.9');
  assert.notEqual(limitKey('203.0.113.9'), limitKey('203.0.113.10'));
  // Embedded IPv4, an all-zero prefix, or text that does not parse: the full address.
  for (const ip of ['::ffff:203.0.113.9', '::ffff:cb00:7109', '::1', '1::2::3', '2001:db8:1:2:3:4:5:6:7', 'fe80::1%en0']) {
    assert.equal(limitKey(ip), ip, ip);
  }
});

test('limiter key: CF-Connecting-IPv6 wins over a pseudo IPv4 in CF-Connecting-IP', async () => {
  const lim = limiter(true);
  const bd = buttondown();
  const headers = { ...SAME, 'cf-connecting-ip': '240.16.0.1', 'cf-connecting-ipv6': '2001:db8:1:2::9' };
  await handleSubscribe(post({ headers }), { ...ENV, SUBSCRIBE_LIMIT: lim }, bd.deps);
  assert.deepEqual(lim.keys, ['2001:db8:1:2::/64']);
  assert.equal(JSON.parse(bd.calls[0].init.body).ip_address, '2001:db8:1:2::9');
});

test('limiter key: CF-Connecting-IPv6 is ignored beside a real IPv4 address', async () => {
  const lim = limiter(true);
  const bd = buttondown();
  const headers = { ...SAME, 'cf-connecting-ip': '203.0.113.9', 'cf-connecting-ipv6': '2001:db8::1' };
  await handleSubscribe(post({ headers }), { ...ENV, SUBSCRIBE_LIMIT: lim }, bd.deps);
  assert.deepEqual(lim.keys, ['203.0.113.9']);
  assert.equal(JSON.parse(bd.calls[0].init.body).ip_address, '203.0.113.9');
});

test('body: over 4 KB answers 413 fallback, by declared length or by counting a stream', async () => {
  const urlencoded = { ...SAME, 'content-type': 'application/x-www-form-urlencoded' };
  const email = encodeURIComponent(ADDRESS);
  const sized = (n) => `email=${email}&pad=${'x'.repeat(n - 'email=&pad='.length - email.length)}`;
  assert.equal(sized(4096).length, 4096);

  let bd = buttondown();
  assert.deepEqual(await answer(await handleSubscribe(post({ headers: urlencoded, body: sized(4096) }), ENV, bd.deps)), { status: 200, result: 'ok' });
  assert.equal(bd.calls.length, 1);

  bd = buttondown();
  assert.deepEqual(await answer(await handleSubscribe(post({ headers: urlencoded, body: sized(4097) }), ENV, bd.deps)), { status: 413, result: 'fallback' });
  assert.deepEqual(await answer(await handleSubscribe(post({ headers: { ...urlencoded, 'content-length': '5000' }, body: 'email=a%40b.co' }), ENV, bd.deps)), { status: 413, result: 'fallback' });
  const bytes = new TextEncoder().encode(sized(6000));
  const stream = new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += 1000) c.enqueue(bytes.slice(i, i + 1000));
      c.close();
    },
  });
  const chunked = new Request(ENDPOINT, { method: 'POST', headers: urlencoded, body: stream, duplex: 'half' });
  assert.equal(chunked.headers.get('content-length'), null);
  assert.deepEqual(await answer(await handleSubscribe(chunked, ENV, bd.deps)), { status: 413, result: 'fallback' });
  assert.equal(chunked.body.locked, false);
  assert.equal(bd.calls.length, 0);
});

test('body: a stream that fails partway answers 400 fallback, releases the reader, and never rejects', async () => {
  const urlencoded = { ...SAME, 'content-type': 'application/x-www-form-urlencoded' };
  // Data first, then the failure on the next read; and a stream that fails at once.
  const failing = [
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('email=a%40b.co'));
      },
      pull(c) {
        c.error(new Error('connection reset'));
      },
    }),
    new ReadableStream({
      start(c) {
        c.error(new Error('connection reset'));
      },
    }),
  ];
  for (const stream of failing) {
    const bd = buttondown();
    const req = new Request(ENDPOINT, { method: 'POST', headers: urlencoded, body: stream, duplex: 'half' });
    const res = await handleSubscribe(req, ENV, bd.deps);
    assert.deepEqual(await answer(res), { status: 400, result: 'fallback' });
    assert.equal(res.headers.get('content-type'), 'application/json');
    assert.equal(req.body.locked, false);
    assert.equal(bd.calls.length, 0);
  }
});

test('isValidEmail: each rule', () => {
  const local = 'a'.repeat(64);
  const long = `${local}@${'b'.repeat(185)}.com`;
  assert.equal(long.length, 254);
  for (const ok of [ADDRESS, 'a@b.co', long, 'x.y+z@sub.example.co.uk']) assert.equal(isValidEmail(ok), true, ok);
  for (const bad of [
    '',
    `${long}m`, // 255 characters
    'ab.co', // no @
    'a@b@c.co', // two @
    '@b.co', // nothing before the @
    'a@bco', // no dot in the domain
    'a@.co', // the dot opens the domain
    'a@b.co.', // the dot closes the domain
    'a@x://b.co', // a slash in the domain
    'a b@c.co', // space
    'a\tb@c.co', // tab
    'a@b.co\n', // newline
    'a b@c.co', // no-break space
    'a\u0000b@c.co', // NUL
    'a\u0007b@c.co', // bell
    'a\u007fb@c.co', // DEL
    'a\u0085b@c.co', // C1 control
  ]) {
    assert.equal(isValidEmail(bad), false, JSON.stringify(bad));
  }
});

test('validation: the field is trimmed, then a failing address answers 400 invalid without a call', async () => {
  const bd = buttondown();
  assert.deepEqual(await answer(await handleSubscribe(post({ email: `  ${ADDRESS}\n` }), ENV, bd.deps)), { status: 200, result: 'ok' });
  assert.equal(JSON.parse(bd.calls[0].init.body).email_address, ADDRESS);

  const none = buttondown();
  for (const email of ['', '   ', 'ab.co', 'a@b@c.co', 'a@bco', 'a b@c.co', `${'a'.repeat(250)}@b.co`]) {
    assert.deepEqual(await answer(await handleSubscribe(post({ email }), ENV, none.deps)), { status: 400, result: 'invalid' }, email);
  }
  // No email field, a file in its place, or a body that is not a form.
  for (const body of [form({ embed: '1' }), form({ email: new Blob([ADDRESS]) }), JSON.stringify({ email: ADDRESS })]) {
    const headers = typeof body === 'string' ? { ...SAME, 'content-type': 'application/json' } : SAME;
    assert.deepEqual(await answer(await handleSubscribe(post({ headers, body }), ENV, none.deps)), { status: 400, result: 'invalid' });
  }
  assert.equal(none.calls.length, 0);
  // A urlencoded body works as well as multipart.
  const enc = buttondown();
  const body = new URLSearchParams({ email: ADDRESS });
  assert.deepEqual(await answer(await handleSubscribe(post({ body }), ENV, enc.deps)), { status: 200, result: 'ok' });
  assert.equal(enc.calls.length, 1);
});

test('Buttondown request: the subscribers endpoint, the token, the address and reader IP, no type', async () => {
  const bd = buttondown();
  await handleSubscribe(post(), ENV, bd.deps);
  assert.equal(bd.calls.length, 1);
  const { url, init } = bd.calls[0];
  assert.equal(url, 'https://api.buttondown.com/v1/subscribers');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.authorization, 'Token test-key');
  assert.equal(init.headers['content-type'], 'application/json');
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(init.signal.aborted, false);
  assert.equal(init.redirect, 'manual');
  // No `type`, so Buttondown's double opt-in applies; only the documented fields.
  assert.deepEqual(JSON.parse(init.body), { email_address: ADDRESS, ip_address: IP });

  const noIp = buttondown();
  await handleSubscribe(post({ headers: { origin: ORIGIN } }), ENV, noIp.deps);
  assert.deepEqual(JSON.parse(noIp.calls[0].init.body), { email_address: ADDRESS });
});

// Buttondown's collision answers: the two codes, and the documented 400
// with a detail and no code (or a null one).
const COLLISIONS = [
  ['already subscribed', 400, { code: 'email_already_exists', detail: 'exists' }],
  ['already a subscriber', 400, { code: 'subscriber_already_exists', detail: 'exists' }],
  ['collision, no code', 400, { detail: 'A subscriber with this email address already exists.' }],
  ['collision, null code', 400, { code: null, detail: 'This subscriber already exists.' }],
  ['suppressed', 400, { code: 'subscriber_suppressed', detail: 'suppressed' }],
  ['already premium', 400, { code: 'subscriber_already_premium', detail: 'premium' }],
];

// Each Buttondown answer and the result the reader gets.
const OUTCOMES = [
  ['created', 201, { id: 'sub_1', email_address: ADDRESS, type: 'unactivated' }, 200, 'ok'],
  ['created, no type', 201, { id: 'sub_1', email_address: ADDRESS }, 200, 'ok'],
  ['created, not JSON', 201, '<html>created</html>', 200, 'ok'],
  ['created regular', 201, { id: 'sub_1', email_address: ADDRESS, type: 'regular' }, 200, 'ok'],
  ['created, address as type', 201, { id: 'sub_1', email_address: ADDRESS, type: ADDRESS }, 200, 'ok'],
  ...COLLISIONS.map(([name, status, body]) => [name, status, body, 200, 'ok']),
  ['daily cap, web address', 400, { detail: 'You already subscribed too many people today. Use https://api.buttondown.com/v1/imports.' }, 503, 'fallback'],
  ['daily cap, no code', 400, { detail: 'Too many subscribers today. Use POST /v1/imports to add them in bulk.' }, 503, 'fallback'],
  ['400, no detail', 400, { metadata: {} }, 503, 'fallback'],
  ['uncoded 400 other reason', 400, { detail: 'Your request could not be processed.' }, 503, 'fallback'],
  ['uncoded 400 does not exist', 400, { detail: 'The domain of this email address does not exist.' }, 503, 'fallback'],
  ['uncoded 400 limit reached', 400, { detail: 'You have already reached the subscriber limit for your plan.' }, 503, 'fallback'],
  ['invalid address', 400, { code: 'email_invalid', detail: 'not valid' }, 400, 'invalid'],
  ['empty address', 400, { code: 'email_empty', detail: 'empty' }, 400, 'invalid'],
  ['pattern mismatch', 422, { code: 'invalid_input', detail: [{ type: 'string_pattern_mismatch', loc: ['body', 'email_address'], msg: 'x' }] }, 400, 'invalid'],
  ['bad ip field', 422, { code: 'invalid_input', detail: [{ type: 'ip', loc: ['body', 'ip_address'], msg: 'x' }] }, 503, 'fallback'],
  ['firewall block', 400, { code: 'subscriber_blocked', detail: 'blocked' }, 503, 'fallback'],
  ['blocked address', 400, { code: 'email_blocked', detail: 'blocked' }, 503, 'fallback'],
  ['spammy ip', 400, { code: 'ip_address_spammy', detail: 'spam' }, 503, 'fallback'],
  ['daily cap', 400, { code: 'rate_limited', detail: 'use imports' }, 503, 'fallback'],
  ['daily cap, code alone', 400, { code: 'rate_limited' }, 503, 'fallback'],
  ['not accepting', 400, { code: 'newsletter_not_accepting_subscribers', detail: 'x' }, 503, 'fallback'],
  ['rate limited', 429, { code: 'rate_limited', detail: 'slow down' }, 503, 'fallback'],
  ['bad key', 401, { detail: 'Invalid token.' }, 503, 'fallback'],
  ['forbidden', 403, { code: 'feature_disabled', detail: 'x' }, 503, 'fallback'],
  ['conflict', 409, '', 503, 'fallback'],
  ['redirect', 302, '', 503, 'fallback'],
  ['not JSON', 400, '<html>bad</html>', 503, 'fallback'],
  ['server error', 500, { detail: 'oops' }, 503, 'fallback'],
  ['bad gateway', 502, '<html>502</html>', 503, 'fallback'],
  ['network error', new TypeError('fetch failed'), null, 503, 'fallback'],
  ['abort', new DOMException('The operation was aborted.', 'AbortError'), null, 503, 'fallback'],
  ['timeout', new DOMException('The operation timed out.', 'TimeoutError'), null, 503, 'fallback'],
];

test('Buttondown answers map to ok, invalid, or fallback', async () => {
  for (const [name, status, body, want, result] of OUTCOMES) {
    const res = await handleSubscribe(post(), ENV, buttondown(status, body).deps);
    assert.deepEqual(await answer(res), { status: want, result }, name);
    assert.equal(res.headers.get('cache-control'), 'no-store', name);
  }
});

/** A stand-in for Buttondown that gives each answer in turn. */
function answers(...list) {
  const calls = [];
  return {
    calls,
    deps: {
      async fetch(url, init) {
        calls.push({ url, init });
        const [status, body] = list[calls.length - 1];
        if (status instanceof Error) throw status;
        return new Response(body === null ? null : JSON.stringify(body), { status });
      },
    },
  };
}
const LEFT = { code: 'subscriber_suppressed', detail: 'x', metadata: { subscriber_type: 'unsubscribed' } };
const ID = 'b047c48b-59ec-4de1-a47d-834c4b9e1832';
const REMEDY = 'X-Buttondown-Collision-Behavior: ';
const LISTED = { code: 'email_already_exists', detail: 'x', metadata: { subscriber_id: ID, remedy_header: `${REMEDY}overwrite` } };
// Buttondown answers "suppressed" once it has deleted the record, and "already
// exists" with another remedy until then.
const LEFT_LISTED = { ...LISTED, metadata: { subscriber_id: ID, remedy_header: `${REMEDY}add` } };

test('an address that left the list rejoins unconfirmed, so Buttondown sends a new confirmation email', async () => {
  for (const refusal of [LEFT, LEFT_LISTED]) {
    const bd = answers([400, refusal], [201, { id: 'sub_1', type: 'unactivated' }]);
    assert.deepEqual(await answer(await handleSubscribe(post(), ENV, bd.deps)), { status: 200, result: 'ok' });
    assert.equal(bd.calls.length, 2);
    const { url, init } = bd.calls[1];
    assert.equal(url, 'https://api.buttondown.com/v1/subscribers');
    assert.equal(init.headers['x-buttondown-collision-behavior'], 'add');
    // Without the type, Buttondown would skip the confirmation email.
    assert.deepEqual(JSON.parse(init.body), { email_address: ADDRESS, ip_address: IP, type: 'unactivated' });
    assert.equal(bd.calls[0].init.headers['x-buttondown-collision-behavior'], undefined);
  }
});

test('an address that bounced, complained, or was blocked is not retried', async () => {
  for (const type of ['undeliverable', 'complained', 'blocked', undefined]) {
    const bd = answers([400, { ...LEFT, metadata: { subscriber_type: type } }]);
    assert.deepEqual(await answer(await handleSubscribe(post(), ENV, bd.deps)), { status: 200, result: 'ok' });
    assert.equal(bd.calls.length, 1);
  }
});

test('an address already on the list gets the confirmation reminder, once an hour', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T10:05:00Z') });
  const ask = async () => {
    const bd = answers([400, LISTED], [200, null]);
    assert.deepEqual(await answer(await handleSubscribe(post(), ENV, bd.deps)), { status: 200, result: 'ok' });
    assert.equal(bd.calls.length, 2);
    assert.equal(bd.calls[1].url, `https://api.buttondown.com/v1/subscribers/${LISTED.metadata.subscriber_id}/send-reminder`);
    assert.equal(bd.calls[1].init.method, 'POST');
    return bd.calls[1].init.headers['x-idempotency-key'];
  };
  const first = await ask();
  assert.ok(first.includes(LISTED.metadata.subscriber_id));
  t.mock.timers.setTime(Date.parse('2026-12-23T10:59:59Z'));
  assert.equal(await ask(), first);
  t.mock.timers.setTime(Date.parse('2026-12-23T11:00:00Z'));
  assert.notEqual(await ask(), first);

  // An id that is not a plain id never reaches the URL.
  const odd = answers([400, { ...LISTED, metadata: { subscriber_id: '../newsletters' } }]);
  assert.equal((await answer(await handleSubscribe(post(), ENV, odd.deps))).result, 'ok');
  assert.equal(odd.calls.length, 1);
});

test('a second call that fails sends the reader to Buttondown\'s page', async () => {
  for (const first of [LEFT, LISTED]) {
    for (const second of [[500, { detail: 'oops' }], [400, { code: 'subscriber_blocked', detail: 'x' }], [new TypeError('fetch failed')]]) {
      const bd = answers([400, first], second);
      assert.deepEqual(await answer(await handleSubscribe(post(), ENV, bd.deps)), { status: 503, result: 'fallback' });
    }
  }
  // Two reminders at once: Buttondown sends the first one.
  const busy = answers([400, LISTED], [409, { code: 'idempotency_key_in_use', detail: 'x' }]);
  assert.equal((await answer(await handleSubscribe(post(), ENV, busy.deps))).result, 'ok');
});

test('a second call still open at the answer time answers "ok", as a new address does', async () => {
  const calls = answers([400, LEFT], [201, { type: 'unactivated' }]);
  const slow = { answerMs: 100, fetch: async (...args) => {
    const res = await calls.deps.fetch(...args);
    if (calls.calls.length === 2) await new Promise((r) => setTimeout(r, 200));
    return res;
  } };
  const jobs = [];
  assert.equal((await answer(await handleSubscribe(post(), ENV, slow, jobs))).result, 'ok');
  assert.equal(await jobs[0], 'ok');
});

test('a collision answers exactly as a new address does, created or refused at the daily cap: status, headers, and body', async () => {
  const ask = async (status, body) => {
    const res = await handleSubscribe(post(), ENV, buttondown(status, body).deps);
    return { status: res.status, headers: [...res.headers], body: await res.text() };
  };
  const created = OUTCOMES[0];
  const caps = OUTCOMES.filter(([name]) => name.startsWith('daily cap'));
  assert.equal(caps.length, 4);
  // Each refusal holds until the creation after it.
  for (const [newAddress, ...answered] of [created, ...caps.flatMap((cap) => [cap, created])]) {
    const want = await ask(...answered);
    for (const [name, status, body] of COLLISIONS) assert.deepEqual(await ask(status, body), want, `${name}, after ${newAddress}`);
  }
  // Buttondown's own rate limit is not the cap, nor is an address or a domain
  // that a detail echoes.
  const want = await ask(...created.slice(1));
  await ask(429, { code: 'rate_limited', detail: 'slow down' });
  await ask(400, { code: 'email_blocked', detail: 'imports@example.org is blocked.' });
  await ask(400, { code: 'email_blocked', detail: 'x://imports@example.org is blocked.' });
  await ask(400, { detail: 'The domain "imports.example" does not exist.' });
  assert.deepEqual(await ask(400, { detail: 'imports@example.org already exists.' }), want);
});

test('daily cap: a refusal counts until midnight UTC', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T23:59:59Z') });
  const ask = async (code) => (await answer(await handleSubscribe(post(), ENV, buttondown(400, { code }).deps))).result;
  await ask('rate_limited');
  assert.equal(await ask('email_already_exists'), 'fallback');
  t.mock.timers.setTime(Date.parse('2026-12-22T00:00:00Z'));
  assert.equal(await ask('email_already_exists'), 'ok');
  // A refusal read after midnight belongs to the day on which the call began.
  t.mock.timers.setTime(Date.parse('2026-12-22T23:59:59Z'));
  const { deps } = buttondown(400, { code: 'rate_limited' });
  const late = async (...args) => {
    t.mock.timers.setTime(Date.parse('2026-12-23T00:00:01Z'));
    return deps.fetch(...args);
  };
  assert.equal((await answer(await handleSubscribe(post(), ENV, { ...deps, fetch: late }))).result, 'fallback');
  assert.equal(await ask('email_already_exists'), 'ok');
});

test('the address never reaches console output or a response body', async () => {
  const lines = [];
  const saved = {};
  for (const m of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
    saved[m] = console[m];
    console[m] = (...args) => lines.push(args.map(String).join(' '));
  }
  const bodies = [];
  try {
    const runs = [
      ...OUTCOMES.map(([, status, body]) => [post(), ENV, buttondown(status, body).deps]),
      [post(), {}, buttondown().deps],
      [post(), { ...ENV, SUBSCRIBE_LIMIT: limiter(false) }, buttondown().deps],
      [post(), { ...ENV, SUBSCRIBE_LIMIT: limiter(new Error(ADDRESS)) }, buttondown().deps],
      [post(), { ...ENV, SUBSCRIBE_ALL_LIMIT: limiter(false) }, buttondown().deps],
      [post(), { ...ENV, SUBSCRIBE_ALL_LIMIT: limiter(new Error(ADDRESS)) }, buttondown().deps],
      [post({ headers: { ...SAME, origin: 'https://evil.example' } }), ENV, buttondown().deps],
      [post({ email: `${ADDRESS}@` }), ENV, buttondown().deps],
      [post(), ENV, buttondown(new TypeError(`fetch failed for ${ADDRESS}`)).deps],
    ];
    for (const [req, env, deps] of runs) bodies.push(await (await handleSubscribe(req, env, deps)).text());
  } finally {
    Object.assign(console, saved);
  }
  for (const text of [...lines, ...bodies]) assert.ok(!text.toLowerCase().includes(ADDRESS.toLowerCase()), text);
  // The only output is Buttondown's status code with the call's time, a
  // note when a 400 carries no code, the time of a call that failed, and
  // the type of a new subscriber that is not unactivated.
  assert.ok(lines.some((line) => / did not answer, \d+ ms$/.test(line)));
  assert.ok(lines.some((line) => / of type regular, not unactivated$/.test(line)));
  for (const line of lines) {
    assert.match(
      line,
      /^subscribe: Buttondown (answered \d{3}( [a-z_]+)? in \d+ ms|answered 400 without a code|did not answer, \d+ ms|created a subscriber of type [a-z_]+, not unactivated)$/,
    );
  }
});

test('a 400 without a code is logged, whether it reads as a collision or falls back', async () => {
  const lines = [];
  const saved = { log: console.log, warn: console.warn };
  console.log = (...args) => lines.push(`log ${args.map(String).join(' ')}`);
  console.warn = (...args) => lines.push(`warn ${args.map(String).join(' ')}`);
  try {
    const collision = await handleSubscribe(post(), ENV, buttondown(400, { detail: 'This subscriber already exists.' }).deps);
    assert.deepEqual(await answer(collision), { status: 200, result: 'ok' });
    assert.equal(lines.length, 2);
    assert.equal(lines[0], 'warn subscribe: Buttondown answered 400 without a code');
    assert.match(lines[1], /^log subscribe: Buttondown answered 400 in \d+ ms$/);
    lines.length = 0;
    const other = await handleSubscribe(post(), ENV, buttondown(400, { detail: 'Request blocked.' }).deps);
    assert.deepEqual(await answer(other), { status: 503, result: 'fallback' });
    assert.equal(lines.length, 2);
    assert.equal(lines[0], 'warn subscribe: Buttondown answered 400 without a code');
    assert.match(lines[1], /^warn subscribe: Buttondown answered 400 in \d+ ms$/);
  } finally {
    Object.assign(console, saved);
  }
});

test('a new subscriber of any type but unactivated logs a warning with the type alone', async () => {
  const lines = [];
  const saved = { log: console.log, warn: console.warn };
  console.log = (...args) => lines.push(`log ${args.map(String).join(' ')}`);
  console.warn = (...args) => lines.push(`warn ${args.map(String).join(' ')}`);
  const run = async (status, body) => {
    lines.length = 0;
    const res = await handleSubscribe(post(), ENV, buttondown(status, body).deps);
    assert.deepEqual(await answer(res), { status: 200, result: 'ok' });
    return [...lines];
  };
  try {
    for (const type of ['regular', 'premium', 'gifted']) {
      const out = await run(201, { id: 'sub_1', email_address: ADDRESS, type });
      assert.equal(out.length, 2, type);
      assert.equal(out[0], `warn subscribe: Buttondown created a subscriber of type ${type}, not unactivated`);
      assert.match(out[1], /^log subscribe: Buttondown answered 201 in \d+ ms$/);
    }
    // A type that is not a plain word is named "unknown", so an address
    // there never reaches the log.
    for (const type of [ADDRESS, 'Regular', 'x'.repeat(33), 7, null, { name: ADDRESS }]) {
      const out = await run(201, { id: 'sub_1', email_address: ADDRESS, type });
      assert.equal(out[0], 'warn subscribe: Buttondown created a subscriber of type unknown, not unactivated', String(type));
    }
    // Unactivated, no type, a body that is not JSON, or another success status: no warning.
    for (const [status, body] of [
      [201, { id: 'sub_1', email_address: ADDRESS, type: 'unactivated' }],
      [201, { id: 'sub_1', email_address: ADDRESS }],
      [201, 'created'],
      [201, [{ type: 'regular' }]],
      [200, { id: 'sub_1', email_address: ADDRESS, type: 'regular' }],
    ]) {
      const out = await run(status, body);
      assert.equal(out.length, 1, JSON.stringify(body));
      assert.match(out[0], /^log subscribe: Buttondown answered 20[01] in \d+ ms$/);
    }
  } finally {
    Object.assign(console, saved);
  }
});

test('timing: every answer for a valid address leaves at one fixed time, and a signup still open then runs on', async () => {
  const answerMs = 1000;
  const after = (ms, status, body) => ({
    answerMs,
    async fetch() {
      await new Promise((r) => setTimeout(r, ms));
      if (status instanceof Error) throw status;
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    },
  });
  const runs = [
    ['creation', after(150, 201, { id: 'sub_1' }), 'ok'],
    ['collision', after(20, 400, { code: 'email_already_exists', detail: 'exists' }), 'ok'],
    ['invalid', after(20, 400, { code: 'email_invalid', detail: 'x' }), 'invalid'],
    ['fallback', after(20, 500, { detail: 'oops' }), 'fallback'],
    ['network error', after(20, new TypeError('fetch failed')), 'fallback'],
    ['site-wide refusal', after(0, 201, { id: 'sub_1' }), 'fallback', { ...ENV, SUBSCRIBE_ALL_LIMIT: limiter(false) }],
    // still open at that time, a signup can still fail, so it never answers "ok"
    ['slow creation', after(1500, 201, { id: 'sub_1' }), 'fallback'],
    ['slow failure', after(1500, 502, { detail: 'oops' }), 'fallback'],
    ['slow network error', after(1500, new TypeError('fetch failed')), 'fallback'],
  ];
  const jobs = [];
  const lines = [];
  const saved = { log: console.log, warn: console.warn };
  console.log = (line) => lines.push(`log ${line}`);
  console.warn = (line) => lines.push(`warn ${line}`);
  try {
    await Promise.all(
      runs.map(async ([name, deps, result, env = ENV]) => {
        const start = performance.now();
        const own = [];
        const res = await handleSubscribe(post(), env, deps, own);
        const ms = performance.now() - start;
        const first = await Promise.race([...own, 'still open']);
        assert.equal(first === 'still open', name.startsWith('slow'), name);
        jobs.push(...own);
        assert.equal((await res.json()).result, result, name);
        // Timers can fire a fraction of a millisecond early against performance.now().
        assert.ok(ms >= answerMs - 2, `${name}: ${ms.toFixed(1)} ms`);
      }),
    );
    // The background jobs end without a rejection, and each late call logs its end.
    lines.length = 0;
    await Promise.all(jobs);
    assert.equal(jobs.length, runs.length);
    assert.deepEqual(
      lines.map((line) => line.replace(/\d{4} ms/, 'N ms')).sort(),
      ['log subscribe: Buttondown answered 201 in N ms', 'warn subscribe: Buttondown answered 502 in N ms', 'warn subscribe: Buttondown did not answer, N ms'],
    );
  } finally {
    Object.assign(console, saved);
  }
  // Answers before the signup do not wait.
  const start = performance.now();
  await handleSubscribe(post({ email: 'ab.co' }), ENV, after(0, 201, {}));
  assert.ok(performance.now() - start < answerMs);
});

test('index.ts routes /api/subscribe before the assets binding and never records it', async () => {
  const touched = [];
  const env = {
    ASSETS: { fetch: async () => (touched.push('assets'), new Response('page', { headers: { 'content-type': 'text/html' } })) },
    COURSE: { fetch: async () => (touched.push('course'), new Response('course')) },
    STATS: { prepare: () => (touched.push('stats'), { first: async () => '2', bind: () => ({ run: async () => {} }) }) },
    VISITOR_SALT: 'salt',
  };
  const ctx = { waitUntil: () => touched.push('waitUntil'), passThroughOnException() {} };

  const get = await worker.fetch(new Request(ENDPOINT, { headers: SAME }), env, ctx);
  assert.deepEqual(await answer(get), { status: 405, result: 'fallback' });
  const noKey = await worker.fetch(post(), env, ctx);
  assert.deepEqual(await answer(noKey), { status: 503, result: 'fallback' });
  assert.deepEqual(touched, []);

  // The stand-in assets binding does answer other paths, so the check above means something.
  await worker.fetch(new Request(`${ORIGIN}/subscribe/`), env, ctx);
  assert.deepEqual(touched, ['assets']);
});
