import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  countryName,
  dayInZone,
  dayStartTs,
  days,
  delta,
  esc,
  fmt,
  groupVisitors,
  hhmmInZone,
  hours,
  longDate,
  months,
  pctOf,
  perDay,
  shortDate,
  zoneLabel,
  zoneOffsetSec,
} from '../src/util.ts';

test('addDays crosses month and year boundaries in UTC', () => {
  assert.equal(addDays('2026-08-31', 1), '2026-09-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
});

test('days is half-open', () => {
  assert.deepEqual(days('2026-09-05', '2026-09-08'), ['2026-09-05', '2026-09-06', '2026-09-07']);
  assert.deepEqual(days('2026-09-05', '2026-09-05'), []);
});

test('hours is half-open and labels each hour in the display zone', () => {
  const start = Date.parse('2026-10-08T22:00:00Z') / 1000;
  assert.deepEqual(hours(start, start + 3 * 3600, 8 * 3600), ['2026-10-09T06', '2026-10-09T07', '2026-10-09T08']);
  assert.deepEqual(hours(start, start + 3 * 3600, 0), ['2026-10-08T22', '2026-10-08T23', '2026-10-09T00']);
  assert.deepEqual(hours(start, start, 0), []);
});

test('months is inclusive on both ends, empty when reversed', () => {
  assert.deepEqual(months('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.deepEqual(months('2026-03', '2026-02'), []);
});

test('delta reports signed percent, or new when there was nothing before', () => {
  assert.equal(delta(120, 100), '+20%');
  assert.equal(delta(80, 100), '-20%');
  assert.equal(delta(5, 0), 'new');
  assert.equal(delta(0, 0), '0%');
});

test('esc covers the five HTML metacharacters and does not skip an existing entity', () => {
  assert.equal(esc('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
  assert.equal(esc('&lt;'), '&amp;lt;');
});

test('fmt groups thousands; pctOf rounds and survives a zero total', () => {
  assert.equal(fmt(1234567), '1,234,567');
  assert.equal(pctOf(1, 3), '33%');
  assert.equal(pctOf(5, 0), '0%');
});

test('countryName names known codes and passes the rest through', () => {
  assert.equal(countryName('SG'), 'Singapore');
  assert.equal(countryName(null), 'Unknown');
  assert.equal(countryName('XX'), 'XX');
  assert.equal(countryName('T1'), 'T1');
});

test('shortDate handles days and months', () => {
  assert.equal(shortDate('2026-09-07'), 'Sep 7');
  assert.equal(shortDate('2026-09'), 'Sep 2026');
  assert.equal(shortDate('2026-09-07T05'), '05:00');
});

test('zone helpers: Singapore is fixed +8, UTC is 0, day boundaries shift with the offset', () => {
  const at = new Date('2026-09-07T20:30:00Z');
  assert.equal(zoneOffsetSec('Asia/Singapore', at), 8 * 3600);
  assert.equal(zoneOffsetSec('UTC', at), 0);
  assert.equal(zoneOffsetSec('Asia/Singapore', new Date('2026-09-07T20:30:00.750Z')), 8 * 3600);
  assert.equal(zoneOffsetSec('America/New_York', at), -4 * 3600);
  assert.equal(dayInZone(at, 8 * 3600), '2026-09-08');
  assert.equal(dayInZone(at, 0), '2026-09-07');
  assert.equal(dayStartTs('2026-09-08', 8 * 3600), Date.parse('2026-09-07T16:00:00Z') / 1000);
  assert.equal(zoneLabel('Asia/Singapore', 8 * 3600), 'Singapore (UTC+08:00)');
  assert.equal(zoneLabel('America/New_York', -4 * 3600), 'New York (UTC-04:00)');
});

test('zone helpers: daylight saving and half-hour offsets, and the hour in a zone', () => {
  const jan = new Date('2026-01-15T12:00:00Z');
  assert.equal(zoneOffsetSec('America/New_York', jan), -5 * 3600);
  assert.equal(zoneOffsetSec('Asia/Kolkata', jan), 19800);
  assert.equal(zoneLabel('Asia/Kolkata', 19800), 'Kolkata (UTC+05:30)');
  assert.equal(hhmmInZone(new Date('2026-09-07T18:30:00Z'), 28800), '02:30');
});

test('longDate names the weekday and year for a day, the month name for a month', () => {
  assert.equal(longDate('2026-09-03'), 'Thu, Sep 3, 2026');
  assert.equal(longDate('2026-09'), 'September 2026');
  assert.equal(longDate('2026-09-03T14'), 'Thu, Sep 3, 14:00');
});

test('groupVisitors: rows become visitor-days, newest first, capped', () => {
  const row = (day, visitor, ts, path, extra = {}) => ({ day, visitor, ts, kind: 'page', path, referrer: null, browser: 'Chrome', country: 'SG', ...extra });
  const rows = [
    row('2026-10-11', 'a', 100, '/', { referrer: 'google.com' }),
    row('2026-10-11', 'b', 150, '/about/'),
    row('2026-10-11', 'a', 200, '/writing/'),
    row('2026-10-12', 'a', 90000, '/', { referrer: 'x.com' }),
    row('2026-10-12', 'c', 95000, '/resume.pdf', { kind: 'doc' }),
    row('2026-10-10', 'd', 10, '/resume.pdf', { kind: 'doc', referrer: 'bing.com' }),
    row('2026-10-10', 'd', 20, '/'),
  ];
  // pages before these rows: b's came from LinkedIn, and a's on the second day had no source
  const entries = new Map([['2026-10-11|a', 'google.com'], ['2026-10-11|b', 'linkedin.com'], ['2026-10-12|a', ''], ['2026-10-10|d', '']]);
  const days = groupVisitors(rows, 10, entries);
  assert.deepEqual(days.map((d) => d.first), [90000, 150, 100, 10]);
  assert.deepEqual(days[2].steps.map((s) => s.path), ['/', '/writing/']);
  // a download that opens a visitor-day gives its source when the first page has none
  assert.deepEqual(days.map((d) => d.referrer), [null, 'linkedin.com', 'google.com', 'bing.com']);
  assert.equal(groupVisitors(rows, 2, entries).length, 2);
  // a download with no page view that day is not a visitor
  assert.ok(!days.some((d) => d.steps.every((s) => s.kind === 'doc')));
});

test('perDay: one decimal under ten, whole numbers above, zero days safe', () => {
  assert.equal(perDay(70, 3), '23');
  assert.equal(perDay(7, 3), '2.3');
  assert.equal(perDay(5, 0), '0');
});
