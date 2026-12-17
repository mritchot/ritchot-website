import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY_LIMIT, Gate, MINUTE_LIMIT, SubscribeGate } from '../src/worker/gate.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Memory storage that copies values in and out, as Durable Object storage
 *  does, and yields before each answer so concurrent calls could interleave. */
function memory(stored = new Map()) {
  return {
    stored,
    async get(key) {
      await new Promise((r) => setTimeout(r, 0));
      return structuredClone(stored.get(key));
    },
    async put(key, value) {
      await new Promise((r) => setTimeout(r, 0));
      stored.set(key, structuredClone(value));
    },
  };
}

/** A clock the test moves by hand. */
function clock(iso) {
  let now = Date.parse(iso);
  return {
    now: () => now,
    set: (at) => (now = Date.parse(at)),
    advance: (ms) => (now += ms),
  };
}

/** The day and count the gate stored, without the minute's call times. */
function dayCount(storage) {
  const { day, count } = storage.stored.get('gate');
  return { day, count };
}

/** Takes one call at each offset in milliseconds from the clock's start. */
async function takeAt(gate, time, offsets) {
  const start = time.now();
  const results = [];
  for (const ms of offsets) {
    time.set(new Date(start + ms).toISOString());
    results.push(await gate.take());
  }
  return results;
}

test('limits: five a rolling minute and 80 a UTC day', () => {
  assert.equal(MINUTE_LIMIT, 5);
  assert.equal(DAY_LIMIT, 80);
});

test('minute: allows five calls in a minute and refuses the sixth', async () => {
  const time = clock('2026-12-17T10:00:00.000Z');
  const gate = new Gate(memory(), time.now);
  assert.deepEqual(await takeAt(gate, time, [0, 10, 20, 30, 40].map((s) => s * SECOND)), [true, true, true, true, true]);
  assert.equal(await gate.take(), false);
  time.advance(10 * SECOND); // 50 s after the first call
  assert.equal(await gate.take(), false);
});

test('minute: the window rolls, freeing one slot as each call turns a minute old', async () => {
  const time = clock('2026-12-17T10:00:00.000Z');
  const storage = memory();
  const gate = new Gate(storage, time.now);
  await takeAt(gate, time, [0, 10, 20, 30, 40].map((s) => s * SECOND));
  const start = Date.parse('2026-12-17T10:00:00.000Z');
  time.set(new Date(start + MINUTE - 1).toISOString());
  assert.equal(await gate.take(), false);
  // The call at 0 s leaves the window at 60 s; the one at 10 s is still in it.
  time.set(new Date(start + MINUTE).toISOString());
  assert.equal(await gate.take(), true);
  assert.equal(await gate.take(), false);
  time.set(new Date(start + MINUTE + 10 * SECOND).toISOString());
  assert.equal(await gate.take(), true);
  // Refusals take nothing: seven calls were allowed. Storage keeps only the
  // calls still inside the minute.
  assert.deepEqual(storage.stored.get('gate'), {
    day: '2026-12-17',
    count: 7,
    recent: [20, 30, 40, 60, 70].map((s) => start + s * SECOND),
  });
});

test('day: refuses past 80 calls in a UTC day and allows again on the next UTC day', async () => {
  const time = clock('2026-12-17T23:00:00.000Z');
  const storage = memory();
  const gate = new Gate(storage, time.now);
  // Four calls a minute stays under the minute limit.
  const offsets = Array.from({ length: DAY_LIMIT + 1 }, (_, i) => i * 15 * SECOND);
  const results = await takeAt(gate, time, offsets);
  assert.deepEqual(results, [...Array(DAY_LIMIT).fill(true), false]);
  assert.deepEqual(dayCount(storage), { day: '2026-12-17', count: DAY_LIMIT });
  // Still refused at the last moment of the UTC day, with the minute clear.
  time.set('2026-12-17T23:59:59.999Z');
  assert.equal(await gate.take(), false);
  // Midnight UTC starts a new count.
  time.set('2026-12-18T00:00:00.000Z');
  assert.equal(await gate.take(), true);
  assert.deepEqual(dayCount(storage), { day: '2026-12-18', count: 1 });
});

test('day: the date is UTC, not the local date of any location', async () => {
  // 07:30 on 18 December in Singapore is still 17 December in UTC.
  const time = clock('2026-12-17T23:30:00.000Z');
  const storage = memory(new Map([['gate', { day: '2026-12-17', count: DAY_LIMIT, recent: [] }]]));
  const gate = new Gate(storage, time.now);
  assert.equal(await gate.take(), false);
  // A count saved under an earlier day does not carry over.
  const old = memory(new Map([['gate', { day: '2026-12-16', count: DAY_LIMIT, recent: [] }]]));
  assert.equal(await new Gate(old, time.now).take(), true);
  assert.deepEqual(dayCount(old), { day: '2026-12-17', count: 1 });
});

