/**
 * DEP-0 A3 — API-Football season protection and the standings
 * season-regression write guard. No network: global fetch is stubbed and
 * KV is the in-memory fake.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
process.env.KV_REST_API_URL   = 'https://fake-kv.test';
process.env.KV_REST_API_TOKEN = 'fake-token';
// Batch 0: the manager fails closed without provider keys, so the failover
// scenarios below need (test-only) keys configured before the module loads.
process.env.FOOTBALL_API_KEY  = 'test-fd-key';
process.env.API_FOOTBALL_KEY  = 'test-af-key';

import type { FakeKv } from './helpers/fake-kv';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const { SeasonUnverifiedError } = require('@/lib/errors') as typeof import('@/lib/errors');
const af = require('@/lib/providers/api-football') as typeof import('@/lib/providers/api-football');
const policy = require('@/lib/match-feed-policy') as typeof import('@/lib/match-feed-policy');

const NOV_2026 = Date.parse('2026-11-25T12:00:00Z');
let fetchSpy: jest.SpyInstance;

beforeEach(() => {
  kv.reset();
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () =>
    new Response(JSON.stringify({ errors: [], results: 0, response: [] }), { status: 200 }));
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('A3 — api-football season resolution', () => {
  test('the six leagues have no verified season → every season-scoped lookup throws', () => {
    for (const code of ['PL', 'PD', 'BL1', 'SA', 'FL1', 'CL']) {
      expect(() => af.leagueFor(code, NOV_2026)).toThrow(SeasonUnverifiedError);
    }
  });

  test('the legacy hard-coded 2025 is kept for audit but never used', () => {
    expect(af.API_FOOTBALL_SEASONS.PL.legacySeason).toBe(2025);
    expect(af.API_FOOTBALL_SEASONS.PL.verified).toBeUndefined();
  });

  test('WC is a fixed edition (2026) and always resolves', () => {
    expect(af.leagueFor('WC', NOV_2026)).toEqual({ leagueId: 1, season: 2026 });
  });

  test('a verified window is honoured inclusively and refused outside it (no calendar-year guessing)', () => {
    const cfg = { PL: { leagueId: 39, verified: { season: 2026, validFrom: '2026-07-01', validTo: '2027-06-30' } } };
    expect(af.leagueFor('PL', Date.parse('2026-07-01T00:00:00Z'), cfg)).toEqual({ leagueId: 39, season: 2026 });
    expect(af.leagueFor('PL', Date.parse('2027-06-30T23:59:59Z'), cfg)).toEqual({ leagueId: 39, season: 2026 });
    expect(() => af.leagueFor('PL', Date.parse('2027-07-01T00:00:00Z'), cfg)).toThrow(SeasonUnverifiedError);
    expect(() => af.leagueFor('XX', NOV_2026, cfg)).toThrow(/unknown competition/);
  });

  test('season-scoped provider methods refuse WITHOUT any HTTP request', async () => {
    const p = new af.ApiFootballProvider();
    await expect(p.getStandings('PL')).rejects.toBeInstanceOf(SeasonUnverifiedError);
    await expect(p.getFixtures('PD')).rejects.toBeInstanceOf(SeasonUnverifiedError);
    await expect(p.getResults('SA')).rejects.toBeInstanceOf(SeasonUnverifiedError);
    await expect(p.getAllMatches('CL')).rejects.toBeInstanceOf(SeasonUnverifiedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('season-independent methods are unaffected (live still queries the API)', async () => {
    const p = new af.ApiFootballProvider();
    await expect(p.getLiveMatches()).resolves.toEqual({ matches: [] });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('A3 — manager keeps the primary error when the fallback season is unverified', () => {
  test('FD timeout + AF season-unverified → ApiUnavailableError(timeout), not a season error', async () => {
    let manager!: typeof import('@/lib/providers/manager');
    jest.isolateModules(() => {
      jest.doMock('@/lib/providers/football-data', () => ({
        FootballDataProvider: class {
          getStandings() { return Promise.reject(new (require('@/lib/errors').ApiUnavailableError)('timeout')); }
        },
      }));
      manager = require('@/lib/providers/manager');
    });
    const errors = require('@/lib/errors') as typeof import('@/lib/errors');
    const err = await manager.providerManager.getStandings('PL').catch((e: unknown) => e) as Error & { reason?: string };
    expect(err.name).toBe('ApiUnavailableError');
    expect(err.reason).toBe('timeout');
    expect(err).not.toBeInstanceOf(errors.SeasonUnverifiedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('A3 — standings season-regression write guard', () => {
  const table = { standings: [{ type: 'TOTAL', table: [{ position: 1 }] }], competition: { name: 'PL', emblem: '' } };
  const season = (start: string) => ({ ...table, season: { startDate: start, endDate: '2099-01-01' } });

  test('verdicts', () => {
    expect(policy.standingsSeasonVerdict(season('2026-08-15'), [])).toBe('ok');
    expect(policy.standingsSeasonVerdict(season('2026-08-15'), [season('2026-08-15')])).toBe('ok');
    expect(policy.standingsSeasonVerdict(season('2027-08-14'), [season('2026-08-15')])).toBe('ok');
    expect(policy.standingsSeasonVerdict(season('2025-08-15'), [season('2026-08-15')])).toBe('season_regression');
    expect(policy.standingsSeasonVerdict(table, [season('2026-08-15')])).toBe('season_unverified');
    expect(policy.standingsSeasonVerdict(season('2025-08-15'), [table, season('2026-08-15')])).toBe('season_regression');
  });

  describe('refreshEndpoint', () => {
    const KEY = '/competitions/PL/standings';
    let refresh: typeof import('@/lib/refresh');
    let pm: { getStandings: jest.Mock };
    beforeEach(() => {
      jest.isolateModules(() => {
        jest.doMock('@/lib/providers/manager', () => ({ providerManager: { getStandings: jest.fn() } }));
        jest.doMock('@/lib/rate-safe', () => ({ isRateSafeModeActive: () => false, logRateSafeSkip: jest.fn(), getEndpointBlock: () => null }));
        refresh = require('@/lib/refresh');
        pm = require('@/lib/providers/manager').providerManager;
      });
    });

    test('older-season payload never overwrites current-season MAIN/DR', async () => {
      kv.seed(`goalradar:${KEY}`, { data: season('2026-08-15'), fetchedAt: 1, freshUntil: 1 }, 7200);
      pm.getStandings.mockResolvedValue(season('2025-08-15'));
      const r = await refresh.refreshEndpoint(KEY, 3600, 7200, { caller: 'test' });
      expect(r).toMatchObject({ status: 'error', reason: 'season_regression' });
      expect(kv.set).not.toHaveBeenCalled();
    });

    test('payload without a season never overwrites season-identified data (only DR present)', async () => {
      kv.seed(`goalradar:dr:${KEY}`, { data: season('2026-08-15'), fetchedAt: 1, freshUntil: 0 }, 3600);
      pm.getStandings.mockResolvedValue(table);
      const r = await refresh.refreshEndpoint(KEY, 3600, 7200, { caller: 'test' });
      expect(r.reason).toBe('season_unverified');
      expect(kv.set).not.toHaveBeenCalled();
    });

    test('same or newer season is written (MAIN + 7 d DR)', async () => {
      kv.seed(`goalradar:${KEY}`, { data: season('2026-08-15'), fetchedAt: 1, freshUntil: 1 }, 7200);
      pm.getStandings.mockResolvedValue(season('2026-08-15'));
      const r = await refresh.refreshEndpoint(KEY, 3600, 7200, { caller: 'test' });
      expect(r.status).toBe('ok');
      expect(kv.set.mock.calls.map((c: unknown[]) => c[0])).toEqual(expect.arrayContaining([`goalradar:${KEY}`, `goalradar:dr:${KEY}`]));
    });

    test('unreadable cache → fail closed (no write)', async () => {
      kv.failNext('get');
      pm.getStandings.mockResolvedValue(season('2026-08-15'));
      const r = await refresh.refreshEndpoint(KEY, 3600, 7200, { caller: 'test' });
      expect(r.reason).toBe('season_unverified');
      expect(kv.set).not.toHaveBeenCalled();
    });
  });
});
