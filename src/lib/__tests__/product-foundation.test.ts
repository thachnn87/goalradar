/**
 * PRODUCT-002 foundation: league registry, navigation, data display contract
 * and match-day helpers. Pure functions only.
 */
import { LEAGUES, leagueBySlug, leagueByCode, leaguePath, legacyCompetitionDestination } from '../leagues';
import { PRIMARY_NAV, isNavActive } from '../nav';
import {
  resolveStandingsState, resolveLiveMatchState, resolveMatchListState,
  latestProviderUpdate, readSeason, seasonLabel, LIVE_STALE_AFTER_MS,
} from '../data-status';
import {
  shiftDay, parseDayParam, dayLabel, mergeMatches, bucketMatches, groupByCompetition,
  applyStatusFilter, applyTeamFilter, parseStatusFilter,
} from '../football-day';
import type { Match, StandingTable } from '../types';

function mk(p: Partial<Match> & { id: number }): Match {
  return {
    utcDate: '2026-11-25T15:00:00Z',
    status: 'SCHEDULED',
    matchday: 1,
    stage: 'REGULAR_SEASON',
    group: null,
    lastUpdated: '2026-11-25T10:00:00Z',
    competition: { id: 2021, name: 'Premier League', code: 'PL', type: 'LEAGUE', emblem: '', area: { id: 1, name: 'England', code: 'ENG', flag: null } },
    homeTeam: { id: 1, name: 'Arsenal FC', shortName: 'Arsenal', tla: 'ARS', crest: '' },
    awayTeam: { id: 2, name: 'Chelsea FC', shortName: 'Chelsea', tla: 'CHE', crest: '' },
    score: { winner: null, duration: 'REGULAR', fullTime: { home: null, away: null }, halfTime: { home: null, away: null } },
    ...p,
  };
}

const TABLE: StandingTable = {
  stage: 'REGULAR_SEASON', type: 'TOTAL', group: null,
  table: [{ position: 1, team: { id: 1, name: 'Arsenal FC', shortName: 'Arsenal', tla: 'ARS', crest: '' }, playedGames: 12, form: 'W,W,D', won: 9, draw: 2, lost: 1, points: 29, goalsFor: 25, goalsAgainst: 8, goalDifference: 17 }],
};

describe('league registry', () => {
  test('six tracked competitions with unique slugs and codes; no World Cup', () => {
    expect(LEAGUES).toHaveLength(6);
    expect(new Set(LEAGUES.map((l) => l.slug)).size).toBe(6);
    expect(LEAGUES.some((l) => l.code === 'WC')).toBe(false);
  });
  test('slug/code lookup is case-insensitive', () => {
    expect(leagueBySlug('Premier-League')?.code).toBe('PL');
    expect(leagueByCode('bl1')?.slug).toBe('bundesliga');
  });
  test('paths', () => {
    expect(leaguePath(leagueByCode('PL')!)).toBe('/league/premier-league');
    expect(leaguePath(leagueByCode('CL')!, 'standings')).toBe('/league/champions-league/standings');
  });
  test('legacy competition codes map to single-hop destinations', () => {
    expect(legacyCompetitionDestination('pl')).toBe('/league/premier-league');
    expect(legacyCompetitionDestination('SA', 'standings')).toBe('/league/serie-a/standings');
    expect(legacyCompetitionDestination('WC')).toBe('/world-cup-2026');
    expect(legacyCompetitionDestination('WC', 'standings')).toBe('/world-cup-2026-standings');
    expect(legacyCompetitionDestination('XX')).toBeNull();
  });
});

describe('navigation', () => {
  test('order matches the approved IA; World Cup is last and marked archive', () => {
    expect(PRIMARY_NAV.map((n) => n.label)).toEqual(['Home', 'Live', 'Fixtures', 'Leagues', 'Standings', 'Results', 'World Cup 2026']);
    expect(PRIMARY_NAV[PRIMARY_NAV.length - 1].archive).toBe(true);
  });
  test('active state', () => {
    const [home, , fixtures, leagues] = PRIMARY_NAV;
    expect(isNavActive(home, '/')).toBe(true);
    expect(isNavActive(home, '/live')).toBe(false);
    expect(isNavActive(leagues, '/league/la-liga/standings')).toBe(true);
    expect(isNavActive(fixtures, '/fixtures')).toBe(true);
  });
});

describe('standings display state — never infers off-season from missing data', () => {
  const today = '2026-11-25';
  test('missing payload → UNAVAILABLE', () => {
    expect(resolveStandingsState(null, today).status).toBe('UNAVAILABLE');
    expect(resolveStandingsState({ standings: [], competition: { name: '', emblem: '' } }, today).status).toBe('UNAVAILABLE');
  });
  test('table present without season dates → AVAILABLE (age unknown, not FRESH)', () => {
    const s = resolveStandingsState({ standings: [TABLE], competition: { name: 'PL', emblem: '' } }, today);
    expect(s).toEqual({ status: 'AVAILABLE', reason: 'ok', lastUpdated: null });
  });
  test('season dates prove not-started / completed', () => {
    const base = { standings: [TABLE], competition: { name: 'PL', emblem: '' } };
    expect(resolveStandingsState({ ...base, season: { startDate: '2026-12-01', endDate: '2027-05-30' } }, today).status).toBe('UPCOMING');
    expect(resolveStandingsState({ ...base, season: { startDate: '2025-08-01', endDate: '2026-05-30' } }, today).status).toBe('ARCHIVED');
    expect(resolveStandingsState({ ...base, season: { startDate: '2026-08-01', endDate: '2027-05-30' } }, today).status).toBe('AVAILABLE');
  });
  test('season dates without a table still → UNAVAILABLE', () => {
    expect(resolveStandingsState({ standings: [], competition: { name: '', emblem: '' }, season: { startDate: '2025-08-01', endDate: '2026-05-30' } }, today).status).toBe('UNAVAILABLE');
  });
  test('season helpers tolerate junk', () => {
    expect(readSeason({ season: 'x' })).toBeNull();
    expect(readSeason({ season: { startDate: '2026-08-15', endDate: '2027-05-23' } })?.startDate).toBe('2026-08-15');
    expect(seasonLabel({ startDate: '2026-08-15', endDate: '2027-05-23' })).toBe('2026/27');
    expect(seasonLabel(null)).toBeNull();
  });
});

