/**
 * ORCH-001 — /api/cron/orchestrator integration tests.
 *
 * The real route handler, run lock and task model are exercised. Every IO
 * dependency is mocked: KV is an in-memory fake, provider refreshes / seeding /
 * authority cache / revalidation / recorders are jest mocks. No provider call,
 * no production KV, no ISR.
 */
jest.mock('@vercel/kv', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
jest.mock('@/lib/refresh', () => ({
  refreshEndpoint:              jest.fn(),
  refreshLiveMatches:           jest.fn(),
  extractTeamIdsFromStandings:  jest.fn(),
  isAuthorizedExternalRequest:  jest.fn(() => true),
  savePrewarmRecord:            jest.fn(),
}));
jest.mock('@/lib/prewarm/worldcup', () => ({ prewarmWorldCup: jest.fn() }));
jest.mock('@/lib/rate-safe', () => ({
  readRateSafeFromKV:   jest.fn(async () => null),
  isRateSafeModeActive: jest.fn(() => false),
  getRateSafeState:     jest.fn(() => null),
  readEndpointBlocksFromKV: jest.fn(async () => 0), // Batch 1
  getEndpointBlock:     jest.fn(() => null),
}));
jest.mock('@/lib/revalidation',   () => ({ revalidateWCPaths: jest.fn() }));
jest.mock('@/lib/cron-recorder',  () => ({ recordCronRun: jest.fn(async () => undefined) }));
jest.mock('@/lib/authority-cache', () => ({ writeAuthorityCache: jest.fn() }));
// DEP-0.2B: the WC-2026 archive gate is controllable here. The ORCH-001 tests below
// keep exercising the pre-archive revalidation path (gate off, set in beforeEach);
// the DEP-0.2B block turns it on.
let mockWcFrozen = false;
jest.mock('@/lib/wc-frozen', () => ({ get WC_2026_HISTORICAL_AVAILABLE() { return mockWcFrozen; } }));

import { kv } from '@vercel/kv';
import * as route from '@/app/api/cron/orchestrator/route';
import { refreshEndpoint, refreshLiveMatches, extractTeamIdsFromStandings, savePrewarmRecord } from '@/lib/refresh';
import type { RefreshResult } from '@/lib/refresh';
import { prewarmWorldCup } from '@/lib/prewarm/worldcup';
import { readRateSafeFromKV } from '@/lib/rate-safe';
import { revalidateWCPaths } from '@/lib/revalidation';
import { recordCronRun } from '@/lib/cron-recorder';
import { writeAuthorityCache } from '@/lib/authority-cache';
import { runLockKey } from '@/lib/cron-run-lock';
import type { FakeKv } from './helpers/fake-kv';
import type { TaskOutcome } from '@/lib/orchestrator-tasks';

const fakeKv     = kv as unknown as FakeKv;
const refreshMock = refreshEndpoint as jest.Mock;
const liveMock    = refreshLiveMatches as jest.Mock;
const teamIdsMock = extractTeamIdsFromStandings as jest.Mock;
const seedMock    = prewarmWorldCup as jest.Mock;
const recordMock  = recordCronRun as jest.Mock;
const saveMock    = savePrewarmRecord as jest.Mock;
const authMock    = writeAuthorityCache as jest.Mock;
const revalMock   = revalidateWCPaths as jest.Mock;
const LOCK_KEY    = runLockKey('orchestrator');

const ok      = (endpoint: string): RefreshResult => ({ endpoint, status: 'ok', fetchedAt: 'x', freshUntil: 'y' });
const fail    = (endpoint: string, reason: RefreshResult['reason']): RefreshResult =>
  ({ endpoint, status: 'error', fetchedAt: 'x', freshUntil: '', error: String(reason), reason });
const skipped = (endpoint: string, reason: RefreshResult['reason']): RefreshResult =>
  ({ endpoint, status: 'skipped', fetchedAt: 'x', freshUntil: '', reason });

/** endpoint substring → behaviour override; default is ok. */
let behaviour: Array<[string, (ep: string) => RefreshResult | Promise<RefreshResult>]> = [];

const seedOk = {
  durationMs: 5, fetchCalls: 0, seededMatchDetail: 0, seededSnapshots: 0, skippedFresh: 104, skippedLive: 0,
  totalWCMatches: 104, priorityMatches: 0, priorityRefreshed: 0, coveragePercent: 100, rateSafeMode: false,
  tierBreakdown: {}, errors: [] as string[],
};

let clock = 10_000_000;
const req = () => new Request('https://example.test/api/cron/orchestrator', {
  headers: { authorization: 'Bearer test-secret' },
}) as unknown as Parameters<typeof route.GET>[0];

async function run() {
  const res  = await route.GET(req());
  const body = await res.json();
  return { res, body, task: (label: string) => (body.tasks as TaskOutcome[] | undefined)?.find((t) => t.label === label) };
}

beforeEach(() => {
  fakeKv.reset();
  clock = 10_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  process.env.KV_REST_API_URL   = 'https://fake-kv.test';
  process.env.KV_REST_API_TOKEN = 'fake-token';
  delete process.env.AUTHORITY_CACHE_ENABLED;
  mockWcFrozen = false;
  behaviour = [];
  refreshMock.mockReset().mockImplementation(async (ep: string) => {
    const hit = behaviour.find(([k]) => ep.includes(k));
    return hit ? hit[1](ep) : ok(ep);
  });
  liveMock.mockReset().mockResolvedValue(ok('/matches?status=IN_PLAY,PAUSED'));
  teamIdsMock.mockReset().mockResolvedValue([]);
  seedMock.mockReset().mockResolvedValue(seedOk);
  recordMock.mockClear();
  saveMock.mockClear();
  authMock.mockReset().mockResolvedValue({ matchCount: 104, liveCount: 0, ttlTier: 'normal', builtAt: 'now' });
  revalMock.mockReset().mockResolvedValue({ timestamp: 'now', source: 'orchestrator', paths: ['/a'], revalidated: 1, success: true });
  (readRateSafeFromKV as jest.Mock).mockReset().mockResolvedValue(null);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

// ---------------------------------------------------------------------------
describe('ORCH-001 runtime configuration', () => {
  test('orchestrator maxDuration is 300 s and matches the internal limits', () => {
    expect(route.maxDuration).toBe(300);
    expect(route.ORCHESTRATOR_LIMITS.maxDurationSec).toBe(route.maxDuration);
    expect(route.maxDuration).toBeLessThanOrEqual(300); // Vercel Hobby (Fluid) ceiling
  });
  test('lock TTL outlives maxDuration; reserves fit inside the budget', () => {
    const L = route.ORCHESTRATOR_LIMITS;
    expect(L.lockTtlSec).toBeGreaterThan(L.maxDurationSec);
    expect(L.lockTtlSec - L.maxDurationSec).toBeLessThanOrEqual(60); // stale-lock recovery bound
    expect(L.finaliseReserveMs + L.nonCriticalReserveMs).toBeLessThan(L.maxDurationSec * 1_000);
    expect(L.nonCriticalReserveMs).toBeGreaterThanOrEqual(L.criticalReserveMs + L.seedReserveMs);
  });
});

// ---------------------------------------------------------------------------
describe('ORCH-001 locking at the route', () => {
  test('happy path: SUCCESS, lock acquired then released, records written with outcome', async () => {
    const { res, body } = await run();
    expect(res.status).toBe(200);
    expect(res.headers.get('x-goalradar-outcome')).toBe('SUCCESS');
    expect(body.outcome).toBe('SUCCESS');
    expect(body.lock.ownership).toBe('owned');
    expect(fakeKv.set).toHaveBeenCalledWith(LOCK_KEY, body.runId, { nx: true, ex: 360 });
    expect(fakeKv.peek(LOCK_KEY)).toBeNull();               // released
    expect(fakeKv.del).not.toHaveBeenCalled();               // never a bare DEL
    expect(recordMock).toHaveBeenCalledWith('orchestrator', expect.any(Number), 'ok', 'github-actions',
      { outcome: 'SUCCESS', runId: body.runId });
    expect(saveMock).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'SUCCESS', runId: body.runId }));
  });

  test('duplicate run while lock is held → 200 SKIPPED, no provider task, no records', async () => {
    fakeKv.seed(LOCK_KEY, 'orchestrator.1.other', 360);
    const { res, body } = await run();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ outcome: 'SKIPPED', reason: 'lock_held', lock: { holder: 'orchestrator.1.other' } });
    expect(refreshMock).not.toHaveBeenCalled();
    expect(liveMock).not.toHaveBeenCalled();
    expect(recordMock).not.toHaveBeenCalled();
    expect(fakeKv.peek(LOCK_KEY)).toBe('orchestrator.1.other'); // untouched
  });

  test('KV unavailable → fail-closed 503 SKIPPED, nothing runs', async () => {
    fakeKv.failNext('set', new Error('ERR max requests limit exceeded'));
    const { res, body } = await run();
    expect(res.status).toBe(503);
    expect(body).toMatchObject({ outcome: 'SKIPPED', reason: 'lock_unavailable', lock: { cause: 'kv_error' } });
    expect(refreshMock).not.toHaveBeenCalled();
    expect(liveMock).not.toHaveBeenCalled();
    expect(seedMock).not.toHaveBeenCalled();
  });

  test('checkpoint 03: an open page-read KV breaker never bypasses the run lock', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const breaker = require('@/lib/kv-breaker') as typeof import('@/lib/kv-breaker');
    breaker.tripKvBreaker(new Error('ERR max requests limit exceeded'));
    try {
      // KV still failing → the lock attempt is made and fails closed.
      fakeKv.failNext('set', new Error('ERR max requests limit exceeded'));
      const first = await run();
      expect(first.res.status).toBe(503);
      expect(first.body).toMatchObject({ outcome: 'SKIPPED', reason: 'lock_unavailable', lock: { cause: 'kv_error' } });
      expect(refreshMock).not.toHaveBeenCalled();
      expect(fakeKv.set).toHaveBeenCalledWith(LOCK_KEY, expect.anything(), expect.objectContaining({ nx: true }));
    } finally {
      breaker._resetKvBreaker();
    }
  });

  test('KV not configured → fail-closed 503 SKIPPED', async () => {
    delete process.env.KV_REST_API_TOKEN;
    const { res, body } = await run();
    expect(res.status).toBe(503);
    expect(body.lock.cause).toBe('kv_not_configured');
    expect(refreshMock).not.toHaveBeenCalled();
  });

  test('lock released after an unexpected exception → 500 FAILED', async () => {
    (readRateSafeFromKV as jest.Mock).mockRejectedValue(new Error('boom'));
    const { res, body } = await run();
    expect(res.status).toBe(500);
    expect(body).toMatchObject({ outcome: 'FAILED', reason: 'exception', error: 'boom' });
    expect(fakeKv.peek(LOCK_KEY)).toBeNull();
  });

  test('lock lost mid-run → shared-state phases skipped, no records, newer lock untouched', async () => {
    behaviour.push(['/competitions/WC/standings', (ep) => {
      fakeKv.seed(LOCK_KEY, 'orchestrator.2.newer', 360); // a newer run took over
      return ok(ep);
    }]);
    teamIdsMock.mockResolvedValue([1, 2]);
    const { body, task } = await run();
    expect(body.lock.ownership).toBe('lost');
    expect(task('team-enrichment')).toMatchObject({ status: 'SKIPPED', reason: 'lock_lost' });
    expect(task('wc-seed')).toMatchObject({ status: 'SKIPPED', reason: 'lock_lost' });
    expect(task('authority-cache')).toMatchObject({ status: 'SKIPPED', reason: 'lock_lost' });
    expect(task('revalidation')).toMatchObject({ status: 'SKIPPED', reason: 'lock_lost' });
    expect(seedMock).not.toHaveBeenCalled();
    expect(authMock).not.toHaveBeenCalled();
    expect(revalMock).not.toHaveBeenCalled();
    expect(recordMock).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
    expect(fakeKv.peek(LOCK_KEY)).toBe('orchestrator.2.newer');
  });
});

