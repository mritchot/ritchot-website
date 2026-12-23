/** On-site newsletter signup. The form on /subscribe/ posts the reader's
 *  address here, and the Worker adds it to the Buttondown newsletter through
 *  Buttondown's API, so the reader stays on the site. Buttondown still sends
 *  its confirmation email before the address receives anything. Every answer
 *  is JSON {"result": R}; on "fallback" the form (EmailSubscribe.astro) posts
 *  to Buttondown's own page instead. An address that Buttondown already holds
 *  gets a second call: one that left the list rejoins unconfirmed, and one
 *  not yet confirmed gets its confirmation email again. It answers as a signup
 *  that worked, or as a refused one while this copy of the Worker knows that
 *  the daily cap is reached. Every answer for a valid address leaves after the
 *  same time. The address is never logged, stored, or echoed.
 *  Workers types appear only in type positions, so the file also runs under
 *  node:test with --experimental-strip-types. */
import { readCapped, utcDay } from './lib.ts';

export type Result = 'ok' | 'invalid' | 'fallback';

export interface SubscribeEnv {
  BUTTONDOWN_API_KEY?: string;
  /** The production hostname, ritchot.me unless set. */
  SITE_HOST?: string;
  /** Per reader, keyed by limitKey(), and counted per Cloudflare location. */
  SUBSCRIBE_LIMIT?: RateLimit;
  /** For the whole site, one fixed key, and counted per Cloudflare location. */
  SUBSCRIBE_ALL_LIMIT?: RateLimit;
}

/** The one call that leaves the Worker, so tests can replace it. */
export interface SubscribeDeps {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  /** The time in milliseconds after which every answer for a valid address
   *  leaves. Absent means as soon as the signup ends. */
  answerMs?: number;
}

const API = 'https://api.buttondown.com/v1/subscribers';
const MAX_BODY = 4096;
const TIMEOUT_MS = 8000;
/** The one key every reader shares at the site-wide limit. */
const ALL_KEY = 'site';
// Well above Buttondown's time to answer, because a call still open at this
// point sends the reader to Buttondown's page. Buttondown's API runs in AWS
// us-west-2. Measured in December 2026 from Singapore on a new connection, a
// refused request took 0.83 s at the median and 0.94 s at the 95th
// percentile. Creating a subscriber adds the server's write, which gets about
// 1.5 s here. Each call logs its time, so this can follow the production
// figures.
const ANSWER_MS = 2500;

const STATUS: Record<Result, number> = { ok: 200, invalid: 400, fallback: 503 };
// public/_headers does not apply to answers the Worker builds, so the
// security header the JSON needs is set here.
const HEADERS = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
  'content-type': 'application/json',
  'x-content-type-options': 'nosniff',
};

// Buttondown's codes for an address already on the list: active,
// unactivated, unsubscribed, suppressed, or paying. They answer "ok", as a
// signup that worked does, or "fallback" while this copy of the Worker knows
// that the daily cap is reached, as a refused one does. A new address refused
// for another reason, or one that takes too long, still answers "fallback"
// beside their "ok". Buttondown sends these addresses no email by itself, so
// nextCall() picks a second call that does.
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
/** The UTC day of the last call refused for the daily cap, or '' after a creation.
 *  The cap counts as reached for the rest of that day. Each running copy of
 *  the Worker learns it from the answers that it gets. */
let cappedDay = '';
const capped = (): boolean => cappedDay === utcDay(new Date());
// Buttondown's subscriber types and error codes are lower-case words joined by
// underscores. An address cannot match, so the log never carries one.
const TYPE_NAME = /^[a-z_]{1,32}$/;
const CODE_NAME = /^[a-z_]{1,64}$/;
const SUBSCRIBER_ID = /^[\w-]{1,64}$/;
const HOUR_MS = 3_600_000;

// Workers throw "Illegal invocation" when the global fetch is called as a
// method of another object, so the default wraps it.
const DEFAULT_DEPS: SubscribeDeps = { fetch: (input, init) => fetch(input, init), answerMs: ANSWER_MS };

