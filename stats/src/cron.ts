import { detectSpikes, spikeMail, weeklyMail } from './digest.ts';
import { sendMail } from './email.ts';
import type { Env } from './env.ts';
import { deleteOldViews, loadDashboard, loadHour, markAlerted, markCrawlers } from './queries.ts';
import { addDays, dayInZone, dayStartTs, hhmmInZone, utcDay, zoneLabel, zoneOffsetSec } from './util.ts';

// Matched against the trigger string, so it must equal wrangler.jsonc exactly.
export const WEEKLY = '0 0 * * THU';
export const HOURLY = '5 * * * *';

/** The most spike mails one UTC day sends. */
const SPIKE_MAILS = 5;

export async function runCron(cron: string, env: Env, now: Date): Promise<void> {
  const offset = zoneOffsetSec(env.LOCAL_TZ, now);
  const label = zoneLabel(env.LOCAL_TZ, offset);
  // Mark crawler rows from yesterday's UTC day onward before either job
  // reads, so a burst late in that day, after its last run, is caught too. A
  // burst split by midnight UTC falls in two visitor-days, each judged alone.
  // A failure is logged and never stops the mail.
  try {
    await markCrawlers(env.STATS, Math.floor(now.valueOf() / 1000) - 86400);
  } catch (err) {
    console.error('stats: crawler marking failed', err);
  }
  if (cron === WEEKLY) {
    // Retention: rows older than RETENTION_DAYS go before the digest reads.
    // A failure is logged and never stops the digest.
    try {
      await deleteOldViews(env.STATS, Math.floor(now.valueOf() / 1000));
    } catch (err) {
      console.error('stats: retention delete failed', err);
    }
    // Thursday 00:00 UTC, which is Thursday morning in the local zone: the
    // seven full local days Thursday to Wednesday, against the seven before.
    const today = dayInZone(now, offset);
    const cur = { since: addDays(today, -7), until: today };
    const prev = { since: addDays(today, -14), until: addDays(today, -7) };
    const dash = await loadDashboard(env.STATS, cur, prev, 'day', today, offset, label);
    await sendMail(env, weeklyMail(dash, env.SITE_HOST, env.DASHBOARD_URL));
    return;
  }
  if (cron === HOURLY) {
    const end = Math.floor(now.valueOf() / 1000 / 3600) * 3600;
    const start = end - 3600;
    const nowSec = Math.floor(now.valueOf() / 1000);
    const { stats, lastAlerts } = await loadHour(env.STATS, start, end);
    const spikes = detectSpikes(stats, lastAlerts, nowSec, {
      min: Number(env.SPIKE_MIN ?? 20),
      factor: Number(env.SPIKE_FACTOR ?? 5),
      cooldownSec: 24 * 3600,
    });
    if (!spikes.length) return;
    // The pages of one mail share its time in the alerts table, and the
    // cooldown keeps a page out of a second mail that day, so the distinct
    // times since midnight UTC count the mails sent.
    const midnight = dayStartTs(utcDay(now), 0);
    const sent = new Set([...lastAlerts.values()].filter((ts) => ts >= midnight)).size;
    if (sent >= SPIKE_MAILS) {
      console.warn(`stats: ${sent} spike mails sent today (UTC); pages not mailed: ${spikes.length}`);
      return;
    }
    const hourStart = new Date(start * 1000);
    const mail = spikeMail(
      spikes,
      env.SITE_HOST,
      env.DASHBOARD_URL,
      hourStart,
      `${hhmmInZone(hourStart, offset)} ${label}`,
    );
    await sendMail(env, mail);
    await markAlerted(
      env.STATS,
      spikes.map((s) => s.path),
      nowSec,
    );
    return;
  }
  console.warn(`stats: unknown cron ${cron}`);
}
