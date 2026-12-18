-- ritchot-stats schema, version 2: a crawler flag on views. A visitor-day
-- with three page views within 3 seconds is a crawler; its page and document
-- rows carry crawler = 1 and every figure leaves them out. The hourly cron
-- marks new rows (markCrawlers in src/queries.ts); this migration marks the
-- history once. Feed rows are never marked. The collector's INSERT names its
-- columns, so it writes crawler = 0 by default; its SCHEMA constant moves to
-- 2 with this migration.
ALTER TABLE views ADD COLUMN crawler INTEGER NOT NULL DEFAULT 0;

UPDATE views SET crawler = 1
WHERE kind IN ('page', 'doc')
  AND day || '|' || visitor IN (
    SELECT day || '|' || visitor FROM (
      SELECT day, visitor, ts - LAG(ts, 2) OVER (PARTITION BY day, visitor ORDER BY ts) AS gap
      FROM views WHERE kind = 'page'
    ) WHERE gap <= 3
  );

INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '2');
