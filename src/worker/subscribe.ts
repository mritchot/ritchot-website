/** On-site newsletter signup. The form on /subscribe/ posts the reader's
 *  address here, and the Worker adds it to the Buttondown newsletter through
 *  Buttondown's API, so the reader stays on the site. Buttondown still sends
 *  its confirmation email before the address receives anything. Every answer
 *  is JSON {"result": R}; on "fallback" the form (EmailSubscribe.astro) posts
 *  to Buttondown's own page instead. No answer says whether an address is
 *  already on the list. The address is never logged, stored, or echoed.
 *  Workers types appear only in type positions, so the file also runs under
 *  node:test with --experimental-strip-types. */

export type Result = 'ok' | 'invalid' | 'limited' | 'fallback';

export interface SubscribeEnv {
  BUTTONDOWN_API_KEY?: string;
  /** The production hostname, ritchot.me unless set. */
  SITE_HOST?: string;
  /** Per reader, keyed by limitKey(), and counted per Cloudflare location. */
  SUBSCRIBE_LIMIT?: RateLimit;
  /** The global gate on calls to Buttondown (./gate.ts): one Durable Object
   *  that every location shares. */
  SUBSCRIBE_GATE?: DurableObjectNamespace;
}

/** The one call that leaves the Worker, so tests can replace it. */
export interface SubscribeDeps {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  /** The least time in milliseconds that an answer after the Buttondown
   *  call takes. Absent means none. */
  floorMs?: number;
}

const API = 'https://api.buttondown.com/v1/subscribers';
const MAX_BODY = 4096;
const TIMEOUT_MS = 8000;
// Above Buttondown's time to answer, so a creation and a collision take the
// same time to answer. Buttondown's API runs in AWS us-west-2. Measured in
// December 2026 from Singapore on a new connection, a refused request took
// 0.83 s at the median and 0.94 s at the 95th percentile. Creating a
// subscriber adds the server's write. Each call logs its time, so the floor
// can follow the production figures.
const FLOOR_MS = 1200;

const STATUS: Record<Result, number> = { ok: 200, invalid: 400, limited: 429, fallback: 503 };
// public/_headers does not apply to answers the Worker builds, so the
// security header the JSON needs is set here.
const HEADERS = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
  'content-type': 'application/json',
  'x-content-type-options': 'nosniff',
};

// Buttondown's codes for an address already on the list: active,
// unactivated, unsubscribed, suppressed, or paying. They answer "ok",
// exactly as a new address does, so the endpoint never tells anyone who is
// subscribed. Buttondown sends no email in that case; an address that left
// the list rejoins through Buttondown's own page.
const ALREADY = new Set([
  'email_already_exists',
  'subscriber_already_exists',
  'subscriber_suppressed',
  'subscriber_already_premium',
]);
const INVALID = new Set(['email_invalid', 'email_empty']);
// Buttondown documents the collision only as a 400, and `code` is optional
// in its error schema, so a 400 with no code whose `detail` says the address
// already exists is read as a collision. The daily creation cap is also a
// 400; its detail points to POST /v1/imports, which tells the two apart.
// Any other 400 without a code falls back.
const COLLISION = /\balready\s+(?:exists|subscribed|a\s+subscriber|on\s+(?:the|your)\s+list)\b/i;
const DAILY_CAP = /\bimports?\b/i;
const GATE_NAME = 'global';
// Buttondown's subscriber types are lower-case words joined by underscores.
// An address cannot match, so the type warning never carries one.
const TYPE_NAME = /^[a-z_]{1,32}$/;

// Workers throw "Illegal invocation" when the global fetch is called as a
// method of another object, so the default wraps it.
const DEFAULT_DEPS: SubscribeDeps = { fetch: (input, init) => fetch(input, init), floorMs: FLOOR_MS };

