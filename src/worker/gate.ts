/** The global gate on calls to Buttondown from the signup endpoint
 *  (./subscribe.ts). It allows at most MINUTE_LIMIT calls in any rolling
 *  minute and DAY_LIMIT calls in a UTC day, across every Cloudflare location,
 *  because one Durable Object (SubscribeGate) holds it. The day's count and
 *  the times of the last minute's calls live in the object's durable
 *  storage, so neither resets when the runtime drops the object from memory,
 *  which it does after about ten idle seconds. The gate never sees the
 *  address, and it counts a call before the call is made, whatever
 *  Buttondown answers.
 *  Workers types appear only in type positions, so the file also runs under
 *  node:test with --experimental-strip-types. */

export const MINUTE_LIMIT = 5;
// Below Buttondown's limit of 100 new subscribers a day through the API.
export const DAY_LIMIT = 80;
const MINUTE_MS = 60_000;
const KEY = 'gate';

/** The gate as stored: the UTC date, the calls taken on it, and when each
 *  call in the last minute was taken, in milliseconds (at most MINUTE_LIMIT
 *  of them). */
export interface GateState {
  day: string;
  count: number;
  recent: number[];
}

/** The part of Durable Object storage the gate uses. */
export interface GateStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: GateState): Promise<void>;
}

export class Gate {
  #storage: GateStorage;
  #now: () => number;
  /** The stored state, read on the first take and kept in step with each
   *  write. This instance is the only writer, so the copy stays current. */
  #state: GateState | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(storage: GateStorage, now: () => number) {
    this.#storage = storage;
    this.#now = now;
  }

  /** Takes one call when both limits allow it: true to go on, false to
   *  refuse. Calls run one at a time, so two cannot both take the last
   *  slot. Rejects when storage fails, and then takes nothing. */
  take(): Promise<boolean> {
    const run = this.#queue.then(() => this.#take());
    this.#queue = run.catch(() => {});
    return run;
  }

  async #take(): Promise<boolean> {
    const now = this.#now();
    const state = (this.#state ??= await this.#load());
    const recent = state.recent.filter((t) => now - t < MINUTE_MS);
    if (recent.length >= MINUTE_LIMIT) return false;
    const day = new Date(now).toISOString().slice(0, 10);
    const count = state.day === day ? state.count : 0;
    if (count >= DAY_LIMIT) return false;
    const next = { day, count: count + 1, recent: [...recent, now] };
    await this.#storage.put(KEY, next);
    this.#state = next;
    return true;
  }

  async #load(): Promise<GateState> {
    const saved = (await this.#storage.get(KEY)) as Partial<GateState> | undefined;
    return { day: saved?.day ?? '', count: saved?.count ?? 0, recent: saved?.recent ?? [] };
  }
}

/** The Durable Object that holds the one gate. The Worker reaches a single
 *  instance through the SUBSCRIBE_GATE binding with idFromName('global').
 *  Each request takes one call: 204 to go on, 429 to refuse. The Worker's
 *  main module (./index.ts) exports the class, as the runtime requires. */
export class SubscribeGate implements DurableObject {
  #gate: Gate;

  constructor(state: DurableObjectState, _env: unknown) {
    this.#gate = new Gate(state.storage, () => Date.now());
  }

  async fetch(): Promise<Response> {
    return new Response(null, { status: (await this.#gate.take()) ? 204 : 429 });
  }
}
