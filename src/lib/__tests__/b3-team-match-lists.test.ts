/**
 * Batch 3 — team match lists come from the stored league feeds (Batch 1),
 * never from the writer-less `/teams/{id}/matches` key, never from a provider,
 * and only from the football-data id namespace.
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
import type { Match } from '@/lib/types';
const { kv } = require('@vercel/kv') as { kv: FakeKv };
const tv = require('@/lib/team-view') as typeof import('@/lib/team-view');
const api = require('@/lib/api') as typeof import('@/lib/api');
const { invalidate } = require('@/lib/cache') as typeof import('@/lib/cache');
const { LEAGUES } = require('@/lib/leagues') as typeof import('@/lib/leagues');
const { resultsWindow } = require('@/lib/match-feed-policy') as typeof import('@/lib/match-feed-policy');

const NOW = Date.now();
const day = (offset: number) => new Date(NOW + offset * 86_400_000).toISOString();
const team = (id: number, name: string) => ({ id, name, shortName: name, tla: name.slice(0, 3).toUpperCase(), crest: '' });
const ARS = team(57, 'Arsenal'), CHE = team(61, 'Chelsea'), LIV = team(64, 'Liverpool'), BAY = team(5, 'Bayern');
function m(id: number, home: ReturnType<typeof team>, away: ReturnType<typeof team>, utcDate: string, status: Match['status'],
  ft: [number | null, number | null] = [null, null], code = 'PL', extra: Partial<Match> = {}): Match {
  const [h, a] = ft;
  const winner = h == null || a == null ? null : h > a ? 'HOME_TEAM' : h < a ? 'AWAY_TEAM' : 'DRAW';
  return { id, utcDate, status, matchday: 13, stage: 'REGULAR_SEASON', group: null, lastUpdated: utcDate,
    competition: { id: 1, code, name: code, emblem: '' } as Match['competition'], homeTeam: home, awayTeam: away,
    score: { winner, duration: 'REGULAR', fullTime: { home: h, away: a }, halfTime: { home: null, away: null } } as Match['score'],
    ...extra };
}
const feeds = (code: string, upcoming: Match[], recent: Match[], up: number | null = NOW, rec: number | null = NOW) => ({
  league: LEAGUES.find((l) => l.code === code)!, upcoming, recent, upcomingFetchedAt: up, recentFetchedAt: rec,
});

describe('buildTeamMatchLists (pure)', () => {
  const pl = feeds('PL',
    [m(10, ARS, CHE, day(2), 'TIMED'), m(11, LIV, ARS, day(9), 'SCHEDULED'), m(12, LIV, CHE, day(3), 'TIMED')],
    [m(20, CHE, ARS, day(-7), 'FINISHED', [0, 2]), m(21, ARS, LIV, day(-3), 'FINISHED', [1, 1])]);
  const cl = feeds('CL', [m(30, BAY, ARS, day(5), 'TIMED', undefined, 'CL')], [m(31, ARS, BAY, day(-10), 'FINISHED', [3, 1], 'CL')]);

  test('upcoming soonest-first, recent newest-first, across multiple competitions', () => {
    const r = tv.buildTeamMatchLists([pl, cl], 57, NOW);
    expect(r.upcoming.map((x) => x.id)).toEqual([10, 30, 11]);
    expect(r.recent.map((x) => x.id)).toEqual([21, 20, 31]);
    expect(r.leagues.map((l) => l.code)).toEqual(['PL', 'CL']);
  });

  test('home/away and results from the team perspective', () => {
    expect(tv.sideOf(m(10, ARS, CHE, day(1), 'TIMED'), 57)).toBe('home');
    expect(tv.sideOf(m(20, CHE, ARS, day(-1), 'FINISHED', [0, 2]), 57)).toBe('away');
    expect(tv.resultFor(m(20, CHE, ARS, day(-1), 'FINISHED', [0, 2]), 57)).toBe('W');
    expect(tv.resultFor(m(21, ARS, LIV, day(-1), 'FINISHED', [1, 1]), 57)).toBe('D');
    expect(tv.resultFor(m(31, ARS, BAY, day(-1), 'FINISHED', [0, 1], 'CL'), 57)).toBe('L');
    expect(tv.resultFor(m(32, ARS, BAY, day(-1), 'FINISHED', [null, null]), 57)).toBeNull(); // no invented result
    expect(tv.sideOf(m(12, LIV, CHE, day(1), 'TIMED'), 57)).toBeNull();
  });

  test('records from another provider namespace are never matched or merged', () => {
    const af = m(10, BAY, LIV, day(1), 'FINISHED', [9, 9], 'PL', { provider: 'api-football' }); // same id 10 as an FD match
    const afWithTeam = m(99, ARS, CHE, day(-1), 'FINISHED', [5, 0], 'PL', { provider: 'api-football' });
    const r = tv.buildTeamMatchLists([feeds('PL', [m(10, ARS, CHE, day(2), 'TIMED')], [af, afWithTeam])], 57, NOW);
    expect(r.upcoming.map((x) => [x.id, x.status, x.homeTeam.id])).toEqual([[10, 'TIMED', 57]]);
    expect(r.recent).toEqual([]);
  });

  test('stale / unknown feed times: oldest known wins; none known → null', () => {
    const old = NOW - 9 * 3_600_000;
    expect(tv.buildTeamMatchLists([feeds('PL', [m(10, ARS, CHE, day(2), 'TIMED')], [], NOW, old)], 57, NOW).fetchedAt).toBe(old);
    expect(tv.buildTeamMatchLists([feeds('PL', [m(10, ARS, CHE, day(2), 'TIMED')], [], NOW, null)], 57, NOW).fetchedAt).toBe(NOW);
    expect(tv.buildTeamMatchLists([feeds('PL', [m(10, ARS, CHE, day(2), 'TIMED')], [], null, null)], 57, NOW).fetchedAt).toBeNull();
  });

  test('empty vs missing feeds are distinguished', () => {
    const empty = tv.buildTeamMatchLists([feeds('PL', [], [])], 57, NOW, ['PL']);
    expect(empty).toMatchObject({ upcoming: [], recent: [], missingLeagues: [] });
    const missing = tv.buildTeamMatchLists([feeds('PL', [], [], null, null)], 57, NOW, ['PL']);
    expect(missing.missingLeagues.map((l) => l.code)).toEqual(['PL']);
  });

  test('in-progress and postponed stay in upcoming; long-past unfinished records drop out', () => {
    const r = tv.buildTeamMatchLists([feeds('PL',
      [m(40, ARS, CHE, day(0), 'IN_PLAY', [1, 0]), m(41, ARS, LIV, day(4), 'POSTPONED'), m(42, CHE, ARS, day(-5), 'TIMED')], [])], 57, NOW);
    expect(r.upcoming.map((x) => x.id).sort()).toEqual([40, 41]);
  });
});

describe('KV integration — stored league feeds only', () => {
  let fetchSpy: jest.SpyInstance;
  const w = resultsWindow(NOW);
  const RECENT_PL = `/competitions/PL/matches?dateFrom=${w.dateFrom}&dateTo=${w.dateTo}`;
  const UPCOMING_PL = '/competitions/PL/matches?status=SCHEDULED,TIMED';
  const RECENT_CL = `/competitions/CL/matches?dateFrom=${w.dateFrom}&dateTo=${w.dateTo}`;

  beforeEach(() => {
    kv.reset();
    for (const l of LEAGUES) {
      invalidate(`/competitions/${l.code}/matches?status=SCHEDULED,TIMED`);
      invalidate(`/competitions/${l.code}/matches?dateFrom=${w.dateFrom}&dateTo=${w.dateTo}`);
    }
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => { throw new Error('no network in render'); });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled();
    const keys = kv.get.mock.calls.map((c) => String(c[0]));
    expect(keys.some((k) => /\/teams\/\d+\/matches/.test(k))).toBe(false); // obsolete key never read
    jest.restoreAllMocks();
  });

  test('getTeamMatchesCached (team + predict pages) returns finished matches from league recent feeds', async () => {
    kv.seed(`goalradar:${RECENT_PL}`, { data: { matches: [m(20, CHE, ARS, day(-7), 'FINISHED', [0, 2]), m(22, LIV, CHE, day(-2), 'FINISHED', [2, 0])] }, fetchedAt: NOW });
    kv.seed(`goalradar:${RECENT_CL}`, { data: { matches: [m(31, ARS, BAY, day(-10), 'FINISHED', [3, 1], 'CL')] }, fetchedAt: NOW });
    const r = await api.getTeamMatchesCached('57');
    expect(r.matches.map((x) => x.id)).toEqual([20, 31]);
  });

  test('getTeamMatchLists: upcoming + recent with the real feed time; nothing stored → empty, missing reported', async () => {
    const empty = await tv.getTeamMatchLists(57, ['PL']);
    expect(empty).toMatchObject({ upcoming: [], recent: [], fetchedAt: null });
    expect(empty.missingLeagues.map((l) => l.code)).toEqual(['PL']);

    for (const l of LEAGUES) {
      invalidate(`/competitions/${l.code}/matches?status=SCHEDULED,TIMED`);
      invalidate(`/competitions/${l.code}/matches?dateFrom=${w.dateFrom}&dateTo=${w.dateTo}`);
    }
    const at = NOW - 60_000;
    kv.seed(`goalradar:${UPCOMING_PL}`, { data: { matches: [m(10, ARS, CHE, day(2), 'TIMED')], resultSet: { count: 1 } }, fetchedAt: at });
    kv.seed(`goalradar:${RECENT_PL}`, { data: { matches: [m(20, CHE, ARS, day(-7), 'FINISHED', [0, 2])] }, fetchedAt: at });
    const r = await tv.getTeamMatchLists(57, ['PL']);
    expect(r.upcoming.map((x) => x.id)).toEqual([10]);
    expect(r.recent.map((x) => x.id)).toEqual([20]);
    expect(r.fetchedAt).toBe(at);
    expect(r.missingLeagues).toEqual([]);
  });

  test('invalid team id → empty without any read', async () => {
    expect(await api.getTeamMatchesCached('abc')).toEqual({ matches: [] });
  });
});
