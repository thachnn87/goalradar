/**
 * DEP-0.1 (F1) — authority-cache cold rebuild does not process the 104-match
 * WC FINISHED feed while WC-2026 is served from the frozen dataset.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
let mockWcFrozen = true;
jest.mock('@/lib/wc-frozen', () => ({ get WC_2026_HISTORICAL_AVAILABLE() { return mockWcFrozen; } }));
jest.mock('@vercel/kv', () => ({ kv: { mget: jest.fn(), set: jest.fn(async () => 'OK'), get: jest.fn(async () => null) } }));
jest.mock('@/lib/kv-cache', () => ({ readKVOnly: jest.fn() }));
jest.mock('@/lib/api', () => ({ getWCLiveMatches: jest.fn(async () => ({ matches: [] })) }));

import type { Match } from '@/lib/types';

const FINISHED_KEY = '/competitions/WC/matches?status=FINISHED';
const fin = (id: number) => ({
  id, status: 'FINISHED', utcDate: '2026-07-01T18:00:00Z', lastUpdated: '2026-07-01T20:00:00Z',
  competition: { id: 2000, name: 'FIFA World Cup', code: 'WC', type: 'CUP', emblem: '' },
  homeTeam: { id: 1, name: 'A' }, awayTeam: { id: 2, name: 'B' },
  score: { winner: 'HOME_TEAM', duration: 'REGULAR', fullTime: { home: 1, away: 0 }, halfTime: { home: 0, away: 0 } },
}) as unknown as Match;

function load() {
  process.env.KV_REST_API_URL = 'https://fake-kv.test';
  process.env.KV_REST_API_TOKEN = 'fake-token';
  let mod!: typeof import('@/lib/authority-cache');
  let kvMod!: typeof import('@vercel/kv');
  let cache!: typeof import('@/lib/kv-cache');
  jest.isolateModules(() => {
    mod = require('@/lib/authority-cache');
    kvMod = require('@vercel/kv');
    cache = require('@/lib/kv-cache');
  });
  const read = cache.readKVOnly as unknown as jest.Mock;
  read.mockImplementation(async (key: string) =>
    key === FINISHED_KEY ? { matches: Array.from({ length: 104 }, (_, i) => fin(i + 1)) } : { matches: [] });
  const mget = kvMod.kv.mget as unknown as jest.Mock;
  mget.mockImplementation(async (...keys: string[]) => keys.map(() => null));
  return { mod, read, mget };
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); mockWcFrozen = true; });

test('frozen archive active → FINISHED feed not read, no 104-snapshot mget', async () => {
  mockWcFrozen = true;
  const { mod, read, mget } = load();
  const env = await mod.writeAuthorityCache('2026-11-25T12:00:00Z', 'test');
  expect(read.mock.calls.map((c) => c[0])).not.toContain(FINISHED_KEY);
  expect(mget).not.toHaveBeenCalled();
  expect(env.matchCount).toBe(0);
});

test('frozen gate off → FINISHED feed is read as before (behaviour preserved)', async () => {
  mockWcFrozen = false;
  const { mod, read, mget } = load();
  const env = await mod.writeAuthorityCache('2026-11-25T12:00:00Z', 'test');
  expect(read.mock.calls.map((c) => c[0])).toContain(FINISHED_KEY);
  expect(mget).toHaveBeenCalled();
  expect(env.matchCount).toBe(104);
});
