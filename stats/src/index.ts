/** Entry module. Only the default handler is exported: the runtime treats
 *  every named export here as a Worker entrypoint. Fonts, CSS, theme.js,
 *  contents.js, the favicon and the touch icon are static assets and never reach this
 *  code. */
import { ownVisitCookie, verifyAccess } from './access.ts';
import { runCron } from './cron.ts';
import type { Env } from './env.ts';
import { loadNewsletter } from './newsletter.ts';
import { loadDashboard, periodFor } from './queries.ts';
import { renderDashboard, type Tz } from './render.ts';
import type { RangeKey } from './types.ts';
import { dayInZone, zoneLabel, zoneOffsetSec } from './util.ts';

const HEADERS: Record<string, string> = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-robots-tag': 'noindex, nofollow',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'permissions-policy':
    'accelerometer=(), autoplay=(), browsing-topics=(), camera=(), display-capture=(), encrypted-media=(), fullscreen=(), gamepad=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), picture-in-picture=(), publickey-credentials-get=(), screen-wake-lock=(), serial=(), usb=(), web-share=(), xr-spatial-tracking=()',
};

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== '/') return new Response('Not found', { status: 404, headers: HEADERS });
    if (!(await verifyAccess(request, env))) return new Response('Forbidden', { status: 403, headers: HEADERS });

    const r = url.searchParams.get('r');
    const range: RangeKey = r === '24h' || r === '7' || r === '90' || r === 'all' ? r : '30';
    const tz: Tz = url.searchParams.get('tz') === 'utc' ? 'utc' : 'local';
    const now = new Date();
    const localOffset = zoneOffsetSec(env.LOCAL_TZ, now);
    const localLabel = zoneLabel(env.LOCAL_TZ, localOffset);
    const offset = tz === 'utc' ? 0 : localOffset;
    const today = dayInZone(now, offset);
    const nowSec = Math.floor(now.valueOf() / 1000);
    const { cur, prev } = periodFor(range, today, nowSec, offset);
    const [dash, newsletter] = await Promise.all([
      loadDashboard(
        env.STATS,
        cur,
        prev,
        range === 'all' ? 'month' : range === '24h' ? 'hour' : 'day',
        today,
        offset,
        tz === 'utc' ? 'UTC' : localLabel,
      ),
      loadNewsletter(env, cur, prev, offset),
    ]);
    return new Response(renderDashboard(dash, range, env.SITE_HOST, today, tz, localLabel, nowSec, newsletter), {
      headers: { ...HEADERS, 'content-type': 'text/html; charset=utf-8', 'set-cookie': ownVisitCookie(env.SITE_HOST) },
    });
  },

  async scheduled(controller, env, ctx): Promise<void> {
    ctx.waitUntil(runCron(controller.cron, env, new Date()));
  },
} satisfies ExportedHandler<Env>;
