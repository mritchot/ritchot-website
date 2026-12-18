export interface Env {
  STATS: D1Database;
  ASSETS: Fetcher;
  EMAIL: SendEmail;
  SITE_HOST: string;
  /** IANA zone for the local view and the digests, e.g. Asia/Singapore. */
  LOCAL_TZ: string;
  DASHBOARD_URL: string;
  EMAIL_FROM: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  SPIKE_MIN?: string;
  SPIKE_FACTOR?: string;
  /** Secret: the verified Email Routing destination that receives mail. */
  DIGEST_TO?: string;
  /** `.dev.vars` only: skips Access and logs mail instead of sending it. */
  DEV?: string;
}
