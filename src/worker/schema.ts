/** Version of the stats database schema. The migrations in `stats/migrations/`
 *  set the matching `schema` row in the meta table, and the stats tests fail
 *  until this value equals the latest one. The collector writes only while
 *  the database's row matches; a mismatch stops recording, never serving. */
export const SCHEMA = '2';
