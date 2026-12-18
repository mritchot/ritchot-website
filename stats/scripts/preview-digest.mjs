#!/usr/bin/env node
// Renders the weekly digest from the local D1 into preview/ and sends
// nothing: it makes the cron's loadDashboard and weeklyMail calls, never
// touches the mail binding, and writes no rows. Run `npm run migrate:local`
// and `npm run seed:local` first.
//
//   npm run preview:digest               the mail the cron would send now
//   npm run preview:digest -- 2026-12-10 the mail the cron sends at 00:00 UTC
//                                        on that date
//
// Writes digest.html, digest.txt, and digest.eml, the whole message, which
// Apple Mail opens in its own light or dark theme.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import { weeklyMail } from '../src/digest.ts';
import { mime } from '../src/mime.ts';
import { loadDashboard } from '../src/queries.ts';
import { addDays, dayInZone, zoneLabel, zoneOffsetSec } from '../src/util.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv[2];
const at = arg ? new Date(`${arg}T00:00:00Z`) : new Date();
// a real calendar date only: 2026-13-45 and 2026-02-30 fail the round trip
if (arg !== undefined && !(/^\d{4}-\d{2}-\d{2}$/.test(arg) && !Number.isNaN(at.valueOf()) && at.toISOString().startsWith(arg))) {
  console.error('preview-digest: give the send date as YYYY-MM-DD, or nothing for today.');
  process.exit(1);
}

// local bindings only, even if wrangler.jsonc later marks one remote
const proxy = await getPlatformProxy({ configPath: join(root, 'wrangler.jsonc'), remoteBindings: false });
try {
  const env = proxy.env;
  const offset = zoneOffsetSec(env.LOCAL_TZ, at);
  // as the cron reads it: the local day at the send time, which west of UTC
  // is the day before the date given
  const today = dayInZone(at, offset);
  // the cron's window: the seven local days before that day, against the
  // seven before those
  const cur = { since: addDays(today, -7), until: today };
  const prev = { since: addDays(today, -14), until: addDays(today, -7) };
  const dash = await loadDashboard(env.STATS, cur, prev, 'day', today, offset, zoneLabel(env.LOCAL_TZ, offset));
  const mail = weeklyMail(dash, env.SITE_HOST, env.DASHBOARD_URL, at);
  const raw = mime({ from: env.EMAIL_FROM, fromName: `${env.SITE_HOST} stats`, to: 'preview@invalid', ...mail });

  const out = join(root, 'preview');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'digest.html'), mail.html);
  writeFileSync(join(out, 'digest.txt'), `${mail.subject}\n\n${mail.text}\n`);
  writeFileSync(join(out, 'digest.eml'), raw);
  const kb = (Buffer.byteLength(mail.html) / 1024).toFixed(1);
  console.log(`${mail.subject}\nHTML ${kb} KB (Gmail clips past 102 KB). Wrote preview/digest.html, digest.txt, digest.eml.`);
} finally {
  await proxy.dispose();
}
