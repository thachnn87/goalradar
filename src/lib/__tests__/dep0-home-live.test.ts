/**
 * DEP-0 homepage live fallback (src/lib/home-live.ts).
 * Pure resolution tests + the single-MGET reader against a mocked KV.
 * No provider module is loaded by home-live (asserted below).
 */
 
jest.mock('@vercel/kv', () => ({ kv: { mget: jest.fn() } }));
jest.mock('@/lib/providers/manager', () => { throw new Error('home-live must not load the provider manager'); });

import { kv } from '@vercel/kv';
import {
  resolveHomeLive, readHomeLiveInputs, getHomeLive, type HomeLiveInputs, _resetHomeLiveMemo,
  LIVE_MAIN_MAX_AGE_MS, TODAY_DELAYED_MAX_MS, TODAY_STALE_MAX_MS, LIVE_DR_MAX_AGE_MS,
} from '@/lib/home-live';
import type { Match, MatchStatus } from '@/lib/types';
import { _resetKvBreaker } from '@/lib/kv-breaker';

const NOW = Date.parse('2026-11-25T16:00:00Z');
const m = (id: number, status: MatchStatus, lastUpdated = '2026-11-25T15:50:00Z') =>
  ({ id, status, utcDate: '2026-11-25T15:00:00Z', lastUpdated }) as Match;
const none: HomeLiveInputs = { liveMain: null, liveDr: null, todayMain: null, todayDr: null };
const live = (matches: Match[], ageMs: number) => ({ matches, fetchedAt: NOW - ageMs });
const today = (matches: Match[], ageMs: number) => ({ data: { matches }, fetchedAt: NOW - ageMs, freshUntil: 0 });
const mget = kv.mget as jest.Mock;

beforeEach(() => {
  mget.mockReset();
  _resetHomeLiveMemo(); // 2026-12-03: in-process memo — isolate tests
  _resetKvBreaker();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  process.env.KV_REST_API_URL = 'https://fake-kv.test';
  process.env.KV_REST_API_TOKEN = 'fake-token';
});
afterEach(() => jest.restoreAllMocks());

describe('resolveHomeLive', () => {
  test('fresh live key → DELAYED (never "live"), with its real fetch time', () => {
    const r = resolveHomeLive({ ...none, liveMain: live([m(1, 'IN_PLAY'), m(2, 'PAUSED')], 10_000) }, NOW);
    expect(r.status).toBe('DELAYED');
    expect(r.matches.map((x) => x.id)).toEqual([1, 2]);
    expect(r.asOfMs).toBe(NOW - 10_000);
  });

  test('expired live key + recent today feed → DELAYED from today feed', () => {
    const r = resolveHomeLive({ ...none, liveMain: live([m(1, 'IN_PLAY')], LIVE_MAIN_MAX_AGE_MS + 1), todayMain: today([m(3, 'IN_PLAY'), m(4, 'TIMED')], 5 * 60_000) }, NOW);
    expect(r).toMatchObject({ status: 'DELAYED', asOfMs: NOW - 5 * 60_000 });
    expect(r.matches.map((x) => x.id)).toEqual([3]);
  });

  test('today feed older than the delayed window but within the stale window → STALE', () => {
    const r = resolveHomeLive({ ...none, todayMain: today([m(3, 'IN_PLAY')], TODAY_DELAYED_MAX_MS + 60_000) }, NOW);
    expect(r.status).toBe('STALE');
  });

  test('today DR copy is used when MAIN is gone, with the DR fetch time', () => {
    const r = resolveHomeLive({ ...none, todayDr: today([m(5, 'IN_PLAY')], 2 * 60_000) }, NOW);
    expect(r).toMatchObject({ status: 'DELAYED', asOfMs: NOW - 2 * 60_000 });
  });

  test('live DR is used only when recent, and only as STALE', () => {
    expect(resolveHomeLive({ ...none, liveDr: live([m(6, 'IN_PLAY')], LIVE_DR_MAX_AGE_MS - 1000) }, NOW).status).toBe('STALE');
    expect(resolveHomeLive({ ...none, liveDr: live([m(6, 'IN_PLAY')], 3 * 24 * 3600_000) }, NOW))
      .toEqual({ status: 'UNAVAILABLE', matches: [], asOfMs: null, liveIds: null });
  });

  test('data older than every window is never shown as in play', () => {
    const r = resolveHomeLive({ ...none, todayMain: today([m(3, 'IN_PLAY')], TODAY_STALE_MAX_MS + 1) }, NOW);
    expect(r).toEqual({ status: 'UNAVAILABLE', matches: [], asOfMs: null, liveIds: null });
  });

  test('a newer FINISHED record in today feed hides an older in-play copy from live DR', () => {
    const r = resolveHomeLive({
      ...none,
      liveDr: live([m(7, 'IN_PLAY', '2026-11-25T15:40:00Z')], 15 * 60_000),
      todayMain: today([m(7, 'FINISHED', '2026-11-25T15:55:00Z')], 60_000),
    }, NOW);
    expect(r.matches).toEqual([]);
    expect(r.status).toBe('EMPTY_VALID');
  });

  test('a recent source with nothing in play → EMPTY_VALID; only stale sources → UNAVAILABLE (not empty)', () => {
    expect(resolveHomeLive({ ...none, todayMain: today([m(8, 'TIMED')], 60_000) }, NOW).status).toBe('EMPTY_VALID');
    expect(resolveHomeLive({ ...none, todayMain: today([m(8, 'TIMED')], TODAY_DELAYED_MAX_MS + 60_000) }, NOW).status).toBe('UNAVAILABLE');
  });

  test('nothing cached → UNAVAILABLE; malformed entries are ignored', () => {
    expect(resolveHomeLive(none, NOW).status).toBe('UNAVAILABLE');
    expect(resolveHomeLive({ ...none, liveMain: { matches: 'x', fetchedAt: NOW } }, NOW).status).toBe('UNAVAILABLE');
    expect(resolveHomeLive({ ...none, liveMain: { matches: [m(1, 'IN_PLAY')], fetchedAt: 'yesterday' } }, NOW).status).toBe('UNAVAILABLE');
  });
});

