-- ritchot-stats schema, version 1. Owned by this repo; the collector in
-- ritchot-website/src/worker/ checks the `schema` row before writing.
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '1');

-- One row per counted request. `visitor` is a 16-hex-character hash salted
-- per UTC day, so it identifies a browser within a day and nothing across
-- days. `referrer` is the external referring host, NULL for direct.
CREATE TABLE IF NOT EXISTS views (
  id       INTEGER PRIMARY KEY,
  ts       INTEGER NOT NULL,   -- unix seconds
  day      TEXT    NOT NULL,   -- YYYY-MM-DD, UTC
  kind     TEXT    NOT NULL,   -- page | feed | doc
  path     TEXT    NOT NULL,
  visitor  TEXT    NOT NULL,
  referrer TEXT,
  browser  TEXT    NOT NULL,
  country  TEXT
);
CREATE INDEX IF NOT EXISTS views_kind_day  ON views (kind, day);
CREATE INDEX IF NOT EXISTS views_kind_ts   ON views (kind, ts);
CREATE INDEX IF NOT EXISTS views_path_day  ON views (path, day);

-- Spike-alert cooldown: when each path last triggered an email.
CREATE TABLE IF NOT EXISTS alerts (
  path    TEXT PRIMARY KEY,
  last_ts INTEGER NOT NULL
);
