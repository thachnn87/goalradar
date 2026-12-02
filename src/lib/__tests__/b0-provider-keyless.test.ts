/**
 * Batch 0 — the provider manager fails closed when FOOTBALL_API_KEY is missing:
 * no network request, no failover to api-football, typed `not_configured` error.
 */
import { ApiUnavailableError } from '@/lib/errors';

type Manager = typeof import('@/lib/providers/manager');

function loadManager(env: Record<string, string | undefined>): Manager['providerManager'] {
  const saved = { ...process.env };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  let pm: Manager['providerManager'] | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    pm = (require('@/lib/providers/manager') as Manager).providerManager;
  });
  process.env = saved;
  return pm!;
}

describe('provider manager without credentials', () => {
  const fetchSpy = jest.fn();
  beforeEach(() => {
    fetchSpy.mockReset();
    (globalThis as { fetch: unknown }).fetch = fetchSpy;
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  test('no key → not_configured, zero network calls, no failover even if AF is keyed', async () => {
    const pm = loadManager({ FOOTBALL_API_KEY: undefined, API_FOOTBALL_KEY: 'af-key', ENABLE_API_FOOTBALL: 'true' });
    await expect(pm.getLiveMatches()).rejects.toMatchObject({ name: 'ApiUnavailableError', reason: 'not_configured' });
    // isolateModules loads a separate errors module, so compare by shape not class.
    await expect(pm.getStandings('PL')).rejects.toMatchObject({ name: new ApiUnavailableError().name, reason: 'not_configured' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('blank key counts as missing', async () => {
    const pm = loadManager({ FOOTBALL_API_KEY: '   ' });
    await expect(pm.getLiveMatches()).rejects.toMatchObject({ reason: 'not_configured' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