// ---------------------------------------------------------------------------
describe('ORCH-001 task isolation and outcome', () => {
  test('one competition fails → other competitions still refresh; run is FAILED (critical)', async () => {
    behaviour.push(['/competitions/PD/standings', (ep) => fail(ep, 'provider_http_error')]);
    const { res, body, task } = await run();
    expect(res.status).toBe(200);
    expect(task('standings-pd')).toMatchObject({ status: 'FAILED', reason: 'provider_http_error', class: 'critical' });
    for (const l of ['standings-pl', 'standings-bl1', 'standings-sa', 'standings-fl1', 'standings-cl', 'today-matches', 'live-matches']) {
      expect(task(l)?.status).toBe('OK');
    }
    expect(body.outcome).toBe('FAILED');
    expect(res.headers.get('x-goalradar-outcome')).toBe('FAILED');
    expect(body.criticalNotRefreshed).toEqual(['standings-pd']);
    expect(recordMock).toHaveBeenCalledWith('orchestrator', expect.any(Number), 'error', 'github-actions',
      expect.objectContaining({ outcome: 'FAILED' }));
  });

  test('a task that throws is isolated; later tasks still run', async () => {
    behaviour.push(['/competitions/PL/standings', () => { throw new Error('unexpected'); }]);
    const { task } = await run();
    expect(task('standings-pl')).toMatchObject({ status: 'FAILED', reason: 'exception', error: 'unexpected' });
    expect(task('standings-cl')?.status).toBe('OK');
    expect(task('wc-all-matches')?.status).toBe('OK');
  });

  test('non-critical enrichment fails → critical standings succeed, outcome PARTIAL', async () => {
    behaviour.push(['/teams/', (ep) => fail(ep, 'provider_timeout')]);
    behaviour.push(['/competitions/WC/', (ep) => fail(ep, 'provider_rate_limited')]);
    teamIdsMock.mockResolvedValue([11, 12]);
    seedMock.mockResolvedValue({ ...seedOk, errors: ['match 1: boom'] });
    const { body, task } = await run();
    for (const l of ['standings-pl', 'standings-pd', 'standings-bl1', 'standings-sa', 'standings-fl1', 'standings-cl']) {
      expect(task(l)?.status).toBe('OK');
    }
    expect(task('team-11')).toMatchObject({ status: 'FAILED', reason: 'provider_timeout', class: 'non-critical' });
    expect(task('wc-all-matches')).toMatchObject({ status: 'FAILED', reason: 'provider_rate_limited' });
    expect(task('wc-seed')).toMatchObject({ status: 'DEGRADED', reason: 'partial_errors' });
    expect(task('revalidation')).toMatchObject({ status: 'SKIPPED', reason: 'no_wc_task_succeeded' });
    expect(body.outcome).toBe('PARTIAL');
    expect(body.criticalNotRefreshed).toEqual([]);
  });

  test('rate-safe holds back provider tasks but not live matches; outcome is not SUCCESS', async () => {
    behaviour.push(['/competitions/', (ep) => skipped(ep, 'rate_safe')]);
    behaviour.push(['/matches?dateFrom', (ep) => skipped(ep, 'rate_safe')]);
    const { body, task } = await run();
    expect(task('standings-pl')).toMatchObject({ status: 'SKIPPED', reason: 'rate_safe' });
    expect(task('live-matches')?.status).toBe('OK');
    expect(task('authority-cache')?.status).toBe('OK'); // KV-only phase, outside rate-safe scope
    expect(body.outcome).toBe('PARTIAL');
    expect(body.criticalNotRefreshed).toEqual(expect.arrayContaining(['standings-pl', 'today-matches']));
  });

  test('fresh data (skip-if-fresh) counts as satisfied → SUCCESS', async () => {
    behaviour.push(['/competitions/', (ep) => skipped(ep, 'fresh')]);
    const { body } = await run();
    expect(body.outcome).toBe('SUCCESS');
  });

  test('legacy response + prewarm record fields are preserved', async () => {
    const { body } = await run();
    expect(body).toEqual(expect.objectContaining({
      job: 'orchestrator', ok: expect.any(Number), skipped: expect.any(Number), failed: expect.any(Number),
      total: expect.any(Number), results: expect.any(Array), rateSafeMode: { active: false },
    }));
    const rec = saveMock.mock.calls[0][0];
    for (const r of rec.results) expect(['ok', 'fail', 'skip']).toContain(r.status);
  });
});