describe('live honesty', () => {
  const now = Date.parse('2026-11-25T16:00:00Z');
  test('in-progress matches are DELAYED, never FRESH/live', () => {
    expect(resolveLiveMatchState(mk({ id: 1, status: 'IN_PLAY', lastUpdated: '2026-11-25T15:58:00Z' }), now).status).toBe('DELAYED');
  });
  test('old provider timestamp → STALE', () => {
    const old = new Date(now - LIVE_STALE_AFTER_MS - 1000).toISOString();
    expect(resolveLiveMatchState(mk({ id: 1, status: 'PAUSED', lastUpdated: old }), now).status).toBe('STALE');
  });
  test('list state uses real provider timestamps only', () => {
    expect(resolveMatchListState([]).status).toBe('UNAVAILABLE');
    expect(resolveMatchListState([mk({ id: 1 })], { inWindow: false }).reason).toBe('outside_window');
    expect(latestProviderUpdate([mk({ id: 1, lastUpdated: 'bad' }), mk({ id: 2, lastUpdated: '2026-11-25T11:00:00Z' })])).toBe('2026-11-25T11:00:00.000Z');
    expect(latestProviderUpdate([mk({ id: 1, lastUpdated: '' })])).toBeNull();
  });
});

describe('match-day helpers', () => {
  const today = '2026-11-25';
  test('date params are validated', () => {
    expect(parseDayParam('2026-11-24', today)).toBe('2026-11-24');
    expect(parseDayParam('2026-02-30', today)).toBeNull();
    expect(parseDayParam('20261124', today)).toBeNull();
    expect(parseDayParam('1999-01-01', today)).toBeNull();
    expect(parseDayParam(undefined, today)).toBeNull();
  });
  test('relative labels', () => {
    expect(dayLabel(today, today)).toBe('Today');
    expect(dayLabel(shiftDay(today, -1), today)).toBe('Yesterday');
    expect(dayLabel(shiftDay(today, 1), today)).toBe('Tomorrow');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
  });
  test('merge prefers newer provider data, then the more advanced status', () => {
    const a = mk({ id: 7, status: 'TIMED', lastUpdated: '2026-11-25T10:00:00Z' });
    const b = mk({ id: 7, status: 'IN_PLAY', lastUpdated: '2026-11-25T15:30:00Z' });
    expect(mergeMatches([a], [b])[0].status).toBe('IN_PLAY');
    expect(mergeMatches([b], [a])[0].status).toBe('IN_PLAY');
    const c = mk({ id: 8, status: 'FINISHED', lastUpdated: '' });
    const d = mk({ id: 8, status: 'TIMED', lastUpdated: '' });
    expect(mergeMatches([d], [c])[0].status).toBe('FINISHED');
  });
  test('buckets and filters', () => {
    const ms = [
      mk({ id: 1, status: 'IN_PLAY' }), mk({ id: 2, status: 'PAUSED' }), mk({ id: 3, status: 'FINISHED' }),
      mk({ id: 4, status: 'TIMED' }), mk({ id: 5, status: 'POSTPONED' }),
    ];
    const b = bucketMatches(ms);
    expect([b.live.length, b.halftime.length, b.finished.length, b.upcoming.length, b.disrupted.length]).toEqual([1, 1, 1, 1, 1]);
    expect(applyStatusFilter(ms, 'live').map((m) => m.id)).toEqual([1, 2]);
    expect(parseStatusFilter('nope')).toBe('all');
    expect(applyTeamFilter(ms, 'che')).toHaveLength(5);
    expect(applyTeamFilter(ms, 'liverpool')).toHaveLength(0);
  });
  test('grouping puts tracked leagues first in registry order', () => {
    const other = mk({ id: 9, competition: { id: 9, name: 'Eredivisie', code: 'DED', type: 'LEAGUE', emblem: '', area: { id: 2, name: 'NL', code: 'NLD', flag: null } } });
    const cl = mk({ id: 10, competition: { id: 2001, name: 'UEFA Champions League', code: 'CL', type: 'CUP', emblem: '', area: { id: 3, name: 'Europe', code: 'EUR', flag: null } } });
    const pl = mk({ id: 11 });
    expect(groupByCompetition([other, cl, pl]).map((g) => g.code)).toEqual(['PL', 'CL', 'DED']);
  });
});

describe('legacy competition link helper', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { competitionPath } = require('../leagues');
  test('tracked → league center, WC → archive, unknown → /leagues', () => {
    expect(competitionPath('PD')).toBe('/league/la-liga');
    expect(competitionPath('WC')).toBe('/world-cup-2026');
    expect(competitionPath('DED')).toBe('/leagues');
    expect(competitionPath(undefined)).toBe('/leagues');
  });
});
