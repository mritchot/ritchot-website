/** The newsletter's figures, read from Buttondown when the dashboard loads.
 *  Only counts leave this file: no address is kept, logged, or shown. */
import { bounds } from './queries.ts';
import type { Newsletter, Period } from './types.ts';

export interface NewsletterEnv {
  /** Secret: a Buttondown key with read access to subscribers. */
  BUTTONDOWN_API_KEY?: string;
  /** Joins and departures before this ISO time count nowhere. */
  NEWSLETTER_SINCE?: string;
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const API = 'https://api.buttondown.com/v1/';
const TIMEOUT_MS = 5000;
/** The most pages of events one load reads, newest first. */
export const EVENT_PAGES = 10;

/** Buttondown's types for a reader who gets the newsletter, free or paid. */
const ACTIVE = ['regular', 'premium', 'gifted', 'trialed', 'churning', 'past_due', 'paused'];

interface Page {
  count?: unknown;
  next?: unknown;
  results?: unknown;
}

interface Change {
  ts: number;
  joined: boolean;
}

/** The figures for a period, or null when there is no key or Buttondown gives
 *  no usable answer, so the rest of the dashboard still loads. */
export async function loadNewsletter(
  env: NewsletterEnv,
  cur: Period,
  prev: Period | null,
  offsetSec: number,
  get: Fetch = (input, init) => fetch(input, init),
): Promise<Newsletter | null> {
  const key = env.BUTTONDOWN_API_KEY;
  if (!key) {
    console.warn('stats: BUTTONDOWN_API_KEY is not set, so the newsletter figures are left out');
    return null;
  }
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const read = async (url: string): Promise<Page> => {
    // The key goes to Buttondown's API and nowhere else, a `next` link included.
    if (!url.startsWith(API)) throw new Error('a page link leaves the API');
    const res = await get(url, {
      headers: { authorization: `Token ${key}`, accept: 'application/json' },
      signal,
      redirect: 'manual',
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`status ${res.status}`);
    }
    return (await res.json()) as Page;
  };
  const count = async (types: string[]): Promise<number> => {
    const { count: n } = await read(`${API}subscribers?${types.map((t) => `type=${t}`).join('&')}`);
    if (typeof n !== 'number') throw new Error('a subscriber list has no count');
    return n;
  };

  const sinceMs = Date.parse(env.NEWSLETTER_SINCE ?? '');
  const since = Number.isNaN(sinceMs) ? null : sinceMs / 1000;
  const from = Math.max(bounds(prev ?? cur, offsetSec)[0] ?? 0, since ?? 0);
  try {
    const [active, unconfirmed, changes] = await Promise.all([
      count(ACTIVE),
      count(['unactivated']),
      loadChanges(read, from),
    ]);
    const within = (p: Period): { joined: number; left: number } => {
      const [lo, hi] = bounds(p, offsetSec);
      const rows = changes.filter((c) => c.ts >= (lo ?? 0) && c.ts < (hi ?? Infinity));
      const joined = rows.filter((c) => c.joined).length;
      return { joined, left: rows.length - joined };
    };
    return { active, unconfirmed, ...within(cur), prev: prev && within(prev), since };
  } catch (err) {
    console.warn(`stats: Buttondown gave no newsletter figures (${err instanceof Error ? err.message : 'unknown error'})`);
    return null;
  }
}

/** Every join and departure from `from` on. The event log keeps them after
 *  Buttondown deletes a subscriber, which the subscriber list does not. */
async function loadChanges(read: (url: string) => Promise<Page>, from: number): Promise<Change[]> {
  const out: Change[] = [];
  let url: string | null = `${API}events?event_type=subscriber.type.changed&ordering=-creation_date&page_size=500&cursor=`;
  for (let i = 0; url; i += 1) {
    if (i === EVENT_PAGES) {
      console.warn(`stats: only the newest ${EVENT_PAGES} pages of newsletter events are counted`);
      break;
    }
    const page: Page = await read(url);
    if (!Array.isArray(page.results)) throw new Error('an event list has no results');
    for (const e of page.results as { creation_date?: unknown; metadata?: { old_value?: unknown; new_value?: unknown } }[]) {
      const ts = Date.parse(String(e.creation_date)) / 1000;
      if (ts < from) return out;
      const was = ACTIVE.includes(String(e.metadata?.old_value));
      const is = ACTIVE.includes(String(e.metadata?.new_value));
      if (was !== is) out.push({ ts, joined: is });
    }
    url = typeof page.next === 'string' ? page.next : null;
  }
  return out;
}