describe('readHomeLiveInputs', () => {
  test('one MGET of exactly the four keys', async () => {
    mget.mockResolvedValue([live([m(1, 'IN_PLAY')], 5000), null, null, null]);
    const r = await readHomeLiveInputs('2026-11-25');
    expect(mget).toHaveBeenCalledTimes(1);
    expect(mget).toHaveBeenCalledWith(
      'goalradar:live:matches', 'goalradar:dr:live:matches',
      'goalradar:/matches?dateFrom=2026-11-25&dateTo=2026-11-25', 'goalradar:dr:/matches?dateFrom=2026-11-25&dateTo=2026-11-25',
    );
    expect(r.liveMain).not.toBeNull();
  });

  test('KV error or KV not configured → UNAVAILABLE, no throw', async () => {
    mget.mockRejectedValue(new Error('ERR max requests limit exceeded'));
    expect((await getHomeLive(new Date(NOW))).status).toBe('UNAVAILABLE');
    delete process.env.KV_REST_API_URL;
    mget.mockClear();
    expect((await getHomeLive(new Date(NOW))).status).toBe('UNAVAILABLE');
    expect(mget).not.toHaveBeenCalled();
  });
});

describe('readHomeLiveInputs — 2026-12-03 in-process memo (INC KV read amplification)', () => {
  test('second read within the TTL issues no MGET; a new day or expiry re-reads', async () => {
    const { HOME_LIVE_CACHE_TTL_MS } = await import('@/lib/home-live');
    mget.mockResolvedValue([live([m(1, 'IN_PLAY')], 5000), null, null, null]);
    await readHomeLiveInputs('2026-11-25', NOW);
    await readHomeLiveInputs('2026-11-25', NOW + 1_000);
    expect(mget).toHaveBeenCalledTimes(1);
    await readHomeLiveInputs('2026-11-26', NOW + 2_000);
    expect(mget).toHaveBeenCalledTimes(2);
    await readHomeLiveInputs('2026-11-26', NOW + 2_000 + HOME_LIVE_CACHE_TTL_MS);
    expect(mget).toHaveBeenCalledTimes(3);
  });
});
