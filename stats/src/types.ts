export type RangeKey = '24h' | '7' | '30' | '90' | 'all';
export type Unit = 'hour' | 'day' | 'month';

/** Half-open window of display-zone days: rows whose ts falls in
 *  [dayStart(since), dayStart(until)), as bounds() in queries.ts builds it.
 *  A null bound is open. `start` and `end`, when set, are exact unix-second
 *  bounds that replace the day bounds; the 24-hour range uses them. */
export interface Period {
  since: string | null;
  until: string | null;
  start?: number;
  end?: number;
}

/** `uniques` is the count of distinct per-day visitor hashes, so across a
 *  multi-day window it is the sum of daily uniques, not deduplicated people. */
export interface Totals {
  views: number;
  uniques: number;
}

export interface Point extends Totals {
  label: string;
}

export interface PathRow extends Totals {
  path: string;
}

export interface NameRow extends Totals {
  name: string;
}

/** One section of the site. Figures count page rows; `doc` and `docs` count
 *  download rows. */
export interface SectionStats {
  page: Totals;
  doc: Totals;
  /** The same totals over the prior period, or null when there is none. */
  prev: Totals | null;
  series: Point[];
  /** Every path, most visitors first. */
  pages: PathRow[];
  referrers: NameRow[];
  docs: PathRow[];
  allTime: Totals & { firstDay: string | null };
}

/** A part of the course in course order: a page, a module with its sections,
 *  or one of the decision-maker series. */
export interface PartRow extends Totals {
  key: string;
  label: string;
  group: 'course' | 'decision' | 'other';
}

/** Visitor-days per section of one module. `cells[i]` is section i + 1. */
export interface ModuleRow {
  module: number;
  name: string;
  cells: number[];
}

/** A country, browser or source, with the visitor-days that opened any page
 *  beyond the homepage. */
export interface ReaderRow extends NameRow {
  engaged: number;
}

/** Everything the dashboard shows, from loadDashboard. */
export interface Dashboard {
  period: Period;
  unit: Unit;
  total: {
    page: Totals;
    doc: Totals;
    prev: Totals | null;
    series: Point[];
    allTime: Totals & { firstDay: string | null };
  };
  /** The main website, everything outside the course: what it shows. */
  site: Pick<SectionStats, 'pages' | 'docs'>;
  course: SectionStats & { parts: PartRow[]; modules: ModuleRow[] };
  /** Visitor-days with page views in both sections. */
  both: number;
  /** Visitor-days that opened any page beyond the homepage. */
  engaged: number;
  /** Where each visitor-day came from: the referrer of its first page in
   *  either section, '' when the browser named none. */
  sources: ReaderRow[];
  countries: ReaderRow[];
  browsers: ReaderRow[];
  /** Page views and visitor-days the crawler rule left out of the period. */
  crawl: Totals;
  zoneLabel: string;
  offsetSec: number;
  /** The latest visitor-days in the period, newest first. */
  visitors: VisitorDay[];
  /** The period reached TRAIL_LIMIT rows, so its oldest rows are left out. */
  capped: boolean;
}

/** The newsletter's figures from Buttondown. Joined counts readers who started
 *  to get the newsletter in the period, left those who stopped. */
export interface Newsletter {
  /** Readers who get the newsletter now, whatever the period. */
  active: number;
  /** Signups not yet confirmed by email, now. */
  unconfirmed: number;
  joined: number;
  left: number;
  prev: { joined: number; left: number } | null;
  /** Unix second from which joins and departures count, or null for all. */
  since: number | null;
}

/** One page view or download in a visitor's day, as stored. */
export interface TrailRow {
  day: string;
  visitor: string;
  ts: number;
  kind: string;
  path: string;
  referrer: string | null;
  browser: string;
  country: string | null;
}

/** One visitor's day: where they arrived from and what they opened, in
 *  order. The visitor hash itself never leaves the server. */
export interface VisitorDay {
  first: number;
  country: string | null;
  referrer: string | null;
  steps: { ts: number; kind: string; path: string }[];
}

export interface HourStat {
  path: string;
  views: number;
  uniques: number;
  /** Mean views per hour over the seven days before the hour. */
  baseline: number;
  referrers: { name: string; views: number }[];
}

export interface SpikeConfig {
  min: number;
  factor: number;
  cooldownSec: number;
}
