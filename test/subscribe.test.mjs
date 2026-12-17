import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleSubscribe, isSameOrigin, isValidEmail, limitKey } from '../src/worker/subscribe.ts';
import worker, { SubscribeGate } from '../src/worker/index.ts';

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

/** A stand-in for the SUBSCRIBE_GATE namespace. `allow` is true or false for
 *  a 204 or 429 answer, a status number, or an Error to throw. It keeps the
 *  names asked for and each request the gate was sent. */
function gate(allow = true, delayMs = 0) {
  const names = [];
  const requests = [];
  return {
    names,
    requests,
    idFromName(name) {
      names.push(name);
      return { name };
    },
    get(id) {
      return {
        async fetch(url, init) {
          requests.push({ id, url, init });
          if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
          if (allow instanceof Error) throw allow;
          const status = typeof allow === 'number' ? allow : allow ? 204 : 429;
          return new Response(null, { status });
        },
      };
    },
  };
}

/** The namespace with one real SubscribeGate behind it, on memory storage. */
function realGate() {
  const stored = new Map();
  const storage = {
    async get(key) {
      return structuredClone(stored.get(key));
    },
    async put(key, value) {
      stored.set(key, structuredClone(value));
    },
  };
  const object = new SubscribeGate({ storage }, {});
  return {
    stored,
    idFromName: (name) => ({ name }),
    get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }),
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

test('limiter: a refusal answers 429 limited, keyed by the reader IP, before Buttondown', async () => {
  const bd = buttondown();
  const lim = limiter(false);
  assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SUBSCRIBE_LIMIT: lim }, bd.deps)), { status: 429, result: 'limited' });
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

test('gate: a refusal, an error, or any other answer is 503 fallback without calling Buttondown', async () => {
  const perIp = limiter(true);
  for (const allow of [false, new Error('gate failed'), 500, 200]) {
    const gt = gate(allow);
    const bd = buttondown();
    const env = { ...ENV, SUBSCRIBE_LIMIT: perIp, SUBSCRIBE_GATE: gt };
    for (const ip of ['203.0.113.9', '198.51.100.7', '2001:db8:9:9::1']) {
      const res = await handleSubscribe(post({ headers: { ...SAME, 'cf-connecting-ip': ip } }), env, bd.deps);
      assert.deepEqual(await answer(res), { status: 503, result: 'fallback' }, `${allow} ${ip}`);
    }
    // One instance for every reader, named the same each time.
    assert.deepEqual(gt.names, ['global', 'global', 'global']);
    assert.equal(gt.requests.length, 3);
    assert.equal(bd.calls.length, 0);
  }
});

test('gate: counts only requests that would call Buttondown; a missing binding allows', async () => {
  // A per-reader refusal or an invalid address never reaches it.
  const gt = gate(true);
  await handleSubscribe(post(), { ...ENV, SUBSCRIBE_LIMIT: limiter(false), SUBSCRIBE_GATE: gt }, buttondown().deps);
  await handleSubscribe(post(), { ...ENV, SUBSCRIBE_LIMIT: limiter(new Error('binding failed')), SUBSCRIBE_GATE: gt }, buttondown().deps);
  await handleSubscribe(post({ email: 'ab.co' }), { ...ENV, SUBSCRIBE_GATE: gt }, buttondown().deps);
  assert.equal(gt.requests.length, 0);
  // Allowed passes through.
  const bd = buttondown();
  assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SUBSCRIBE_GATE: gt }, bd.deps)), { status: 200, result: 'ok' });
  assert.equal(gt.requests.length, 1);
  assert.equal(bd.calls.length, 1);
  // Without the binding, with or without the per-reader one, requests go through.
  for (const env of [ENV, { ...ENV, SUBSCRIBE_LIMIT: limiter(true) }]) {
    const open = buttondown();
    assert.deepEqual(await answer(await handleSubscribe(post(), env, open.deps)), { status: 200, result: 'ok' });
    assert.equal(open.calls.length, 1);
  }
});

test('gate: its request carries nothing from the reader', async () => {
  const gt = gate(true);
  await handleSubscribe(post(), { ...ENV, SUBSCRIBE_GATE: gt }, buttondown().deps);
  await handleSubscribe(post({ email: 'other.reader@example.net', headers: { ...SAME, 'cf-connecting-ip': '198.51.100.7' } }), { ...ENV, SUBSCRIBE_GATE: gt }, buttondown().deps);
  const [a, b] = gt.requests;
  assert.deepEqual(a, b);
  assert.equal(a.url, 'https://gate/');
  assert.deepEqual(a.init, { method: 'POST' });
});

