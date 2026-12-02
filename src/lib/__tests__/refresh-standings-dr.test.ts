/**
 * INC-STANDINGS-AVAILABILITY-002 — standings last-known-good (DR) persistence.
 *
 * Unit tests for refreshEndpoint()'s MAIN + DR write behavior and the existing
 * readKVOnly() MAIN -> DR fallback. All KV / provider / rate-safe dependencies
 * are mocked — no real IO, no provider calls, no KV mutation.
 *
 * Source: src/lib/refresh.ts (refreshEndpoint), src/lib/kv-cache.ts (readKVOnly)
 */
import { ApiUnavailableError } from '@/lib/errors';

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

import { refreshEndpoint } from '@/lib/refresh';
import { providerManager } from '@/lib/providers/manager';
import { isRateSafeModeActive } from '@/lib/rate-safe';
import { kv } from '@vercel/kv';

const setMock      = kv.set as jest.Mock;
const delMock      = kv.del as jest.Mock;
const getStandings = providerManager.getStandings as jest.Mock;
const rateSafe     = isRateSafeModeActive as jest.Mock;

const STD  = '/competitions/PL/standings';
const MAIN = 'goalradar:/competitions/PL/standings';
const DR   = 'goalradar:dr:/competitions/PL/standings';
const SEVEN_DAYS = 7 * 24 * 3_600;

const validPayload = {
  standings: [{ type: 'TOTAL', table: [{ position: 1, team: { id: 57, name: 'Arsenal' }, points: 9 }] }],
  competition: { name: 'Premier League', emblem: '' },
};

const setKeys = () => setMock.mock.calls.map((c) => c[0] as string);

beforeEach(() => {
  setMock.mockReset().mockResolvedValue('OK');
  delMock.mockReset().mockResolvedValue(1);
  getStandings.mockReset();
  rateSafe.mockReset().mockReturnValue(false);
});

describe('INC-STANDINGS-AVAILABILITY-002 — standings DR persistence', () => {
  test('1+2. successful standings refresh writes MAIN (2h) and DR (7d)', async () => {
    getStandings.mockResolvedValue(validPayload);
    const res = await refreshEndpoint(STD, 3600, 7200, { caller: 'test' });
    expect(res.status).toBe('ok');
    expect(setKeys()).toEqual(expect.arrayContaining([MAIN, DR]));
    expect(setMock.mock.calls.find((c) => c[0] === MAIN)?.[2]).toEqual({ ex: 7200 });
    expect(setMock.mock.calls.find((c) => c[0] === DR)?.[2]).toEqual({ ex: SEVEN_DAYS });
  });

  test('3. provider failure writes NEITHER MAIN nor DR', async () => {
    getStandings.mockRejectedValue(new ApiUnavailableError('disabled'));
    const res = await refreshEndpoint(STD, 3600, 7200, { caller: 'test' });
    expect(res.status).toBe('error');
    expect(setMock).not.toHaveBeenCalled();
  });

  test('4. rate-safe skip writes NEITHER MAIN nor DR (and no provider call)', async () => {
    rateSafe.mockReturnValue(true);
    const res = await refreshEndpoint(STD, 3600, 7200, { caller: 'test' });
    expect(res.status).toBe('skipped');
    expect(setMock).not.toHaveBeenCalled();
    expect(getStandings).not.toHaveBeenCalled();
  });

  test('5. malformed/empty payload writes NEITHER MAIN nor DR', async () => {
    getStandings.mockResolvedValue({ standings: [], competition: { name: 'PL', emblem: '' } });
    const res = await refreshEndpoint(STD, 3600, 7200, { caller: 'test' });
    expect(res.status).toBe('error');
    expect(setMock).not.toHaveBeenCalled();
  });

  test('5b. a TOTAL table with zero rows is invalid → no write', async () => {
    getStandings.mockResolvedValue({ standings: [{ type: 'TOTAL', table: [] }], competition: { name: 'PL', emblem: '' } });
    const res = await refreshEndpoint(STD, 3600, 7200, { caller: 'test' });
    expect(res.status).toBe('error');
    expect(setMock).not.toHaveBeenCalled();
  });

  test('6+7. failure never deletes MAIN/DR and never writes empty (last-known-good preserved)', async () => {
    getStandings.mockRejectedValue(new ApiUnavailableError('disabled'));
    await refreshEndpoint(STD, 3600, 7200, { caller: 'test' });
    expect(delMock).not.toHaveBeenCalled();
    expect(setMock).not.toHaveBeenCalled();
  });

  test('DR write is scoped to standings — non-standings endpoint gets no DR key', async () => {
    (providerManager.getAllMatches as jest.Mock).mockResolvedValue({ matches: [] });
    const res = await refreshEndpoint('/competitions/WC/matches', 3600, 7200, { caller: 'test' });
    expect(res.status).toBe('ok');
    const keys = setKeys();
    expect(keys).toContain('goalradar:/competitions/WC/matches');
    expect(keys.some((k) => k.startsWith('goalradar:dr:'))).toBe(false);
  });

  test('DR write failure is fire-and-forget (does not fail the task)', async () => {
    getStandings.mockResolvedValue(validPayload);
    setMock.mockImplementation((key: string) =>
      key.startsWith('goalradar:dr:') ? Promise.reject(new Error('DR down')) : Promise.resolve('OK'),
    );
    const res = await refreshEndpoint(STD, 3600, 7200, { caller: 'test' });
    expect(res.status).toBe('ok'); // MAIN succeeded; DR failure swallowed
  });
});

describe('8. existing read fallback MAIN -> DR (readKVOnly, unchanged)', () => {
  test('MAIN missing + DR present returns the DR last-known-good data', async () => {
    process.env.KV_REST_API_URL   = 'http://test';
    process.env.KV_REST_API_TOKEN = 'test';
    jest.resetModules();
    /* eslint-disable @typescript-eslint/no-require-imports -- jest.resetModules() needs fresh requires */
    const { readKVOnly } = require('@/lib/kv-cache');
    const { kv: freshKv } = require('@vercel/kv');
    /* eslint-enable @typescript-eslint/no-require-imports */
    (freshKv.get as jest.Mock).mockReset()
      .mockResolvedValueOnce(null)                                             // MAIN miss
      .mockResolvedValueOnce({ data: validPayload, fetchedAt: 1, freshUntil: 0 }); // DR hit
    const out = await readKVOnly('/competitions/PL/standings');
    expect(out).toEqual(validPayload);
    expect((freshKv.get as jest.Mock).mock.calls[0][0]).toBe(MAIN);
    expect((freshKv.get as jest.Mock).mock.calls[1][0]).toBe(DR);
  });
});
