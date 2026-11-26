/**
 * DEP-0 Batch A — today feed TTL/DR policy, recent/finished results dispatch,
 * payload guards and the readKVOnly MAIN → DR fallback.
 *
 * KV is the in-memory fake (helpers/fake-kv); the provider manager is mocked.
 * No network, no provider, no production KV.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
jest.mock('@/lib/providers/manager', () => ({
  providerManager: {
    getStandings: jest.fn(), getFixtures: jest.fn(), getResults: jest.fn(),
    getAllMatches: jest.fn(), getLiveMatches: jest.fn(), getTodayMatches: jest.fn(),
    getTeam: jest.fn(),
  },
}));
jest.mock('@/lib/rate-safe', () => ({
  ...jest.requireActual('@/lib/rate-safe'),
  isRateSafeModeActive: jest.fn(() => false),
  logRateSafeSkip: jest.fn(),
}));

// refresh.ts / kv-cache.ts read KV env at module load → set before requiring them.
process.env.KV_REST_API_URL   = 'https://fake-kv.test';
process.env.KV_REST_API_TOKEN = 'fake-token';

import type { FakeKv } from './helpers/fake-kv';
import type { Match, MatchStatus } from '@/lib/types';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const { providerManager } = require('@/lib/providers/manager');
const { refreshEndpoint } = require('@/lib/refresh') as typeof import('@/lib/refresh');
const { readKVOnly } = require('@/lib/kv-cache') as typeof import('@/lib/kv-cache');
const policy = require('@/lib/match-feed-policy') as typeof import('@/lib/match-feed-policy');
const { ApiUnavailableError } = require('@/lib/errors') as typeof import('@/lib/errors');
const { TODAY_STALE_SEC, TODAY_FRESH_SEC, TODAY_FEED_CADENCE_SEC } =
  require('@/app/api/cron/orchestrator/route') as typeof import('@/app/api/cron/orchestrator/route');

const NOW = Date.parse('2026-11-25T12:00:00Z');
let clock = NOW;
const TODAY = '2026-11-25';
const TODAY_KEY = `/matches?dateFrom=${TODAY}&dateTo=${TODAY}`;
const W = { from: '2026-10-26', to: '2026-11-25' };
const RECENT_KEY = `/competitions/PL/matches?dateFrom=${W.from}&dateTo=${W.to}`;
const FINISHED_KEY = '/competitions/WC/matches?status=FINISHED';
const ALL_STATUSES: MatchStatus[] = ['SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED', 'FINISHED', 'POSTPONED', 'SUSPENDED', 'CANCELLED'];

const m = (id: number, status: MatchStatus = 'FINISHED', extra: Partial<Match> = {}) =>
  ({ id, utcDate: `${TODAY}T15:00:00Z`, status, lastUpdated: `${TODAY}T11:00:00Z`, ...extra }) as Match;
const pm = providerManager as Record<string, jest.Mock>;
const main = (k: string) => kv.peek(`goalradar:${k}`) as { data: { matches: Match[] }; fetchedAt: number } | null;
const dr = (k: string) => kv.peek(`goalradar:dr:${k}`) as { data: { matches: Match[] } } | null;

beforeEach(() => {
  kv.reset();
  clock = NOW;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  Object.values(pm).forEach((f) => f.mockReset());
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('A1 — today feed TTL policy', () => {
  test('KV TTL exceeds the cron cadence with an explicit margin (≥ 2 missed runs)', () => {
    expect(TODAY_FEED_CADENCE_SEC).toBe(900);
    expect(TODAY_FRESH_SEC).toBe(900);
    expect(TODAY_STALE_SEC).toBeGreaterThanOrEqual(TODAY_FEED_CADENCE_SEC * 3);
  });

  test('valid non-empty refresh writes MAIN (stale TTL) and a 26 h DR copy', async () => {
    pm.getTodayMatches.mockResolvedValue({ matches: [m(1, 'TIMED'), m(2, 'IN_PLAY')] });
    const r = await refreshEndpoint(TODAY_KEY, TODAY_FRESH_SEC, TODAY_STALE_SEC, { caller: 'test' });
    expect(r.status).toBe('ok');
    const sets = kv.set.mock.calls.map((c: unknown[]) => [c[0], (c[2] as { ex: number }).ex]);
    expect(sets).toEqual(expect.arrayContaining([[`goalradar:${TODAY_KEY}`, TODAY_STALE_SEC], [`goalradar:dr:${TODAY_KEY}`, 26 * 3600]]));
  });

  test('MAIN expires between runs → readKVOnly serves the DR copy; after DR expiry → null (miss, not empty)', async () => {
    pm.getTodayMatches.mockResolvedValue({ matches: [m(1, 'TIMED')] });
    await refreshEndpoint(TODAY_KEY, TODAY_FRESH_SEC, TODAY_STALE_SEC, { caller: 'test' });
    await Promise.resolve();
    clock = NOW + (TODAY_STALE_SEC + 1) * 1000;
    expect(main(TODAY_KEY)).toBeNull();
    expect(await readKVOnly<{ matches: Match[] }>(TODAY_KEY)).toEqual({ matches: [m(1, 'TIMED')] });
    clock = NOW + 27 * 3600 * 1000;
    expect(await readKVOnly(TODAY_KEY)).toBeNull();
  });

  test('a valid empty day (window never held matches) is written — distinguishable from a miss', async () => {
    pm.getTodayMatches.mockResolvedValue({ matches: [] });
    const r = await refreshEndpoint(TODAY_KEY, TODAY_FRESH_SEC, TODAY_STALE_SEC, { caller: 'test' });
    expect(r.status).toBe('ok');
    expect(await readKVOnly(TODAY_KEY)).toEqual({ matches: [] });
    expect(await readKVOnly('/matches?dateFrom=2026-11-26&dateTo=2026-11-26')).toBeNull();
  });

  test('empty answer after the same window held matches is rejected; MAIN and DR keep the good data', async () => {
    pm.getTodayMatches.mockResolvedValueOnce({ matches: [m(1, 'TIMED')] });
    await refreshEndpoint(TODAY_KEY, TODAY_FRESH_SEC, TODAY_STALE_SEC, { caller: 'test' });
    await Promise.resolve();
    pm.getTodayMatches.mockResolvedValueOnce({ matches: [] });
    const r = await refreshEndpoint(TODAY_KEY, TODAY_FRESH_SEC, TODAY_STALE_SEC, { caller: 'test' });
    expect(r).toMatchObject({ status: 'error', reason: 'suspicious_empty' });
    expect(main(TODAY_KEY)?.data.matches).toHaveLength(1);
    expect(dr(TODAY_KEY)?.data.matches).toHaveLength(1);
  });

  test('empty answer is also rejected when only the DR copy holds matches (MAIN already expired)', async () => {
    kv.seed(`goalradar:dr:${TODAY_KEY}`, { data: { matches: [m(9)] }, fetchedAt: NOW - 1, freshUntil: 0 }, 3600);
    pm.getTodayMatches.mockResolvedValue({ matches: [] });
    const r = await refreshEndpoint(TODAY_KEY, TODAY_FRESH_SEC, TODAY_STALE_SEC, { caller: 'test' });
    expect(r.reason).toBe('suspicious_empty');
    expect(main(TODAY_KEY)).toBeNull();
  });

  test('provider failure writes nothing and keeps existing data', async () => {
    kv.seed(`goalradar:${TODAY_KEY}`, { data: { matches: [m(3)] }, fetchedAt: NOW - 60_000, freshUntil: NOW }, 600);
    pm.getTodayMatches.mockRejectedValue(new ApiUnavailableError('timeout'));
    const r = await refreshEndpoint(TODAY_KEY, TODAY_FRESH_SEC, TODAY_STALE_SEC, { caller: 'test' });
    expect(r).toMatchObject({ status: 'error', reason: 'provider_timeout' });
    expect(kv.set).not.toHaveBeenCalled();
    expect(main(TODAY_KEY)?.data.matches[0].id).toBe(3);
  });

  test.each([
    ['provider error body', { errorCode: 429, message: 'too many' }],
    ['matches not an array', { matches: 'nope' }],
    ['partial match objects', { matches: [{ id: 1 }] }],
    ['null', null],
  ])('malformed payload (%s) is never written', async (_n, payload) => {
    pm.getTodayMatches.mockResolvedValue(payload);
    const r = await refreshEndpoint(TODAY_KEY, TODAY_FRESH_SEC, TODAY_STALE_SEC, { caller: 'test' });
    expect(r.reason).toBe('invalid_payload');
    expect(kv.set).not.toHaveBeenCalled();
  });

  test('a key for a date other than today (UTC) is refused, no provider call', async () => {
    const r = await refreshEndpoint('/matches?dateFrom=2026-11-24&dateTo=2026-11-24', 900, 2700, { caller: 'test' });
    expect(r.reason).toBe('window_mismatch');
    expect(pm.getTodayMatches).not.toHaveBeenCalled();
  });
});

describe('A2 — recent / finished results dispatch', () => {
  const everyStatus = () => ({ matches: ALL_STATUSES.map((s, i) => m(100 + i, s)) });

  test('recent-window key dispatches to getResults (never getAllMatches) and keeps FINISHED only', async () => {
    pm.getResults.mockResolvedValue(everyStatus());
    const r = await refreshEndpoint(RECENT_KEY, 900, 1800, { caller: 'test' });
    expect(r.status).toBe('ok');
    expect(pm.getResults).toHaveBeenCalledWith('PL', { dateFrom: W.from, dateTo: W.to }); // DEP-0.1 F4: pinned to the key window
    expect(pm.getAllMatches).not.toHaveBeenCalled();
    expect(main(RECENT_KEY)?.data.matches.map((x) => x.status)).toEqual(['FINISHED']);
  });

  test.each(ALL_STATUSES.filter((s) => s !== 'FINISHED'))('status %s is excluded from results feeds', (status) => {
    expect(policy.onlyFinished({ matches: [m(1, status), m(2, 'FINISHED')] }).matches.map((x) => x.id)).toEqual([2]);
  });

  test('recent key whose window differs from the provider window is refused (no wrong-window data stored)', async () => {
    const stale = '/competitions/PL/matches?dateFrom=2026-10-25&dateTo=2026-11-24';
    const r = await refreshEndpoint(stale, 900, 1800, { caller: 'test' });
    expect(r.reason).toBe('window_mismatch');
    expect(pm.getResults).not.toHaveBeenCalled();
  });

  test('status=FINISHED key dispatches to getAllMatches and keeps FINISHED only (was a 30-day all-status window)', async () => {
    pm.getAllMatches.mockResolvedValue(everyStatus());
    await refreshEndpoint(FINISHED_KEY, 900, 43_200, { caller: 'test' });
    expect(pm.getAllMatches).toHaveBeenCalledWith('WC');
    expect(pm.getResults).not.toHaveBeenCalled();
    expect(main(FINISHED_KEY)?.data.matches.every((x) => x.status === 'FINISHED')).toBe(true);
  });

  test('api-football-shaped results (provider tag, kick-off lastUpdated) are accepted and filtered the same way', async () => {
    pm.getResults.mockResolvedValue({ matches: [m(1, 'FINISHED', { provider: 'api-football' }), m(2, 'POSTPONED', { provider: 'api-football' })] });
    const r = await refreshEndpoint(RECENT_KEY, 900, 1800, { caller: 'test' });
    expect(r.status).toBe('ok');
    expect(main(RECENT_KEY)?.data.matches.map((x) => x.id)).toEqual([1]);
  });

  test('upcoming and live keys keep their existing dispatch', async () => {
    pm.getFixtures.mockResolvedValue({ matches: [], resultSet: { count: 0 } });
    await refreshEndpoint('/competitions/PL/matches?status=SCHEDULED,TIMED', 900, 1800, { caller: 'test' });
    expect(pm.getFixtures).toHaveBeenCalledWith('PL');
    expect(policy.classifyEndpoint('/competitions/WC/matches').kind).toBe('all');
  });
});

describe('policy helpers', () => {
  test('classifyEndpoint', () => {
    expect(policy.classifyEndpoint(TODAY_KEY)).toEqual({ kind: 'today', dateFrom: TODAY, dateTo: TODAY });
    expect(policy.classifyEndpoint(RECENT_KEY)).toMatchObject({ kind: 'recent', competition: 'PL' });
    expect(policy.classifyEndpoint('/competitions/PL/standings')).toEqual({ kind: 'standings', competition: 'PL' });
    expect(policy.classifyEndpoint('/matches?status=IN_PLAY,PAUSED').kind).toBe('other');
  });
  test('resultsWindow mirrors the adapters (30 days back, UTC)', () => {
    expect(policy.resultsWindow(NOW)).toEqual({ dateFrom: W.from, dateTo: W.to });
  });
  test('shrink guard never applies to upcoming (it legitimately empties at season end)', () => {
    expect(policy.shouldRejectEmpty('upcoming', { matches: [] }, [{ matches: [1] }])).toBe(false);
    // Batch 1: league upcoming fixtures keep a 7-day last-known-good copy.
    expect(policy.drTtlSec('upcoming')).toBe(7 * 24 * 3_600);
  });
});

describe('A4 — provider lastUpdated semantics', () => {
  const ds = require('@/lib/data-status') as typeof import('@/lib/data-status');
  const fd = require('@/lib/football-day') as typeof import('@/lib/football-day');
  const now = Date.parse('2026-11-25T16:00:00Z');
  const kickoff = '2026-11-25T15:00:00Z';

  test('api-football kick-off time is never treated as an update time', () => {
    const af = m(1, 'IN_PLAY', { provider: 'api-football', lastUpdated: kickoff });
    expect(Number.isNaN(ds.providerUpdateMs(af))).toBe(true);
    expect(ds.latestProviderUpdate([af])).toBeNull();
    // Would be STALE (60 min old) if kick-off were mistaken for an update time.
    expect(ds.resolveLiveMatchState(af, now)).toEqual({ status: 'DELAYED', reason: 'ok', lastUpdated: null });
  });

  test('football-data records keep their real provider timestamp', () => {
    const f = m(2, 'IN_PLAY', { lastUpdated: '2026-11-25T15:58:00Z' });
    expect(ds.latestProviderUpdate([f])).toBe('2026-11-25T15:58:00.000Z');
  });

  test('merge does not let an api-football kick-off "timestamp" beat a newer football-data record', () => {
    const fdRec = m(7, 'IN_PLAY', { lastUpdated: '2026-11-25T15:30:00Z' });
    const afRec = m(7, 'TIMED', { provider: 'api-football', lastUpdated: '2026-11-25T20:00:00Z' });
    expect(fd.mergeMatches([fdRec], [afRec])[0].status).toBe('IN_PLAY');
  });
});
