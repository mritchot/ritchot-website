/** Version of the stats database schema. The migrations in `stats/migrations/`
 *  set the matching `schema` row in the meta table, and the stats tests fail
 *  until this value equals the latest one. The collector checks the
 *  database's row at each view until it matches once, and records nothing
 *  before that; a mismatch stops recording, never serving. */
export const SCHEMA = '2';