// ---------------------------------------------------------------------------
describe('ORCH-001 run budget (long-running operation)', () => {
  test('a slow critical task exhausts the budget → remaining tasks SKIPPED(time_budget), run still responds', async () => {
    behaviour.push(['/competitions/PL/standings', (ep) => { clock += 270_000; return ok(ep); }]);
    teamIdsMock.mockResolvedValue([1, 2, 3]);
    const { res, body, task } = await run();
    expect(res.status).toBe(200);
    expect(task('standings-pl')?.status).toBe('OK');
    expect(task('standings-pd')).toMatchObject({ status: 'SKIPPED', reason: 'time_budget' });
    expect(task('live-matches')).toMatchObject({ status: 'SKIPPED', reason: 'time_budget' });
    expect(task('team-enrichment-deferred')).toMatchObject({ status: 'SKIPPED', reason: 'time_budget' });
    expect(task('wc-seed')).toMatchObject({ status: 'SKIPPED', reason: 'time_budget' });
    expect(seedMock).not.toHaveBeenCalled();
    expect(body.outcome).toBe('PARTIAL');
    expect(body.budget.elapsedMs).toBeLessThan(route.ORCHESTRATOR_LIMITS.maxDurationSec * 1_000);
    expect(fakeKv.peek(LOCK_KEY)).toBeNull(); // still released
  });

  test('team enrichment stops at the per-run provider call cap', async () => {
    teamIdsMock.mockResolvedValue(Array.from({ length: 30 }, (_, i) => i + 1));
    const { task } = await run();
    expect(task('team-25')?.status).toBe('OK');
    expect(task('team-26')).toBeUndefined();
    expect(task('team-enrichment-deferred')).toMatchObject({ status: 'SKIPPED', reason: 'cap_reached', error: '5 team(s) deferred to next run' });
  });
});

