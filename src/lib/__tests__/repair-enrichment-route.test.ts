/**
 * ORCH-001 — /api/cron/repair-enrichment: run lock, failure reporting, outcome.
 * KV is an in-memory fake; snapshot invalidation and recorder are mocked.
 */
jest.mock('@vercel/kv', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
jest.mock('@/lib/match-snapshot', () => ({ invalidateMatchSnapshot: jest.fn() }));
jest.mock('@/lib/espn-id-map',    () => ({ espnEventKvKey: (id: string) => `goalradar:espn:event:${id}` }));
// DEP-0.1: the frozen-archive gate is controllable so the existing tests keep
// exercising the repair path (gate off) and one test covers the archived no-op.
let mockWcFrozen = false;
jest.mock('@/lib/wc-frozen', () => ({ get WC_2026_HISTORICAL_AVAILABLE() { return mockWcFrozen; } }));
jest.mock('@/lib/cron-recorder',  () => ({
  recordCronRun:       jest.fn(async () => undefined),
  detectTriggerSource: jest.fn(() => 'github-actions'),
}));

import { kv } from '@vercel/kv';
import { GET, maxDuration, REPAIR_ENRICHMENT_LIMITS } from '@/app/api/cron/repair-enrichment/route';
import { invalidateMatchSnapshot } from '@/lib/match-snapshot';
import { recordCronRun } from '@/lib/cron-recorder';
import { runLockKey } from '@/lib/cron-run-lock';
import type { FakeKv } from './helpers/fake-kv';

const fakeKv     = kv as unknown as FakeKv;
const invalidate = invalidateMatchSnapshot as jest.Mock;
const recordMock = recordCronRun as jest.Mock;
const LOCK_KEY   = runLockKey('repair-enrichment');
const FEED_KEY   = 'goalradar:/competitions/WC/matches?status=FINISHED';

const finished = (id: number) => ({ id, status: 'FINISHED', score: { fullTime: { home: 1, away: 0 } } });
const snapshot = (id: number, goals: number) => ({
  match: { id, score: { fullTime: { home: 1, away: 0 } }, goals: Array.from({ length: goals }, () => ({})) },
});

const req = () => new Request('https://example.test/api/cron/repair-enrichment', {
  headers: { authorization: 'Bearer test-secret' },
}) as unknown as Parameters<typeof GET>[0];

beforeEach(() => {
  fakeKv.reset();
  process.env.CRON_SECRET       = 'test-secret';
  process.env.KV_REST_API_URL   = 'https://fake-kv.test';
  process.env.KV_REST_API_TOKEN = 'fake-token';
  invalidate.mockReset().mockResolvedValue(undefined);
  recordMock.mockClear();
  fakeKv.seed(FEED_KEY, { data: { matches: [finished(1), finished(2), finished(3)] }, fetchedAt: Date.now(), freshUntil: 0 });
  fakeKv.seed('goalradar:match:1', snapshot(1, 1)); // healthy
  fakeKv.seed('goalradar:match:2', snapshot(2, 0)); // degraded
  // match 3 snapshot missing
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); mockWcFrozen = false; });

test('DEP-0.1: archived WC (frozen gate on) → SUCCESS no-op: no feed/snapshot reads, no invalidation, no lock', async () => {
  mockWcFrozen = true;
  const res  = await GET(req());
  const body = await res.json();
  expect(res.status).toBe(200);
  expect(body).toMatchObject({ outcome: 'SUCCESS', reason: 'wc_archived_frozen', checked: 0, repaired: 0 });
  expect(fakeKv.get).not.toHaveBeenCalled();
  expect(fakeKv.set).not.toHaveBeenCalled();
  expect(invalidate).not.toHaveBeenCalled();
  expect(recordMock).toHaveBeenCalledWith('repair-enrichment', expect.any(Number), 'ok', 'github-actions', { outcome: 'SUCCESS' });
});

test('maxDuration is 60 s (≤ scheduler curl --max-time 60) and the lock TTL outlives it', () => {
  expect(maxDuration).toBe(60);
  expect(REPAIR_ENRICHMENT_LIMITS.maxDurationSec).toBe(maxDuration);
  expect(REPAIR_ENRICHMENT_LIMITS.lockTtlSec).toBeGreaterThan(maxDuration);
});

test('SUCCESS: degraded + missing invalidated, lock acquired and released', async () => {
  const res  = await GET(req());
  const body = await res.json();
  expect(res.status).toBe(200);
  expect(body).toMatchObject({ outcome: 'SUCCESS', repaired: 2, degraded: 1, missing: 1, failed: [] });
  expect(fakeKv.set).toHaveBeenCalledWith(LOCK_KEY, body.runId, { nx: true, ex: 120 });
  expect(fakeKv.peek(LOCK_KEY)).toBeNull();
  expect(recordMock).toHaveBeenCalledWith('repair-enrichment', expect.any(Number), 'ok', 'github-actions',
    { outcome: 'SUCCESS', runId: body.runId });
});

test('PARTIAL: failed ids are the ACTUAL failing match ids', async () => {
  invalidate.mockImplementation(async (id: string) => { if (id === '3') throw new Error('kv down'); });
  const body = await (await GET(req())).json();
  expect(body.outcome).toBe('PARTIAL');
  expect(body.succeeded).toEqual([2]);
  expect(body.failed).toEqual([3]);
  expect(body.failures).toEqual([{ id: 3, error: 'kv down' }]);
});

test('duplicate run while lock is held → 200 SKIPPED, no invalidation', async () => {
  fakeKv.seed(LOCK_KEY, 'repair-enrichment.1.other', 120);
  const res  = await GET(req());
  const body = await res.json();
  expect(res.status).toBe(200);
  expect(body).toMatchObject({ outcome: 'SKIPPED', reason: 'lock_held' });
  expect(invalidate).not.toHaveBeenCalled();
  expect(fakeKv.peek(LOCK_KEY)).toBe('repair-enrichment.1.other');
});

test('KV lock unavailable → 503 SKIPPED (fail-closed), no invalidation', async () => {
  fakeKv.failNext('set');
  const res = await GET(req());
  expect(res.status).toBe(503);
  expect((await res.json()).reason).toBe('lock_unavailable');
  expect(invalidate).not.toHaveBeenCalled();
});

test('exception after acquiring → 500 FAILED and lock still released', async () => {
  fakeKv.failNext('get', new Error('read failed'));
  const res  = await GET(req());
  const body = await res.json();
  expect(res.status).toBe(500);
  expect(body).toMatchObject({ outcome: 'FAILED', reason: 'exception', error: 'read failed' });
  expect(fakeKv.peek(LOCK_KEY)).toBeNull();
});

test('missing FINISHED feed → FAILED with stable reason, lock released', async () => {
  await kv.del(FEED_KEY);
  const res  = await GET(req());
  const body = await res.json();
  expect(res.status).toBe(503);
  expect(body).toMatchObject({ outcome: 'FAILED', reason: 'feed_missing' });
  expect(fakeKv.peek(LOCK_KEY)).toBeNull();
});