test('gate: the real object allows five calls, then sends the sixth reader to Buttondown\'s page', async () => {
  const gt = realGate();
  const bd = buttondown();
  const results = [];
  for (let i = 1; i <= 6; i += 1) {
    const headers = { ...SAME, 'cf-connecting-ip': `203.0.113.${i}` };
    results.push(await answer(await handleSubscribe(post({ headers }), { ...ENV, SUBSCRIBE_LIMIT: limiter(true), SUBSCRIBE_GATE: gt }, bd.deps)));
  }
  assert.deepEqual(results, [...Array(5).fill({ status: 200, result: 'ok' }), { status: 503, result: 'fallback' }]);
  assert.equal(bd.calls.length, 5);
  assert.equal(gt.stored.get('gate').count, 5);
});

test('gate: a collision takes a slot like a creation, so a later refusal says nothing about an address', async () => {
  // Five calls that each find the address already on the list use up the
  // minute exactly as five creations do.
  for (const [status, body] of [[201, { id: 'sub_1', type: 'unactivated' }], [400, { code: 'email_already_exists', detail: 'exists' }]]) {
    const gt = realGate();
    const bd = buttondown(status, body);
    for (let i = 0; i < 5; i += 1) {
      assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SUBSCRIBE_GATE: gt }, bd.deps)), { status: 200, result: 'ok' });
    }
    assert.deepEqual(await answer(await handleSubscribe(post(), { ...ENV, SUBSCRIBE_GATE: gt }, bd.deps)), { status: 503, result: 'fallback' });
    assert.equal(bd.calls.length, 5);
    assert.equal(gt.stored.get('gate').count, 5);
  }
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

test('a collision answers exactly as a creation: status, headers, and body', async () => {
  const snapshot = async (res) => ({ status: res.status, headers: [...res.headers], body: await res.text() });
  const created = await snapshot(await handleSubscribe(post(), ENV, buttondown(201, { id: 'sub_1' }).deps));
  for (const [name, status, body] of COLLISIONS) {
    assert.deepEqual(await snapshot(await handleSubscribe(post(), ENV, buttondown(status, body).deps)), created, name);
  }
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
      [post(), { ...ENV, SUBSCRIBE_GATE: gate(false) }, buttondown().deps],
      [post(), { ...ENV, SUBSCRIBE_GATE: gate(new Error(ADDRESS)) }, buttondown().deps],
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
      /^subscribe: Buttondown (answered \d{3} in \d+ ms|answered 400 without a code|did not answer, \d+ ms|created a subscriber of type [a-z_]+, not unactivated)$/,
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

test('timing: every answer after the Buttondown call takes at least the floor', async () => {
  const floorMs = 300;
  const slow = (ms, status, body) => ({
    floorMs,
    async fetch() {
      await new Promise((r) => setTimeout(r, ms));
      if (status instanceof Error) throw status;
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    },
  });
  const runs = [
    ['creation', slow(200, 201, { id: 'sub_1' }), 'ok'],
    ['collision', slow(20, 400, { code: 'email_already_exists', detail: 'exists' }), 'ok'],
    ['invalid', slow(20, 400, { code: 'email_invalid', detail: 'x' }), 'invalid'],
    ['fallback', slow(20, 500, { detail: 'oops' }), 'fallback'],
    ['network error', slow(20, new TypeError('fetch failed')), 'fallback'],
  ];
  const saved = { log: console.log, warn: console.warn };
  console.log = () => {};
  console.warn = () => {};
  try {
    for (const [name, deps, result] of runs) {
      const start = performance.now();
      const res = await handleSubscribe(post(), ENV, deps);
      const ms = performance.now() - start;
      assert.equal((await res.json()).result, result, name);
      // Timers can fire a fraction of a millisecond early against performance.now().
      assert.ok(ms >= floorMs - 2, `${name}: ${ms.toFixed(1)} ms`);
    }
  } finally {
    Object.assign(console, saved);
  }
  // Answers before the call do not wait.
  const start = performance.now();
  await handleSubscribe(post({ email: 'ab.co' }), ENV, slow(0, 201, {}));
  assert.ok(performance.now() - start < floorMs);

  // The floor starts once the gate allows the call, so the gate's time adds
  // to the floor and never uses it up. A refusal answers without waiting.
  const gateMs = 150;
  console.log = () => {};
  try {
    const t0 = performance.now();
    await handleSubscribe(post(), { ...ENV, SUBSCRIBE_GATE: gate(true, gateMs) }, slow(20, 201, { id: 'sub_1' }));
    const allowed = performance.now() - t0;
    assert.ok(allowed >= gateMs + floorMs - 2, `allowed: ${allowed.toFixed(1)} ms`);
    const t1 = performance.now();
    await handleSubscribe(post(), { ...ENV, SUBSCRIBE_GATE: gate(false, gateMs) }, slow(20, 201, { id: 'sub_1' }));
    const refused = performance.now() - t1;
    assert.ok(refused >= gateMs - 2 && refused < gateMs + floorMs, `refused: ${refused.toFixed(1)} ms`);
  } finally {
    Object.assign(console, saved);
  }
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

test('index.ts exports the gate class that wrangler.jsonc binds as SUBSCRIBE_GATE', () => {
  assert.equal(typeof SubscribeGate, 'function');
  assert.equal(typeof SubscribeGate.prototype.fetch, 'function');
});