// ---------------------------------------------------------------------------
describe('DEP-0.2B — archived WC-2026: no on-demand ISR revalidation', () => {
  beforeEach(() => { mockWcFrozen = true; });

  test('archived: WC provider tasks, seeding and the 88-path revalidation are all skipped as wc_archived_frozen', async () => {
    const { res, body, task } = await run();
    // Rebuild 2026-11-28: no public page reads these feeds while archived.
    for (const label of ['wc-all-matches', 'wc-upcoming', 'wc-finished', 'wc-recent', 'standings-wc', 'wc-seed']) {
      expect(task(label)).toMatchObject({ status: 'SKIPPED', reason: 'wc_archived_frozen' });
    }
    expect(refreshMock.mock.calls.map((c: unknown[]) => String(c[0])).filter((ep) => ep.includes('/competitions/WC'))).toEqual([]);
    expect(seedMock).not.toHaveBeenCalled();
    expect(task('standings-pl')?.status).toBe('OK');               // league data unaffected
    expect(task('revalidation')).toMatchObject({ status: 'SKIPPED', reason: 'wc_archived_frozen', class: 'non-critical' });
    expect(revalMock).not.toHaveBeenCalled();
    expect(body.outcome).toBe('SUCCESS');                          // a skipped non-critical task never degrades the run
    expect(res.headers.get('x-goalradar-outcome')).toBe('SUCCESS');
    expect(body.revalidation).toEqual({ skipped: true, reason: 'wc_archived_frozen' });
  });

  test('the archive skip wins over the other revalidation preconditions', async () => {
    behaviour.push(['/competitions/WC/', (ep) => fail(ep, 'provider_rate_limited')]);
    const { task } = await run();
    expect(task('revalidation')).toMatchObject({ status: 'SKIPPED', reason: 'wc_archived_frozen' });
    expect(revalMock).not.toHaveBeenCalled();
  });

  test('gate off (pre-archive behaviour) still revalidates after a WC task succeeds', async () => {
    mockWcFrozen = false;
    const { task } = await run();
    expect(task('revalidation')?.status).toBe('OK');
    expect(revalMock).toHaveBeenCalledTimes(1);
  });
});
