/**
 * ORCH-001 — refreshEndpoint / refreshLiveMatches failure reasons and the
 * rate-safe scope. Provider manager, rate-safe and KV are mocked.
 */
jest.mock('@vercel/kv', () => ({
  kv: { set: jest.fn(), get: jest.fn(), del: jest.fn() },
}));
jest.mock('@/lib/providers/manager', () => ({
  providerManager: {
    getStandings: jest.fn(), getFixtures: jest.fn(), getResults: jest.fn(),
    getAllMatches: jest.fn(), getLiveMatches: jest.fn(), getTodayMatches: jest.fn(),
    getTeam: jest.fn(),
  },
}));
jest.mock('@/lib/rate-safe', () => ({
  isRateSafeModeActive: jest.fn(() => false),
  logRateSafeSkip: jest.fn(),
  getEndpointBlock: jest.fn(() => null), // Batch 1 endpoint isolation (no block)
}));

import { ApiUnavailableError, NotFoundError } from '@/lib/errors';
import { refreshEndpoint, refreshLiveMatches, classifyProviderError } from '@/lib/refresh';
import { providerManager } from '@/lib/providers/manager';
import { isRateSafeModeActive } from '@/lib/rate-safe';
import { kv } from '@vercel/kv';

const pm       = providerManager as unknown as Record<string, jest.Mock>;
const rateSafe = isRateSafeModeActive as jest.Mock;

beforeEach(() => {
  (kv.set as jest.Mock).mockReset().mockResolvedValue('OK');
  Object.values(pm).forEach((m) => m.mockReset());
  rateSafe.mockReset().mockReturnValue(false);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('ORCH-001 provider failure reasons are distinguished', () => {
  test.each([
    [new ApiUnavailableError('disabled'),   'provider_forbidden'],     // HTTP 403
    [new ApiUnavailableError('rate_limit'), 'provider_rate_limited'],  // HTTP 429
    [new ApiUnavailableError('timeout'),    'provider_timeout'],       // abort
    [new ApiUnavailableError('http'),       'provider_http_error'],    // 5xx / 4xx
    [new ApiUnavailableError('unknown'),    'provider_unavailable'],   // network
    [new NotFoundError(),                   'provider_not_found'],     // 404
    [new Error('no mapping'),               'exception'],
  ])('%p → %s', async (err, reason) => {
    expect(classifyProviderError(err)).toBe(reason);
    pm.getStandings.mockRejectedValue(err);
    const r = await refreshEndpoint('/competitions/PL/standings', 3600, 7200, { caller: 'test' });
    expect(r).toMatchObject({ status: 'error', reason });
  });

  test('invalid standings payload → invalid_payload (nothing written)', async () => {
    pm.getStandings.mockResolvedValue({ standings: [] });
    const r = await refreshEndpoint('/competitions/PL/standings', 3600, 7200, { caller: 'test' });
    expect(r).toMatchObject({ status: 'error', reason: 'invalid_payload' });
    expect(kv.set).not.toHaveBeenCalled();
  });

  test('KV write failure → kv_write_failed', async () => {
    pm.getTeam.mockResolvedValue({ id: 1 });
    (kv.set as jest.Mock).mockRejectedValueOnce(new Error('ERR max requests limit exceeded'));
    const r = await refreshEndpoint('/teams/1', 60, 120, { caller: 'test' });
    expect(r).toMatchObject({ status: 'error', reason: 'kv_write_failed' });
  });

  test('live-matches failure carries a reason too', async () => {
    pm.getLiveMatches.mockRejectedValue(new ApiUnavailableError('rate_limit'));
    expect(await refreshLiveMatches()).toMatchObject({ status: 'error', reason: 'provider_rate_limited' });
  });
});

describe('ORCH-001 rate-safe scope', () => {
  test('rate-safe skips provider refresh tasks (standings, teams) with reason rate_safe and no provider call', async () => {
    rateSafe.mockReturnValue(true);
    const a = await refreshEndpoint('/competitions/PL/standings', 3600, 7200, { caller: 'test' });
    const b = await refreshEndpoint('/teams/5', 60, 120, { caller: 'test' });
    expect(a).toMatchObject({ status: 'skipped', reason: 'rate_safe' });
    expect(b).toMatchObject({ status: 'skipped', reason: 'rate_safe' });
    expect(pm.getStandings).not.toHaveBeenCalled();
    expect(pm.getTeam).not.toHaveBeenCalled();
  });

  test('rate-safe does NOT block live matches (intended exemption)', async () => {
    rateSafe.mockReturnValue(true);
    pm.getLiveMatches.mockResolvedValue({ matches: [] });
    const r = await refreshLiveMatches();
    expect(r.status).toBe('ok');
    expect(pm.getLiveMatches).toHaveBeenCalledTimes(1);
  });
});
