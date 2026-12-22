#!/usr/bin/env node
// Fills the local D1 database with 45 days of synthetic traffic so the
// dashboard and the digests can be exercised without production data.
// Deterministic: the same rows every run.
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

let seed = 20260907;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (arr, weights) => {
  let r = rnd() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < arr.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return arr[i];
  }
  return arr[arr.length - 1];
};
const hex = () => Array.from({ length: 16 }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join('');

const pages = ['/', '/writing/', '/writing/on-writing-and-an-mit-study/', '/writing/i-built-an-ai-literacy-course/', '/about/', '/resume/', '/projects/', '/projects/ai-literacy-platform/'];
const pageW = [30, 10, 25, 20, 8, 12, 5, 6];
const refs = [null, 'google.com', 'news.ycombinator.com', 'linkedin.com', 'duckduckgo.com', 'bing.com', 'x.com'];
const refW = [45, 25, 6, 10, 5, 4, 5];
const browsers = ['Chrome', 'Safari', 'Firefox', 'Edge', 'Brave', 'Samsung Internet', 'Other'];
const browserW = [48, 30, 10, 6, 3, 2, 1];
const countries = ['SG', 'US', 'GB', 'CA', 'AU', 'DE', 'IN', 'JP'];
const countryW = [35, 25, 10, 10, 6, 5, 5, 4];

const rows = [];
const now = Date.now();
const dayMs = 86400000;
for (let d = 44; d >= 0; d -= 1) {
  const dayStart = Math.floor((now - d * dayMs) / dayMs) * dayMs;
  const day = new Date(dayStart).toISOString().slice(0, 10);
  const weekday = new Date(dayStart).getUTCDay();
  const base = weekday === 0 || weekday === 6 ? 25 : 45;
  const n = Math.round(base * (0.7 + rnd() * 0.8) + (d === 12 ? 180 : 0));
  const visitors = Array.from({ length: Math.ceil(n * 0.75) }, () => ({ v: hex(), b: pick(browsers, browserW), c: pick(countries, countryW) }));
  for (let i = 0; i < n; i += 1) {
    const vis = visitors[Math.floor(rnd() * visitors.length)];
    const ts = Math.floor((dayStart + rnd() * dayMs) / 1000);
    const path = d === 12 && rnd() < 0.7 ? '/writing/on-writing-and-an-mit-study/' : pick(pages, pageW);
    const ref = d === 12 && path === '/writing/on-writing-and-an-mit-study/' ? 'news.ycombinator.com' : pick(refs, refW);
    rows.push([ts, day, 'page', path, vis.v, ref, vis.b, vis.c]);
  }
  for (let i = 0; i < 18 + Math.floor(rnd() * 8); i += 1) {
    const ts = Math.floor((dayStart + rnd() * dayMs) / 1000);
    rows.push([ts, day, 'feed', pick(['/feed.xml', '/atom.xml', '/feed.json'], [6, 3, 1]), `poller${i % 9}`, null, 'Other', pick(countries, countryW)]);
  }
  for (let i = 0; i < Math.floor(rnd() * 3); i += 1) {
    const ts = Math.floor((dayStart + rnd() * dayMs) / 1000);
    rows.push([ts, day, 'doc', pick(['/resume.pdf', '/docs/ai-literacy-needs-analysis.pdf'], [3, 1]), hex(), null, pick(browsers, browserW), pick(countries, countryW)]);
  }
}
// A burst in the last full clock hour so the spike check has something to find.
const hourEnd = Math.floor(now / 3600000) * 3600;
for (let i = 0; i < 40; i += 1) {
  const ts = hourEnd - 3600 + Math.floor(rnd() * 3600);
  const day = new Date(ts * 1000).toISOString().slice(0, 10);
  rows.push([ts, day, 'page', '/writing/i-built-an-ai-literacy-course/', hex(), i % 3 ? 'news.ycombinator.com' : 'lobste.rs', 'Chrome', 'US']);
}

// The AI literacy course, stored as /courses/ai-literacy/#/route since course
// counting began (41 days of rows). A second generator keeps every row above
// unchanged. Readers move through the course in order and fewer go deeper;
// some read the project page on the main site first, on the same visitor-day.
seed = 20261103;
const COURSE = '/courses/ai-literacy/';
const sectionsIn = [0, 8, 8, 11, 10];
const portfolio = [
  'needs-analysis', 'needs-analysis/problem-statement', 'needs-analysis/learner-persona', 'needs-analysis/action-map',
  'evaluation', 'evaluation/level-1-reaction', 'evaluation/level-3-behavior', 'build', 'build/learning-architecture', 'build/raci',
];
const coursePdfs = ['needs-analysis/learner-persona.pdf', 'needs-analysis/action-map.pdf', 'evaluation/level-2-learning.pdf', 'build/raci.pdf'];
const courseRefs = [null, 'linkedin.com', 'google.com', 'duckduckgo.com', 'x.com'];
const courseRefW = [35, 40, 15, 4, 6];
for (let d = 40; d >= 0; d -= 1) {
  const dayStart = Math.floor((now - d * dayMs) / dayMs) * dayMs;
  const day = new Date(dayStart).toISOString().slice(0, 10);
  const weekday = new Date(dayStart).getUTCDay();
  const base = weekday === 0 || weekday === 6 ? 3 : 7;
  const n = Math.round(base * (0.6 + rnd() * 0.8) + (d === 20 ? 30 : 0));
  for (let i = 0; i < n; i += 1) {
    const v = hex();
    const b = pick(browsers, browserW);
    const c = pick(countries, countryW);
    const ref = d === 20 && rnd() < 0.8 ? 'linkedin.com' : pick(courseRefs, courseRefW);
    let ts = Math.floor((dayStart + rnd() * (dayMs - 4 * 3600000)) / 1000);
    // the course beacon sends the referrer with a visit's first route only
    let firstCourseStep = true;
    const step = (kind, path) => {
      const inCourse = path.startsWith(COURSE);
      rows.push([ts, day, kind, path, v, inCourse && !firstCourseStep ? null : ref, b, c]);
      if (inCourse) firstCourseStep = false;
      ts += 25 + Math.floor(rnd() * 360);
    };
    if (rnd() < 0.2) step('page', '/projects/ai-literacy-platform/');
    if (rnd() < 0.25) {
      // a portfolio reader: the needs analysis, evaluation, and build pages
      const k = 1 + Math.floor(rnd() * 4);
      for (let j = 0; j < k; j += 1) step('page', `${COURSE}#/${pick(portfolio, [4, 2, 2, 1, 3, 1, 1, 2, 1, 1])}`);
      if (rnd() < 0.3) step('doc', `${COURSE}${pick(coursePdfs, [3, 2, 2, 1])}`);
      continue;
    }
    step('page', COURSE);
    if (rnd() < 0.45) continue;
    step('page', `${COURSE}#/pre-assessment`);
    for (let m = 1; m <= 4; m += 1) {
      if (rnd() < (m === 1 ? 0.25 : 0.4)) break;
      step('page', `${COURSE}#/module/${m}`);
      const last = rnd() < 0.55 ? sectionsIn[m] : 1 + Math.floor(rnd() * sectionsIn[m]);
      for (let s = 1; s <= last; s += 1) step('page', `${COURSE}#/module/${m}/section/${s}`);
      if (last < sectionsIn[m]) break;
      if (m === 4) {
        step('page', `${COURSE}#/post-assessment`);
        step('page', `${COURSE}#/thank-you`);
      }
    }
    if (rnd() < 0.3) step('page', `${COURSE}#/dashboard`);
  }
}

// The loops place rows anywhere in today's UTC day; production never holds a
// row after now, so neither does the seed.
const past = rows.filter(([ts]) => ts * 1000 <= now);
const q = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const chunks = [];
for (let i = 0; i < past.length; i += 400) {
  const values = past.slice(i, i + 400).map((r) => `(${r.map(q).join(', ')})`).join(',\n');
  chunks.push(`INSERT INTO views (ts, day, kind, path, visitor, referrer, browser, country) VALUES\n${values};`);
}
mkdirSync('.wrangler', { recursive: true });
writeFileSync('.wrangler/seed.sql', `DELETE FROM views;\nDELETE FROM alerts;\n${chunks.join('\n')}\n`);
const result = spawnSync('npx', ['wrangler', 'd1', 'execute', 'ritchot-stats', '--local', '--file', '.wrangler/seed.sql'], { stdio: 'inherit' });
if (result.status === 0) console.log(`seeded ${past.length} rows`);
process.exit(result.status ?? 1);