export async function handleSubscribe(
  request: Request,
  env: SubscribeEnv,
  ctx: Pick<ExecutionContext, 'waitUntil'>,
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
  const ip = readerAddress(request.headers);
  // The per-reader limit comes first. The site-wide limit waits for a valid
  // address, below. Without a binding every request is allowed; Buttondown's
  // firewall and its own daily cap still apply. Readers behind one school or
  // office address share the limit, so a refusal, like a limiter error, sends
  // the reader to Buttondown's page rather than turning them away.
  if (!(await allows(env.SUBSCRIBE_LIMIT, limitKey(ip)))) return reply('fallback');
  let body: Uint8Array | null;
  try {
    body = await readCapped(request, MAX_BODY);
  } catch {
    // The upload failed partway, as when the client drops the connection.
    return reply('fallback', 400);
  }
  if (!body) return reply('fallback', 413);
  const email = await emailField(body, request.headers.get('content-type'));
  if (email === null || !isValidEmail(email)) return reply('invalid');
  // Every answer from here leaves at one fixed time, so the time to answer
  // does not show what Buttondown did with the address. A signup still open
  // then runs on in the background and logs its end. It can still fail, so
  // its reader gets "fallback" and finishes on Buttondown's page. Once
  // Buttondown has said that it holds the address, a second call still open
  // answers "ok", as a new address does.
  let late: Result = 'fallback';
  const signup = signUp(email, ip, key, env, deps, () => (late = 'ok'));
  ctx.waitUntil(signup);
  if (deps.answerMs === undefined) return reply(await signup);
  const due = new Promise<Result>((resolve) => setTimeout(() => resolve(late), deps.answerMs));
  const result = await Promise.race([signup, due]);
  await due;
  return reply(result);
}

/** Adds the address to the newsletter, or makes the second call that an
 *  address already held needs, after onHeld(). A failure is a result, never a
 *  rejection. */
async function signUp(
  email: string,
  ip: string | null,
  key: string,
  env: SubscribeEnv,
  deps: SubscribeDeps,
  onHeld: () => void,
): Promise<Result> {
  // A coarse limit for the whole site, so posts spread over many addresses
  // still reach Buttondown at a bounded rate. Only a post that would call
  // Buttondown asks it, so posts without a valid address do not use it up.
  // Other clients can use it up, so a refusal, like a limiter error, sends the
  // reader to Buttondown's page.
  if (!(await allows(env.SUBSCRIBE_ALL_LIMIT, ALL_KEY))) return 'fallback';
  const subscriber: Record<string, string> = ip ? { email_address: email, ip_address: ip } : { email_address: email };
  // No `type`, so Buttondown applies double opt-in: the address stays
  // unactivated until the reader confirms by email. `regular` would skip
  // that and let anyone sign up anyone. outcome() warns when a new
  // subscriber has any other type. `ip_address` makes Buttondown's
  // firewall judge the reader rather than this Worker.
  const first = await call(API, key, deps, {}, subscriber);
  if (!first.next || first.result !== 'ok') return first.result;
  onHeld();
  if (first.next === 'rejoin') {
    // `add` without a type would skip the confirmation email.
    const headers = { 'x-buttondown-collision-behavior': 'add' };
    return (await call(API, key, deps, headers, { ...subscriber, type: 'unactivated' })).result;
  }
  // Buttondown sends nothing to a subscriber who has confirmed, so this call
  // needs no check for that. It sends one reminder per key, and the key holds
  // for an hour, so nobody can fill a stranger's inbox through this form.
  const headers = { 'x-idempotency-key': `reminder-${first.next.id}-${Math.floor(Date.now() / HOUR_MS)}` };
  const reminder = await call(`${API}/${first.next.id}/send-reminder`, key, deps, headers);
  // The same reminder is already being sent.
  return reminder.code === 'idempotency_key_in_use' ? 'ok' : reminder.result;
}

/** Posts to Buttondown and logs the status, the error code, and the time. */
async function call(
  url: string,
  key: string,
  deps: SubscribeDeps,
  headers: Record<string, string>,
  body?: Record<string, string>,
): Promise<Outcome> {
  const started = Date.now();
  let res: Response;
  try {
    res = await deps.fetch(url, {
      method: 'POST',
      headers: { authorization: `Token ${key}`, 'content-type': 'application/json', accept: 'application/json', ...headers },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Buttondown documents no redirect, so a 3xx is not followed. It
      // answers fallback.
      redirect: 'manual',
    });
  } catch {
    // A network error or the timeout.
    console.warn(`subscribe: Buttondown did not answer, ${Date.now() - started} ms`);
    return { result: 'fallback' };
  }
  const ms = Date.now() - started;
  const answer = await outcome(res, started);
  const line = `subscribe: Buttondown answered ${res.status}${answer.code ? ` ${answer.code}` : ''} in ${ms} ms`;
  if (answer.result === 'fallback') console.warn(line);
  else console.log(line);
  return answer;
}

