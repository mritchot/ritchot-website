import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const migrations = new URL('../migrations/', import.meta.url);

/** A D1 stand-in that runs the SQL: SQLite in memory with the migrations
 *  applied and `rows` stored, each a page view of "/" by visitor "a" unless
 *  it says otherwise. `at` is a UTC time in ISO form. `sql` is the database,
 *  and `read` the number of rows each batched statement answered with. */
export function sqliteDb(rows = []) {
  const sql = new DatabaseSync(':memory:');
  for (const file of readdirSync(migrations).sort()) sql.exec(readFileSync(new URL(file, migrations), 'utf8'));
  const insert = sql.prepare('INSERT INTO views (ts, day, kind, path, visitor, referrer, browser, country, crawler) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  sql.exec('BEGIN');
  for (const { at, kind = 'page', path = '/', visitor = 'a', referrer = null, crawler = 0 } of rows) {
    insert.run(Math.floor(Date.parse(at) / 1000), at.slice(0, 10), kind, path, visitor, referrer, 'Chrome', 'SG', crawler);
  }
  sql.exec('COMMIT');
  const statement = (text, args = []) => {
    const all = async () => ({ results: sql.prepare(text).all(...args).map((r) => ({ ...r })) });
    return { text, bind: (...next) => statement(text, next), all, run: all };
  };
  const read = [];
  const batch = async (list) => {
    const answers = await Promise.all(list.map((s) => s.all()));
    read.push(...answers.map((a) => a.results.length));
    return answers;
  };
  return { sql, read, prepare: (text) => statement(text), batch };
}