test('eviction: a new instance on the same storage keeps the day count and the minute', async () => {
  const time = clock('2026-12-17T08:00:00.000Z');
  const storage = memory();
  const first = new Gate(storage, time.now);
  const offsets = Array.from({ length: DAY_LIMIT }, (_, i) => i * 15 * SECOND);
  assert.ok((await takeAt(first, time, offsets)).every(Boolean));
  // The object is evicted and rebuilt; only storage survives.
  time.advance(10 * MINUTE);
  const second = new Gate(storage, time.now);
  assert.equal(await second.take(), false);
  assert.deepEqual(dayCount(storage), { day: '2026-12-17', count: DAY_LIMIT });

  // Within a minute, a new instance still counts the calls the old one took.
  const partial = memory();
  const a = new Gate(partial, time.now);
  for (let i = 0; i < 3; i += 1) assert.equal(await a.take(), true);
  const b = new Gate(partial, time.now);
  for (let i = 3; i < MINUTE_LIMIT; i += 1) assert.equal(await b.take(), true);
  assert.equal(await b.take(), false);
  assert.equal(await new Gate(partial, time.now).take(), false);
  time.advance(MINUTE);
  assert.equal(await new Gate(partial, time.now).take(), true);
  assert.deepEqual(dayCount(partial), { day: '2026-12-17', count: MINUTE_LIMIT + 1 });
});

test('eviction: a rebuild after each idle gap still allows only five a minute', async () => {
  // The runtime drops an idle object from memory after about ten seconds,
  // so here the object is rebuilt before every burst.
  const time = clock('2026-12-17T10:00:00.000Z');
  const start = time.now();
  const storage = memory();
  const allowedAt = [];
  for (let burst = 0; burst < 20; burst += 1) {
    const gate = new Gate(storage, time.now);
    for (let i = 0; i < MINUTE_LIMIT + 1; i += 1) {
      if (await gate.take()) allowedAt.push(time.now() - start);
      time.advance(100);
    }
    time.advance(11 * SECOND);
  }
  for (const at of allowedAt) {
    assert.ok(allowedAt.filter((t) => t >= at && t < at + MINUTE).length <= MINUTE_LIMIT, `window from ${at} ms`);
  }
  assert.equal(allowedAt.filter((t) => t < MINUTE).length, MINUTE_LIMIT);
});

test('concurrency: calls that arrive together cannot pass the limit', async () => {
  const time = clock('2026-12-17T10:00:00.000Z');
  const storage = memory();
  const gate = new Gate(storage, time.now);
  const results = await Promise.all(Array.from({ length: 12 }, () => gate.take()));
  assert.equal(results.filter(Boolean).length, MINUTE_LIMIT);
  assert.deepEqual(results, [...Array(MINUTE_LIMIT).fill(true), ...Array(12 - MINUTE_LIMIT).fill(false)]);
  assert.deepEqual(dayCount(storage), { day: '2026-12-17', count: MINUTE_LIMIT });

  // At the day limit, too.
  const full = memory(new Map([['gate', { day: '2026-12-17', count: DAY_LIMIT - 2, recent: [] }]]));
  const late = new Gate(full, time.now);
  const lateResults = await Promise.all(Array.from({ length: 4 }, () => late.take()));
  assert.equal(lateResults.filter(Boolean).length, 2);
  assert.deepEqual(dayCount(full), { day: '2026-12-17', count: DAY_LIMIT });
});

test('failure: a storage error rejects, takes nothing, and leaves the gate working', async () => {
  const time = clock('2026-12-17T10:00:00.000Z');
  const storage = memory();
  let broken = true;
  const flaky = {
    get: storage.get,
    async put(key, value) {
      if (broken) throw new Error('storage failed');
      return storage.put(key, value);
    },
  };
  const gate = new Gate(flaky, time.now);
  await assert.rejects(gate.take(), /storage failed/);
  await assert.rejects(gate.take(), /storage failed/);
  broken = false;
  // The failed calls used no slot in the minute or the day.
  for (let i = 0; i < MINUTE_LIMIT; i += 1) assert.equal(await gate.take(), true);
  assert.equal(await gate.take(), false);
  assert.deepEqual(dayCount(storage), { day: '2026-12-17', count: MINUTE_LIMIT });
});

test('SubscribeGate: answers 204 to go on and 429 to refuse, on the object state storage', async () => {
  const storage = memory();
  const object = new SubscribeGate({ storage }, {});
  const statuses = [];
  for (let i = 0; i < MINUTE_LIMIT + 1; i += 1) {
    const res = await object.fetch(new Request('https://gate/', { method: 'POST' }));
    assert.equal(res.body, null);
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, [...Array(MINUTE_LIMIT).fill(204), 429]);
  // The wrapper reads the runtime clock.
  assert.match(storage.stored.get('gate').day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(storage.stored.get('gate').count, MINUTE_LIMIT);
  // A storage failure surfaces as a rejection, which the Worker reads as a refusal.
  const failing = new SubscribeGate({ storage: { get: async () => undefined, put: async () => { throw new Error('storage failed'); } } }, {});
  await assert.rejects(failing.fetch(new Request('https://gate/', { method: 'POST' })), /storage failed/);
});
