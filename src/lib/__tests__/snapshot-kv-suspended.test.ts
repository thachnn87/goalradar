/**
 * 2026-12-03 (INC KV suspension) — cold /match/[id] renders took ~14.5 s in
 * Production while Upstash rejected every command. Vercel logs showed the
 * snapshot build lock treating a KV *error* as lock contention (3 s sleep) and
 * the snapshot/live readers bypassing the KV circuit breaker (one failed round
 * trip each, ~1 s per call in Production).
 *
 * These tests pin the fix:
 *   - KV rejecting every command → the snapshot path fails fast, does not sleep,
 *     and stops issuing KV commands once the breaker has opened;
 *   - genuine lock contention (SET NX → null, KV healthy) still waits 3 s;
 *   - the breaker short-circuits snapshot reads for later requests.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
process.env.KV_REST_API_URL   = 'https://fake-kv.test';
process.env.KV_REST_API_TOKEN = 'fake-token';

import type { FakeKv } from './helpers/fake-kv';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const { getOrBuildMatchSnapshot } = require('@/lib/match-snapshot') as typeof import('@/lib/match-snapshot');
const breaker = require('@/lib/kv-breaker') as typeof import('@/lib/kv-breaker');
const { invalidate } = require('@/lib/cache') as typeof import('@/lib/cache');

const suspended = () => new Error('ERR This database has reached current Fixed plan limits (test)');

// Original fake implementations, restored after each test (restoreAllMocks does not reset jest.fn bodies).
const original = {
  get:  kv.get.getMockImplementation(),
  set:  kv.set.getMockImplementation(),
  mget: kv.mget.getMockImplementation(),
};

let timeoutDelays: number[];

beforeEach(() => {
  kv.reset();
  breaker._resetKvBreaker();
  timeoutDelays = [];
  // Record every setTimeout delay and fire it immediately so a 3 s wait never slows the suite.
  jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
    timeoutDelays.push(ms ?? 0);
    fn();
    return 0 as unknown as NodeJS.Timeout;
  }) as typeof setTimeout);
  jest.spyOn(global, 'fetch').mockImplementation(async () => {
    throw new Error('network access is not allowed in this test');
  });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  kv.get.mockImplementation(original.get);
  kv.set.mockImplementation(original.set);
  kv.mget.mockImplementation(original.mget);
  breaker._resetKvBreaker();
});

function suspendKv() {
  kv.get.mockImplementation(async () => { throw suspended(); });
  kv.set.mockImplementation(async () => { throw suspended(); });
  kv.mget.mockImplementation(async () => { throw suspended(); });
}

test('KV suspended: snapshot build does not sleep and stops calling KV once the breaker opens', async () => {
  suspendKv();
  await expect(getOrBuildMatchSnapshot('910001')).rejects.toThrow();

  expect(timeoutDelays).not.toContain(3_000);
  expect(breaker.kvBreakerOpen()).toBe(true);
  // The first snapshot read fails and opens the breaker; the lock attempt, the
  // detail read, the feed readers and the DR read are then short-circuited.
  expect(kv.get.mock.calls.length + kv.set.mock.calls.length + kv.mget.mock.calls.length).toBeLessThanOrEqual(2);
});

test('breaker already open: a later cold render issues no KV command at all', async () => {
  suspendKv();
  breaker.tripKvBreaker(suspended());
  await expect(getOrBuildMatchSnapshot('910002')).rejects.toThrow();
  expect(kv.get).not.toHaveBeenCalled();
  expect(kv.set).not.toHaveBeenCalled();
  expect(kv.mget).not.toHaveBeenCalled();
  expect(timeoutDelays).not.toContain(3_000);
});

test('KV error only on the build lock: no 3 s wait, breaker opens', async () => {
  // Reads succeed (empty), the SET NX lock attempt errors.
  kv.set.mockImplementationOnce(async () => { throw suspended(); });
  await expect(getOrBuildMatchSnapshot('910003')).rejects.toThrow();
  expect(timeoutDelays).not.toContain(3_000);
  expect(breaker.kvBreakerOpen()).toBe(true);
});

test('genuine lock contention (KV healthy, lock held) still waits 3 s, then builds', async () => {
  invalidate('/competitions/PL/matches?status=SCHEDULED,TIMED');
  kv.seed('goalradar:lock:snapshot:910004', '1', 60);
  await expect(getOrBuildMatchSnapshot('910004')).rejects.toThrow(); // no data for this id
  expect(timeoutDelays).toContain(3_000);
  expect(breaker.kvBreakerOpen()).toBe(false);
});
