-- ritchot-stats, migration 2: drop the two indexes no query uses. Every
-- SELECT filters on (kind, ts), which views_kind_ts serves; nothing filters
-- on day or leads with path, so these cost two B-tree inserts per view for
-- nothing. Index-only change: the `schema` row and the collector's SCHEMA
-- constant stay at 1 (ruling 08-09-2026).
DROP INDEX IF EXISTS views_kind_day;
DROP INDEX IF EXISTS views_path_day;