function reply(result: Result, status = STATUS[result], extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ result }), { status, headers: { ...HEADERS, ...extra } });
}

/** Asks a rate-limit binding about a key: true to go on, false when it
 *  refuses, null when the binding fails. A missing binding allows. */
export async function allows(limiter: RateLimit | undefined, key: string): Promise<boolean | null> {
  if (!limiter) return true;
  try {
    return (await limiter.limit({ key })).success;
  } catch {
    return null;
  }
}

/** The reader's address, or null when Cloudflare sent none. With Pseudo
 *  IPv4 set to overwrite headers, CF-Connecting-IP holds a made-up Class E
 *  address and the real IPv6 address arrives in CF-Connecting-IPv6. Only
 *  then is that header read, since otherwise a client could supply it. */
export function readerAddress(headers: Headers): string | null {
  const v4 = headers.get('cf-connecting-ip');
  const pseudo = v4 !== null && /^(24\d|25[0-5])\./.test(v4);
  return (pseudo && headers.get('cf-connecting-ipv6')) || v4;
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
 *  inside the domain and no slash, and no whitespace or control characters. */
export function isValidEmail(email: string): boolean {
  if (email.length === 0 || email.length > 254 || /[\s\p{Cc}]/u.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local = '', domain = ''] = parts;
  return local.length > 0 && domain.indexOf('.') > 0 && !domain.endsWith('.') && !domain.includes('/');
}

/** The second call for an address that Buttondown already holds: `add` for one
 *  that left the list, a reminder for one still on it. Undefined for one that
 *  bounced, complained, or was blocked, which Buttondown's API never takes
 *  back. */
type Next = 'rejoin' | { id: string } | undefined;

interface Outcome {
  result: Result;
  /** Buttondown's error code, when it is a plain word. */
  code?: string;
  next?: Next;
}

function nextCall(metadata: unknown): Next {
  const { subscriber_type: type, subscriber_id: id, remedy_header: remedy } = (metadata ?? {}) as Record<string, unknown>;
  // Buttondown names the type once it has deleted the record, and the remedy
  // until then.
  if (type === 'unsubscribed' || remedy === 'X-Buttondown-Collision-Behavior: add') return 'rejoin';
  return typeof id === 'string' && SUBSCRIBER_ID.test(id) ? { id } : undefined;
}

/** Maps Buttondown's answer to a result. A collision answers "ok", like a
 *  creation, or "fallback", like a refusal, while capped() is true. A firewall
 *  or spam rejection, Buttondown's own rate limits, a server error, a redirect,
 *  and anything undocumented answer "fallback", so the reader can finish on
 *  Buttondown's page, which can show its CAPTCHA. */
async function outcome(res: Response, sentAt: number): Promise<Outcome> {
  if (res.status === 201) {
    cappedDay = '';
    await checkType(res);
    return { result: 'ok' };
  }
  if (res.ok || res.status >= 500) {
    await res.body?.cancel().catch(() => {});
    return { result: res.ok ? 'ok' : 'fallback' };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { result: 'fallback' };
  }
  const { code, detail, metadata } = (body ?? {}) as { code?: unknown; detail?: unknown; metadata?: unknown };
  const named = typeof code === 'string' && CODE_NAME.test(code) ? { code } : {};
  // The detail can echo the address or its domain. Both have an inner dot, so
  // a word with one is left out of the text that is read. A web address without
  // an @ stays, because the daily cap's detail may name the imports page by one.
  const words = typeof detail === 'string' ? detail.split(/\s/) : [];
  const text = words.filter((word) => (word.includes('://') ? !word.includes('@') : !/.\../.test(word))).join(' ');
  if (typeof code === 'string') {
    if (ALREADY.has(code)) return { result: capped() ? 'fallback' : 'ok', ...named, next: nextCall(metadata) };
    if (INVALID.has(code)) return { result: 'invalid', ...named };
  } else if (res.status === 400) {
    // The detail can echo the address, so only the fact is logged.
    console.warn('subscribe: Buttondown answered 400 without a code');
    if (COLLISION.test(text) && !DAILY_CAP.test(text)) return { result: capped() ? 'fallback' : 'ok' };
  }
  if (res.status === 400 && (code === 'rate_limited' || DAILY_CAP.test(text))) cappedDay = utcDay(new Date(sentAt));
  // A 422 lists schema failures; one located at email_address means the
  // address fails Buttondown's pattern.
  if (res.status === 422 && Array.isArray(detail) && detail.some(atEmailField)) return { result: 'invalid', ...named };
  return { result: 'fallback', ...named };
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
