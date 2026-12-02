/**
 * Batch 1 (ADR-012) — page data paths never initiate provider requests.
 *
 * A provider key IS configured, so any provider call would reach the (stubbed)
 * network. With empty and with seeded KV, every data function used by the MVP
 * pages (home, live, fixtures, results, leagues/standings, team, match detail,
 * WC authority) plus /api/live-score must leave `fetch` and every
 * providerManager method untouched.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('@vercel/kv', () => {
  const { createFakeKv } = require('./helpers/fake-kv');
  return { kv: createFakeKv() };
});
process.env.KV_REST_API_URL   = 'https://fake-kv.test';
process.env.KV_REST_API_TOKEN = 'fake-token';
process.env.FOOTBALL_API_KEY  = 'test-fd-key'; // test-only; fetch is spied

import type { FakeKv } from './helpers/fake-kv';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const { providerManager } = require('@/lib/providers/manager') as typeof import('@/lib/providers/manager');
const view = require('@/lib/football-view') as typeof import('@/lib/football-view');
const api = require('@/lib/api') as typeof import('@/lib/api');
const { getHomeLive } = require('@/lib/home-live') as typeof import('@/lib/home-live');
const { getOrBuildMatchSnapshot } = require('@/lib/match-snapshot') as typeof import('@/lib/match-snapshot');
const liveScore = require('@/app/api/live-score/[matchId]/route') as typeof import('@/app/api/live-score/[matchId]/route');

const today = new Date().toISOString().slice(0, 10);
const m = (id: number, status = 'TIMED') => ({
  id, utcDate: `${today}T15:00:00Z`, status, matchday: 13, stage: 'REGULAR_SEASON', group: null,
  homeTeam: { id: 57, name: 'Arsenal', shortName: 'Arsenal', tla: 'ARS', crest: '' },
  awayTeam: { id: 61, name: 'Chelsea', shortName: 'Chelsea', tla: 'CHE', crest: '' },
  competition: { id: 2021, code: 'PL', name: 'Premier League', emblem: '' },
  score: { winner: null, duration: 'REGULAR', fullTime: { home: null, away: null }, halfTime: { home: null, away: null } },
});

let fetchSpy: jest.SpyInstance;
let pmSpies: jest.SpyInstance[];

beforeEach(() => {
  kv.reset();
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => {
    throw new Error('network access is not allowed during render');
  });
  const pm = providerManager as unknown as Record<string, unknown>;
  pmSpies = Object.keys(pm)
    .filter((k) => typeof pm[k] === 'function' && k.startsWith('get'))
    .map((k) => jest.spyOn(pm as Record<string, (...a: unknown[]) => unknown>, k));
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  for (const s of pmSpies) expect(s).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

async function renderAllData() {
  await view.getMatchPool();                // home, fixtures, results
  await view.getLiveBoardFeed();            // /live
  await view.getTodayFeedWithState();       // /live, home
  await view.getAllLeagueStandings();       // /standings, /leagues, home
  await view.getLeagueFeeds({ code: 'PL' } as never); // league fixtures/results tabs
  await getHomeLive();                      // home in-play block
  await api.getTeamCached('57');            // team page
  await api.getTeamMatchesCached('57');
  await api.getWCAuthorityMatchesCached();  // ungated WC pages
}

test('empty KV: every page data path degrades without a provider request', async () => {
  await renderAllData();
  expect(await api.getTeamCached('57')).toBeNull();
  await expect(getOrBuildMatchSnapshot('424242')).rejects.toThrow();
});

test('seeded KV (as written by the orchestrator): pages read it; match detail builds from feeds', async () => {
  // The previous test cached empty results in the per-instance L1; drop the keys seeded here.
  const { invalidate } = require('@/lib/cache') as typeof import('@/lib/cache');
  invalidate('/competitions/PL/matches?status=SCHEDULED,TIMED');
  invalidate(`/matches?dateFrom=${today}&dateTo=${today}#meta`);
  const now = Date.now();
  kv.seed(`goalradar:/matches?dateFrom=${today}&dateTo=${today}`, { data: { matches: [m(777, 'IN_PLAY')] }, fetchedAt: now, freshUntil: now });
  kv.seed('goalradar:live:matches', { matches: [m(777, 'IN_PLAY')], fetchedAt: now });
  kv.seed('goalradar:/competitions/PL/matches?status=SCHEDULED,TIMED', { data: { matches: [m(778)], resultSet: { count: 1 } }, fetchedAt: now, freshUntil: now });

  await renderAllData();
  const live = await view.getLiveBoardFeed();
  expect(live.matches.map((x) => x.id)).toEqual([777]);

  const snap = await getOrBuildMatchSnapshot('778');
  expect(snap.match.id).toBe(778);
  expect(snap.match.goals).toEqual([]); // no fabricated events
});

test('/api/live-score never calls a provider (KV only)', async () => {
  const res = await liveScore.GET(new Request('https://www.goalradar.org/api/live-score/999') as never,
    { params: Promise.resolve({ matchId: '999' }) } as never);
  expect(res.status).toBeLessThan(500);
});