export async function handleSubscribe(
  request: Request,
  env: SubscribeEnv,
  deps: SubscribeDeps = DEFAULT_DEPS,
): Promise<Response> {
  if (request.method !== 'POST') return reply('fallback', 405, { allow: 'POST' });
  // Previews on workers.dev hold the same key, and zone rules for the site's
  // hostname do not cover them, so only that hostname calls Buttondown.
  if (new URL(request.url).hostname !== (env.SITE_HOST ?? 'ritchot.me')) return reply('fallback', 404);
  // Refuse cross-site posts from browsers; a script can forge Origin.
  if (!isSameOrigin(request)) return reply('fallback', 403);
  const key = env.BUTTONDOWN_API_KEY;
  if (!key) return reply('fallback');
  // With Pseudo IPv4 set to overwrite headers, CF-Connecting-IP holds a
  // made-up Class E address and the real IPv6 address arrives in
  // CF-Connecting-IPv6. Only then is that header read, since otherwise a
  // client could supply it.
  const v4 = request.headers.get('cf-connecting-ip');
  const pseudo = v4 !== null && /^(24\d|25[0-5])\./.test(v4);
  const ip = (pseudo && request.headers.get('cf-connecting-ipv6')) || v4;
  // Without a binding every request is allowed; Buttondown's firewall and
  // its own daily cap still apply. A limiter error sends the reader to
  // Buttondown's page.
  const perReader = await allows(env.SUBSCRIBE_LIMIT, limitKey(ip));
  if (perReader === null) return reply('fallback');
  if (!perReader) return reply('limited');
  let body: Uint8Array | null;
  try {
    body = await readCapped(request);
  } catch {
    // The upload failed partway, as when the client drops the connection.
    return reply('fallback', 400);
  }
  if (!body) return reply('fallback', 413);
  const email = await emailField(body, request.headers.get('content-type'));
  if (email === null || !isValidEmail(email)) return reply('invalid');
  // The global gate counts only requests that would call Buttondown. When it
  // refuses or fails, the reader finishes on Buttondown's own page.
  if (!(await gateAllows(env.SUBSCRIBE_GATE))) return reply('fallback');

  // Every answer after the call waits for the floor, so the time to answer
  // does not show whether Buttondown created a subscriber. The floor starts
  // after the gate, whose time does not depend on the address, so only
  // Buttondown's time counts against it.
  const floor = new Promise<void>((resolve) => setTimeout(resolve, deps.floorMs ?? 0));
  const started = Date.now();
  let res: Response;
  try {
    res = await deps.fetch(API, {
      method: 'POST',
      headers: { authorization: `Token ${key}`, 'content-type': 'application/json', accept: 'application/json' },
      // No `type`, so Buttondown applies double opt-in: the address stays
      // unactivated until the reader confirms by email. `regular` would skip
      // that and let anyone sign up anyone. outcome() warns when a new
      // subscriber has any other type. `ip_address` makes Buttondown's
      // firewall judge the reader rather than this Worker.
      body: JSON.stringify(ip ? { email_address: email, ip_address: ip } : { email_address: email }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Buttondown documents no redirect, so a 3xx is not followed. It
      // answers fallback.
      redirect: 'manual',
    });
  } catch {
    // A network error or the timeout.
    console.warn(`subscribe: Buttondown did not answer, ${Date.now() - started} ms`);
    await floor;
    return reply('fallback');
  }
  const ms = Date.now() - started;
  const result = await outcome(res);
  const line = `subscribe: Buttondown answered ${res.status} in ${ms} ms`;
  if (result === 'fallback') console.warn(line);
  else console.log(line);
  await floor;
  return reply(result);
}

function reply(result: Result, status = STATUS[result], extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ result }), { status, headers: { ...HEADERS, ...extra } });
}

/** Asks a rate-limit binding about a key: true to go on, false when it
 *  refuses, null when the binding fails. A missing binding allows. */
async function allows(limiter: RateLimit | undefined, key: string): Promise<boolean | null> {
  if (!limiter) return true;
  try {
    return (await limiter.limit({ key })).success;
  } catch {
    return null;
  }
}

/** Asks the global gate for one call to Buttondown: true to go on. A refusal
 *  or a failure is false. A missing binding allows. The request carries
 *  nothing from the reader. */
async function gateAllows(gate: DurableObjectNamespace | undefined): Promise<boolean> {
  if (!gate) return true;
  try {
    const res = await gate.get(gate.idFromName(GATE_NAME)).fetch('https://gate/', { method: 'POST' });
    await res.body?.cancel().catch(() => {});
    return res.status === 204;
  } catch {
    return false;
  }
}

