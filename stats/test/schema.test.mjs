import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { SCHEMA } from '../../src/worker/schema.ts';

const migrations = new URL('../migrations/', import.meta.url);

test("the collector's SCHEMA matches the schema row the latest migration sets", () => {
  let latest;
  for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort()) {
    const set = readFileSync(new URL(file, migrations), 'utf8').match(/\('schema',\s*'(\d+)'\)/);
    if (set) latest = set[1];
  }
  assert.ok(latest, 'no migration sets the schema row');
  assert.equal(SCHEMA, latest);
});
