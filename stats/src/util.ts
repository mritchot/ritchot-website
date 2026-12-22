import type { TrailRow, VisitorDay } from './types.ts';

/** Groups stored rows (sorted by ts) into visitor-days that include a page
 *  view and keeps the `limit` that started most recently. Entry details come
 *  from the first row, except the referrer, which comes from `entries`: the
 *  visitor-day may have begun before these rows. When `entries` names none, a
 *  download in the first row gives its own. */
export function groupVisitors(rows: TrailRow[], limit: number, entries: ReadonlyMap<string, string>): VisitorDay[] {
  const days = new Map<string, VisitorDay>();
  for (const r of rows) {
    const key = `${r.day}|${r.visitor}`;
    let v = days.get(key);
    if (!v) {
      v = { first: r.ts, country: r.country, browser: r.browser, referrer: entries.get(key) || (r.kind === 'page' ? null : r.referrer), steps: [] };
      days.set(key, v);
    }
    v.steps.push({ ts: r.ts, kind: r.kind, path: r.path });
  }
  return [...days.values()]
    .filter((v) => v.steps.some((s) => s.kind === 'page'))
    .sort((a, b) => b.first - a.first)
    .slice(0, limit);
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** Names come from what visitors send. Control, line separator and bidi
 *  override characters become "?", so a name cannot start a new line in
 *  text or reorder the text around it. */
export const clean = (s: string): string =>
  s.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '?');

/** A path or name as HTML: cleaned and escaped, with a break opportunity
 *  after each slash so a long path wraps at its segments rather than inside
 *  a word. */
export function nameHtml(s: string): string {
  return esc(clean(s)).replace(/\//g, '/<wbr>');
}

/** A referrer host as HTML: as nameHtml, with a break opportunity after
 *  each dot as well, so a host wraps at its labels. */
export function hostHtml(s: string): string {
  return nameHtml(s).replace(/\./g, '.<wbr>');
}

export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return utcDay(d);
}

/** Days from `from` (inclusive) to `until` (exclusive). */
export function days(from: string, until: string): string[] {
  const out: string[] = [];
  for (let d = from; d < until; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Display-zone hours as YYYY-MM-DDTHH from unix second `start` (inclusive)
 *  to `end` (exclusive), one per 3,600 seconds. */
export function hours(start: number, end: number, offsetSec: number): string[] {
  const out: string[] = [];
  for (let t = start; t < end; t += 3600) out.push(new Date((t + offsetSec) * 1000).toISOString().slice(0, 13));
  return out;
}

/** Months as YYYY-MM from `from` to `until`, both inclusive. */
export function months(from: string, until: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  for (let i = 0; i < 600; i += 1) {
    const label = `${y}-${String(m).padStart(2, '0')}`;
    if (label > until) break;
    out.push(label);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

// Intl objects are costly to build and cheap to reuse; a dashboard render
// formats a few hundred values, so each formatter is built once per isolate.
const NUMBER = new Intl.NumberFormat('en-US');
const REGION = new Intl.DisplayNames(['en'], { type: 'region' });
const utcFormat = (opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' });
const MONTH_SHORT = utcFormat({ month: 'short', year: 'numeric' });
const DAY_SHORT = utcFormat({ month: 'short', day: 'numeric' });
const MONTH_LONG = utcFormat({ month: 'long', year: 'numeric' });
const DAY_LONG = utcFormat({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const HOUR_LONG = utcFormat({ weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** One entry per zone the Worker formats: LOCAL_TZ and UTC. */
const ZONE_PARTS = new Map<string, Intl.DateTimeFormat>();

export const fmt = (n: number): string => NUMBER.format(n);

/** A per-day average: one decimal under ten, whole numbers above. */
export function perDay(total: number, dayCount: number): string {
  const avg = dayCount > 0 ? total / dayCount : 0;
  return fmt(avg < 10 ? Math.round(avg * 10) / 10 : Math.round(avg));
}

/** Signed percentage change, or "new" when there was no prior value. */
export function delta(cur: number, prev: number): string {
  if (prev === 0) return cur === 0 ? '0%' : 'new';
  const p = Math.round(((cur - prev) / prev) * 100);
  return `${p > 0 ? '+' : ''}${p}%`;
}

export function pctOf(n: number, total: number): string {
  return total ? `${Math.round((n / total) * 100)}%` : '0%';
}

export function countryName(code: string | null): string {
  if (!code) return 'Unknown';
  try {
    return REGION.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Midnight UTC of a YYYY-MM-DD day or the first of a YYYY-MM month. */
const atUtcMidnight = (label: string): Date => new Date(`${label.length === 7 ? `${label}-01` : label}T00:00:00Z`);

const isHour = (label: string): boolean => label.length === 13;

/** "Sep 7" for a day, "Sep 2026" for a month, "14:00" for a YYYY-MM-DDTHH hour. */
export function shortDate(label: string): string {
  if (isHour(label)) return `${label.slice(11)}:00`;
  return (label.length === 7 ? MONTH_SHORT : DAY_SHORT).format(atUtcMidnight(label));
}

/** Offset of `tz` from UTC in seconds at the instant `at`, via Intl. */
export function zoneOffsetSec(tz: string, at: Date): number {
  let dtf = ZONE_PARTS.get(tz);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    ZONE_PARTS.set(tz, dtf);
  }
  const p: Record<string, number> = {};
  for (const part of dtf.formatToParts(at)) if (part.type !== 'literal') p[part.type] = Number(part.value);
  const asUtc = Date.UTC(p.year ?? 1970, (p.month ?? 1) - 1, p.day ?? 1, p.hour ?? 0, p.minute ?? 0, p.second ?? 0);
  // Intl drops milliseconds, so compare against the whole second.
  const wholeSec = Math.floor(at.valueOf() / 1000) * 1000;
  return Math.round((asUtc - wholeSec) / 1000);
}

/** Calendar day at `at` in a zone with the given offset. */
export function dayInZone(at: Date, offsetSec: number): string {
  return utcDay(new Date(at.valueOf() + offsetSec * 1000));
}

/** Unix seconds at which `day` begins in a zone with the given offset. */
export function dayStartTs(day: string, offsetSec: number): number {
  return Date.parse(`${day}T00:00:00Z`) / 1000 - offsetSec;
}

/** "Singapore (UTC+08:00)" from an IANA name and an offset. */
export function zoneLabel(tz: string, offsetSec: number): string {
  const name = (tz.split('/').pop() ?? tz).replace(/_/g, ' ');
  const a = Math.abs(offsetSec);
  const hh = String(Math.floor(a / 3600)).padStart(2, '0');
  const mm = String(Math.floor((a % 3600) / 60)).padStart(2, '0');
  return `${name} (UTC${offsetSec < 0 ? '-' : '+'}${hh}:${mm})`;
}

export function hhmmInZone(at: Date, offsetSec: number): string {
  return new Date(at.valueOf() + offsetSec * 1000).toISOString().slice(11, 16);
}

/** "Thu, Sep 3, 2026" for a day, "September 2026" for a month,
 *  "Thu, Sep 3, 14:00" for an hour. */
export function longDate(label: string): string {
  if (isHour(label)) return HOUR_LONG.format(new Date(`${label}:00:00Z`));
  return (label.length === 7 ? MONTH_LONG : DAY_LONG).format(atUtcMidnight(label));
}