/** The per-reader limiter key. IPv4 keys on the full address. IPv6 keys on
 *  its /64 prefix, because one host often holds a whole /64; `::` forms and
 *  leading zeros are normalized first. A form that embeds IPv4, an all-zero
 *  prefix, or text that does not parse keys on the full address. */
export function limitKey(ip: string | null): string {
  if (!ip) return 'unknown';
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const halves = ip.toLowerCase().split('::');
  if (halves.length > 2) return ip;
  const [head = [], tail = []] = halves.map((half) => (half ? half.split(':') : []));
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return ip;
  const groups = [...head, ...Array<string>(missing).fill('0'), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
  const prefix = groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16));
  if (prefix.every((g) => g === '0')) return ip;
  return `${prefix.join(':')}::/64`;
}

/** Browsers send Origin on every POST. Sec-Fetch-Site, where sent, must
 *  agree; Safari before 16.4 does not send it. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin) return false;
  const site = request.headers.get('sec-fetch-site');
  return site === null || site === 'same-origin';
}

/** The body, or null when it is over MAX_BODY bytes. A chunked body declares
 *  no length, so the stream is counted as well. Throws when the stream
 *  fails; the reader is released either way. */
async function readCapped(request: Request): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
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

/** The trimmed `email` text field of a multipart or urlencoded body, or null
 *  when the body is neither or has no such field. */
async function emailField(body: Uint8Array, contentType: string | null): Promise<string | null> {
  try {
    const form = await new Response(body, { headers: { 'content-type': contentType ?? '' } }).formData();
    const value = form.get('email');
    return typeof value === 'string' ? value.trim() : null;
  } catch {
    return null;
  }
}

/** A cheap check that spares an API call on a typo; Buttondown validates in
 *  full. At most 254 characters, exactly one @ with text before it, a dot
 *  inside the domain, and no whitespace or control characters. */
export function isValidEmail(email: string): boolean {
  if (email.length === 0 || email.length > 254 || /[\s\p{Cc}]/u.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local = '', domain = ''] = parts;
  return local.length > 0 && domain.indexOf('.') > 0 && !domain.endsWith('.');
}

/** Maps Buttondown's answer to a result. A collision answers "ok", like a
 *  creation. A firewall or spam rejection, Buttondown's own rate limits, a
 *  server error, a redirect, and anything undocumented answer "fallback", so
 *  the reader can finish on Buttondown's page, which can show its CAPTCHA. */
export async function outcome(res: Response): Promise<Result> {
  if (res.status === 201) {
    await checkType(res);
    return 'ok';
  }
  if (res.ok || res.status >= 500) {
    await res.body?.cancel().catch(() => {});
    return res.ok ? 'ok' : 'fallback';
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return 'fallback';
  }
  const { code, detail } = (body ?? {}) as { code?: unknown; detail?: unknown };
  if (typeof code === 'string') {
    if (ALREADY.has(code)) return 'ok';
    if (INVALID.has(code)) return 'invalid';
  } else if (res.status === 400) {
    // The detail can echo the address, so only the fact is logged.
    console.warn('subscribe: Buttondown answered 400 without a code');
    if (typeof detail === 'string' && COLLISION.test(detail) && !DAILY_CAP.test(detail)) return 'ok';
  }
  // A 422 lists schema failures; one located at email_address means the
  // address fails Buttondown's pattern.
  if (res.status === 422 && Array.isArray(detail) && detail.some(atEmailField)) return 'invalid';
  return 'fallback';
}

/** Double opt-in holds only while the newsletter keeps it on, so a created
 *  subscriber of any type but `unactivated` logs a warning with that type
 *  alone. A body that is not JSON logs nothing. */
async function checkType(res: Response): Promise<void> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return;
  }
  if (body === null || typeof body !== 'object' || !('type' in body)) return;
  const { type } = body as { type: unknown };
  if (type === 'unactivated') return;
  const name = typeof type === 'string' && TYPE_NAME.test(type) ? type : 'unknown';
  console.warn(`subscribe: Buttondown created a subscriber of type ${name}, not unactivated`);
}

function atEmailField(item: unknown): boolean {
  const loc = (item as { loc?: unknown } | null)?.loc;
  return Array.isArray(loc) && loc.includes('email_address');
}
