/**
 * DEP-0.1 (F2, F3) — stale and phantom in-play matches.
 *
 * F2: today's feed older than 45 min (MAIN or DR) or of unknown age never
 *     presents IN_PLAY as current; list-level notice shows the real fetch time.
 * F3: a fresh (≤ 60 s), valid live feed is authoritative for the in-play set.
 *
 * Pure resolvers + the additive KV meta read + rendered row/notice markup.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});

import { renderToStaticMarkup } from 'react-dom/server';
import { kv } from '@vercel/kv';
import type { FakeKv } from './helpers/fake-kv';
import {
  classifyTodayFeed, authoritativeLiveIds, lastKnownInPlayIds, resolveTodayListState, todayListNotice,
  TODAY_FEED_CURRENT_MAX_MS, LIVE_FEED_AUTHORITATIVE_MAX_MS, type TodayFeedState,
} from '@/lib/match-freshness';
import { resolveHomeLive, type HomeLiveInputs } from '@/lib/home-live';
import { TimezoneProvider } from '@/contexts/TimezoneContext';
import MatchRow from '@/components/ui/MatchRow';
import TodayFeedNotice from '@/components/ui/TodayFeedNotice';
import type { Match, MatchStatus } from '@/lib/types';

const NOW = Date.parse('2026-11-25T16:00:00Z');
const MIN = 60_000;
const m = (id: number, status: MatchStatus, lastUpdated = '2026-11-25T15:50:00Z', minute: number | null = null): Match => ({
  id, status, minute, utcDate: '2026-11-25T15:00:00Z', lastUpdated, matchday: 1, stage: 'REGULAR_SEASON', group: null,
  competition: { id: 2021, name: 'Premier League', code: 'PL', type: 'LEAGUE', emblem: '', area: { id: 1, name: 'England', code: 'ENG', flag: null } },
  homeTeam: { id: id * 10, name: `Home ${id}`, shortName: '', tla: 'HOM', crest: '' },
  awayTeam: { id: id * 10 + 1, name: `Away ${id}`, shortName: '', tla: 'AWY', crest: '' },
  score: { winner: null, duration: 'REGULAR', fullTime: { home: 1, away: 0 }, halfTime: { home: 1, away: 0 } },
} as Match);

const inProg = (ms: Match[]) => new Set(ms.filter((x) => x.status === 'IN_PLAY' || x.status === 'PAUSED').map((x) => x.id));
const feed = (tier: 'main' | 'dr', ageMs: number | null) =>
  classifyTodayFeed({ tier, fetchedAt: ageMs == null ? null : NOW - ageMs }, NOW);

// ─────────────────────────────────────────────────────────────────────────────
describe('F2 — classifyTodayFeed', () => {
  test('main copy fresh → CURRENT', () => {
    expect(feed('main', 5 * MIN)).toEqual({ freshness: 'CURRENT', tier: 'main', fetchedAt: NOW - 5 * MIN });
  });
  test('main copy approaching expiry (44 min) → still CURRENT; just past 45 min → LAST_KNOWN', () => {
    expect(feed('main', 44 * MIN).freshness).toBe('CURRENT');
    expect(feed('main', TODAY_FEED_CURRENT_MAX_MS).freshness).toBe('CURRENT');
    expect(feed('main', TODAY_FEED_CURRENT_MAX_MS + 1).freshness).toBe('LAST_KNOWN');
  });
  test('DR copy < 45 min → CURRENT (age decides, not tier)', () => {
    expect(feed('dr', 30 * MIN)).toMatchObject({ freshness: 'CURRENT', tier: 'dr' });
  });
  test('DR copy > 45 min → LAST_KNOWN with its real fetch time', () => {
    expect(feed('dr', 5 * 60 * MIN)).toEqual({ freshness: 'LAST_KNOWN', tier: 'dr', fetchedAt: NOW - 5 * 60 * MIN });
  });
  test('DR copy with unknown timestamp → LAST_KNOWN, no invented time', () => {
    expect(feed('dr', null)).toEqual({ freshness: 'LAST_KNOWN', tier: 'dr', fetchedAt: null });
    expect(classifyTodayFeed({ tier: 'main', fetchedAt: Number.NaN }, NOW)).toMatchObject({ freshness: 'LAST_KNOWN', fetchedAt: null });
  });
  test('no cache → UNAVAILABLE', () => {
    expect(classifyTodayFeed(null, NOW)).toEqual({ freshness: 'UNAVAILABLE', tier: 'miss', fetchedAt: null });
    expect(classifyTodayFeed({ tier: 'miss', fetchedAt: null }, NOW).freshness).toBe('UNAVAILABLE');
  });
});

describe('F2 — list resolution', () => {
  const finished = m(1, 'FINISHED', '2026-11-25T14:00:00Z');
  const playing  = m(2, 'IN_PLAY', '2026-11-25T15:10:00Z', 55);
  const halftime = m(3, 'PAUSED');
  const upcoming = m(4, 'TIMED');
  const list = [finished, playing, halftime, upcoming];
  const resolve = (today: TodayFeedState, shown = list) => {
    const lk = lastKnownInPlayIds(shown, { today, todayInProgressIds: inProg(shown), liveIds: null });
    return { lk, state: resolveTodayListState(shown, today, lk) };
  };

  test('current feed: in-progress shown as in play (DELAYED), nothing last-known', () => {
    const { lk, state } = resolve(feed('main', 5 * MIN));
    expect(lk.size).toBe(0);
    expect(state).toEqual({ status: 'DELAYED', fetchedAt: NOW - 5 * MIN });
  });
  test('current feed with nothing in progress → CURRENT', () => {
    expect(resolve(feed('main', 5 * MIN), [finished, upcoming]).state.status).toBe('CURRENT');
  });
  test('stale DR feed: only in-progress records become last known; finished + upcoming preserved', () => {
    const { lk, state } = resolve(feed('dr', 3 * 60 * MIN));
    expect([...lk].sort()).toEqual([2, 3]);
    expect(lk.has(finished.id)).toBe(false);
    expect(lk.has(upcoming.id)).toBe(false);
    expect(state).toEqual({ status: 'LAST_KNOWN', fetchedAt: NOW - 3 * 60 * MIN });
  });
  test('unknown timestamp: last known, notice says time not available', () => {
    const { lk, state } = resolve(feed('dr', null));
    expect(lk.size).toBe(2);
    expect(todayListNotice(state).text).toMatch(/^Last known data \(update time not available\)/);
  });
  test('valid empty list from a current feed → EMPTY_VALID', () => {
    expect(resolve(feed('main', 2 * MIN), []).state).toEqual({ status: 'EMPTY_VALID', fetchedAt: NOW - 2 * MIN });
  });
  test('cache miss is never EMPTY_VALID', () => {
    expect(resolve(classifyTodayFeed(null, NOW), []).state.status).toBe('UNAVAILABLE');
  });
  test('stale empty list is not EMPTY_VALID either', () => {
    expect(resolve(feed('dr', 2 * 60 * MIN), []).state.status).toBe('UNAVAILABLE');
  });
  test('miss but other feeds contributed rows → LAST_KNOWN (completeness unknown), in-progress last known', () => {
    const { lk, state } = resolve(classifyTodayFeed(null, NOW));
    expect(state).toEqual({ status: 'LAST_KNOWN', fetchedAt: null });
    expect([...lk].sort()).toEqual([2, 3]);
  });
});

describe('F2 — notice copy distinguishes current / delayed / last known / unavailable', () => {
  const at = NOW - 70 * MIN; // 14:50 UTC
  test.each([
    [{ status: 'CURRENT', fetchedAt: NOW - 5 * MIN }, 'normal', 'Updated 15:55 UTC.'],
    [{ status: 'DELAYED', fetchedAt: NOW - 5 * MIN }, 'normal', 'Updated 15:55 UTC · in-play scores may be delayed.'],
    [{ status: 'LAST_KNOWN', fetchedAt: at }, 'warn', 'Last known data from 14:50 UTC — this may be out of date. Matches marked "Last known" may have finished or changed.'],
    [{ status: 'EMPTY_VALID', fetchedAt: NOW - 5 * MIN }, 'normal', 'No matches today in the competitions we track. Updated 15:55 UTC.'],
    [{ status: 'UNAVAILABLE', fetchedAt: null }, 'warn', "Today's match data isn't available right now."],
  ] as const)('%o', (state, tone, text) => {
    expect(todayListNotice(state)).toEqual({ tone, text });
  });
  test('rendered notice: stale is announced (role=status), current is not', () => {
    expect(renderToStaticMarkup(<TodayFeedNotice state={{ status: 'LAST_KNOWN', fetchedAt: at }} />)).toContain('role="status"');
    expect(renderToStaticMarkup(<TodayFeedNotice state={{ status: 'CURRENT', fetchedAt: NOW } } />)).not.toContain('role="status"');
  });
});

describe('F2 — rendered rows', () => {
  const render = (el: React.ReactElement) => renderToStaticMarkup(<TimezoneProvider>{el}</TimezoneProvider>);
  test('last-known in-progress row says "Last known", never "In play"', () => {
    const html = render(<MatchRow match={m(2, 'IN_PLAY', '2026-11-25T15:10:00Z', 55)} nowMs={NOW} lastKnown />);
    expect(html).toContain('Last known');
    expect(html).toContain("55&#x27;");
    expect(html).not.toContain('>In play<');
    expect(html).toContain('last known score 1–0');
    expect(html).toContain('may have finished or changed');
  });
  test('current in-progress row is unchanged ("In play")', () => {
    const html = render(<MatchRow match={m(2, 'IN_PLAY', '2026-11-25T15:58:00Z')} nowMs={NOW} />);
    expect(html).toContain('In play');
    expect(html).not.toContain('Last known');
  });
  test('lastKnown has no effect on finished or upcoming rows', () => {
    expect(render(<MatchRow match={m(1, 'FINISHED')} nowMs={NOW} lastKnown />)).not.toContain('Last known');
    expect(render(<MatchRow match={m(4, 'TIMED')} nowMs={NOW} lastKnown />)).not.toContain('Last known');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('F3 — authoritativeLiveIds', () => {
  const live = (ms: Match[], ageMs: number) => ({ matches: ms, fetchedAt: NOW - ageMs });
  test('fresh live feed → its in-progress ids', () => {
    expect(authoritativeLiveIds(live([m(1, 'IN_PLAY'), m(2, 'PAUSED'), m(3, 'FINISHED')], 10_000), NOW)).toEqual(new Set([1, 2]));
  });
  test('fresh, valid, empty → empty set (nothing in play)', () => {
    expect(authoritativeLiveIds(live([], 5_000), NOW)).toEqual(new Set());
  });
  test('stale, missing, unknown-age or malformed → null (cannot vouch)', () => {
    expect(authoritativeLiveIds(live([m(1, 'IN_PLAY')], LIVE_FEED_AUTHORITATIVE_MAX_MS + 1), NOW)).toBeNull();
    expect(authoritativeLiveIds(null, NOW)).toBeNull();
    expect(authoritativeLiveIds({ matches: [m(1, 'IN_PLAY')], fetchedAt: null }, NOW)).toBeNull();
    expect(authoritativeLiveIds({ matches: 'x', fetchedAt: NOW }, NOW)).toBeNull();
    expect(authoritativeLiveIds({ matches: [{ id: 'x' }], fetchedAt: NOW }, NOW)).toBeNull();
  });
});

describe('F3 — lastKnownInPlayIds with a live feed', () => {
  const today = feed('main', 5 * MIN);
  const X = m(7, 'IN_PLAY');
  const run = (shown: Match[], liveIds: Set<number> | null) =>
    lastKnownInPlayIds(shown, { today, todayInProgressIds: inProg(shown), liveIds });

  test('live contains X, today contains X → current', () => {
    expect(run([X], new Set([7])).size).toBe(0);
  });
  test('live excludes X, today says X IN_PLAY → X not current', () => {
    expect(run([X], new Set([8]))).toEqual(new Set([7]));
  });
  test('live fresh and empty → every in-progress record is not current', () => {
    expect(run([X, m(9, 'PAUSED')], new Set())).toEqual(new Set([7, 9]));
  });
  test('live stale/missing (null) → current today feed vouches for X', () => {
    expect(run([X], null).size).toBe(0);
  });
  test('finished and postponed/cancelled records are never affected', () => {
    expect(run([m(1, 'FINISHED'), m(2, 'POSTPONED'), m(3, 'CANCELLED'), m(4, 'TIMED')], new Set()).size).toBe(0);
  });
});

describe('F3 — homepage "In play now" (resolveHomeLive)', () => {
  const none: HomeLiveInputs = { liveMain: null, liveDr: null, todayMain: null, todayDr: null };
  const live = (ms: Match[], ageMs: number) => ({ matches: ms, fetchedAt: NOW - ageMs });
  const today = (ms: Match[], ageMs: number) => ({ data: { matches: ms }, fetchedAt: NOW - ageMs });

  test('live contains X; today contains X → X shown, DELAYED', () => {
    const r = resolveHomeLive({ ...none, liveMain: live([m(7, 'IN_PLAY')], 10_000), todayMain: today([m(7, 'IN_PLAY')], 5 * MIN) }, NOW);
    expect(r.status).toBe('DELAYED');
    expect(r.matches.map((x) => x.id)).toEqual([7]);
    expect(r.liveIds).toEqual(new Set([7]));
  });
  test('live excludes X; today says X IN_PLAY → no phantom X', () => {
    const r = resolveHomeLive({ ...none, liveMain: live([m(8, 'IN_PLAY')], 10_000), todayMain: today([m(7, 'IN_PLAY'), m(8, 'IN_PLAY')], 5 * MIN) }, NOW);
    expect(r.matches.map((x) => x.id)).toEqual([8]);
  });
  test('live stale; today contains X → X shown from today (fallback policy)', () => {
    const r = resolveHomeLive({ ...none, liveMain: live([], 5 * MIN), todayMain: today([m(7, 'IN_PLAY')], 5 * MIN) }, NOW);
    expect(r.matches.map((x) => x.id)).toEqual([7]);
    expect(r.liveIds).toBeNull();
  });
  test('live empty and valid → no current matches, EMPTY_VALID, even if today says X IN_PLAY', () => {
    const r = resolveHomeLive({ ...none, liveMain: live([], 10_000), todayMain: today([m(7, 'IN_PLAY')], 5 * MIN), liveDr: live([m(7, 'IN_PLAY')], 5 * MIN) }, NOW);
    expect(r).toMatchObject({ status: 'EMPTY_VALID', matches: [] });
  });
  test('live missing → documented fallback (today ≤ 20 min DELAYED)', () => {
    expect(resolveHomeLive({ ...none, todayMain: today([m(7, 'IN_PLAY')], 5 * MIN) }, NOW).status).toBe('DELAYED');
  });
  test('finished match in today feed is not in play', () => {
    const r = resolveHomeLive({ ...none, todayMain: today([m(7, 'FINISHED')], 5 * MIN) }, NOW);
    expect(r).toMatchObject({ status: 'EMPTY_VALID', matches: [] });
  });
  test('postponed / cancelled are never in play', () => {
    const r = resolveHomeLive({ ...none, liveMain: live([], 10_000), todayMain: today([m(5, 'POSTPONED'), m(6, 'CANCELLED')], 5 * MIN) }, NOW);
    expect(r.matches).toEqual([]);
  });
  test('conflicting timestamps: newer FINISHED record wins even if live lists the id', () => {
    const r = resolveHomeLive({
      ...none,
      liveMain: live([m(7, 'IN_PLAY', '2026-11-25T15:40:00Z')], 10_000),
      todayMain: today([m(7, 'FINISHED', '2026-11-25T15:55:00Z')], 2 * MIN),
    }, NOW);
    expect(r.matches).toEqual([]);
  });
  test('conflicting timestamps: newer in-play record from live wins over older today record', () => {
    const r = resolveHomeLive({
      ...none,
      liveMain: live([m(7, 'IN_PLAY', '2026-11-25T15:58:00Z', 70)], 10_000),
      todayMain: today([m(7, 'IN_PLAY', '2026-11-25T15:30:00Z', 40)], 25 * MIN),
    }, NOW);
    expect(r.matches[0].minute).toBe(70);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('readKVOnlyWithMeta (additive; readKVOnly unchanged)', () => {
  const fake = kv as unknown as FakeKv;
  const KEY = '/matches?dateFrom=2026-11-25&dateTo=2026-11-25';
  let mod: typeof import('@/lib/kv-cache');
  beforeAll(() => {
    process.env.KV_REST_API_URL = 'https://fake-kv.test';
    process.env.KV_REST_API_TOKEN = 'fake-token';
    jest.isolateModules(() => { mod = require('@/lib/kv-cache'); });
  });
  beforeEach(() => { fake.reset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => jest.restoreAllMocks());

  test('main hit → tier main with its fetchedAt', async () => {
    fake.seed(`goalradar:${KEY}`, { data: { matches: [] }, fetchedAt: 123, freshUntil: 0 });
    expect(await mod.readKVOnlyWithMeta(KEY)).toEqual({ data: { matches: [] }, tier: 'main', fetchedAt: 123 });
  });
  test('main gone → DR with its own fetchedAt', async () => {
    fake.seed(`goalradar:dr:${KEY}`, { data: { matches: [1] }, fetchedAt: 99, freshUntil: 0 });
    expect(await mod.readKVOnlyWithMeta(KEY)).toEqual({ data: { matches: [1] }, tier: 'dr', fetchedAt: 99 });
  });
  test('entry without a usable fetchedAt → fetchedAt null (never invented)', async () => {
    fake.seed(`goalradar:dr:${KEY}`, { data: { matches: [] } });
    expect(await mod.readKVOnlyWithMeta(KEY)).toMatchObject({ tier: 'dr', fetchedAt: null });
  });
  test('miss → null; KV error → null', async () => {
    expect(await mod.readKVOnlyWithMeta(KEY)).toBeNull();
    fake.failNext('get', new Error('down'));
    expect(await mod.readKVOnlyWithMeta(KEY)).toBeNull();
  });
});

describe('live-cache meta (F3 input) — KV only, real data age, L1 behaviour', () => {
  const fake = kv as unknown as FakeKv;
  let lc: typeof import('@/lib/live-cache');
  beforeEach(() => {
    process.env.KV_REST_API_URL = 'https://fake-kv.test';
    process.env.KV_REST_API_TOKEN = 'fake-token';
    fake.reset();
    jest.isolateModules(() => { lc = require('@/lib/live-cache'); });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  // Batch 1 (ADR-012): live-cache is KV-only — the orchestrator is the only
  // writer; a render never calls a provider (global fetch must stay untouched).
  test('KV main written by the orchestrator → served with its real fetchedAt (authoritative while fresh)', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const at = Date.now() - 10_000;
    fake.seed('goalradar:live:matches', { matches: [m(1, 'IN_PLAY')], fetchedAt: at });
    const r = await lc.getCachedLiveMatchesWithMeta();
    expect(r.fetchedAt).toBe(at);
    expect(authoritativeLiveIds(r, Date.now())).toEqual(new Set([1]));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('main missing → DR served with its OLD fetchedAt (not authoritative), and L1 caches it', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const old = Date.now() - 3 * 3600_000;
    fake.seed('goalradar:dr:live:matches', { matches: [m(7, 'IN_PLAY')], fetchedAt: old });
    const a = await lc.getCachedLiveMatchesWithMeta();
    expect(a).toEqual({ matches: [expect.objectContaining({ id: 7 })], fetchedAt: old });
    expect(authoritativeLiveIds(a, Date.now())).toBeNull();
    fake.reset(); // second call must be served from L1, not KV
    const b = await lc.getCachedLiveMatchesWithMeta();
    expect(b.fetchedAt).toBe(old);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('nothing stored → empty list with fetchedAt null (cannot vouch for "nothing in play"), no provider call', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const r = await lc.getCachedLiveMatchesWithMeta();
    expect(r).toEqual({ matches: [], fetchedAt: null });
    expect(authoritativeLiveIds(r, Date.now())).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
